package main

import (
	"crypto/tls"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestPBKDF2Vector(t *testing.T) {
	// RFC 7914 §11 PBKDF2-HMAC-SHA256 test vector.
	got := pbkdf2SHA256([]byte("passwd"), []byte("salt"), 1, 16)
	if want := "55ac046e56e3089fec1691c22544b605"; strings.TrimSpace(fmtHex(got)) != want {
		t.Fatalf("got %x", got)
	}
}

func fmtHex(b []byte) string {
	const h = "0123456789abcdef"
	var sb strings.Builder
	for _, c := range b {
		sb.WriteByte(h[c>>4])
		sb.WriteByte(h[c&15])
	}
	return sb.String()
}

func guardedMux(t *testing.T) (*guard, http.Handler) {
	g := newGuard(t.TempDir())
	mux := http.NewServeMux()
	g.routes(mux)
	ok := func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "ok") }
	mux.HandleFunc("GET /api/config", ok)
	mux.HandleFunc("GET /api/plugins", ok)
	mux.HandleFunc("PUT /api/settings", ok)
	mux.HandleFunc("POST /api/setup", ok)
	return g, g.wrap(mux)
}

func do(h http.Handler, method, path, body string, hdr map[string]string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	r.RemoteAddr = "192.0.2.7:5000"
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	for _, c := range cookies {
		r.AddCookie(c)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestGuard(t *testing.T) {
	g, h := guardedMux(t)
	// Reading the display is open; config pages and changes are not.
	if w := do(h, "GET", "/api/config", "", nil); w.Code != 200 || w.Header().Get("Content-Security-Policy") == "" {
		t.Fatalf("open read: %d", w.Code)
	}
	if w := do(h, "PUT", "/api/settings", "{}", nil); w.Code != 401 || !strings.Contains(w.Body.String(), `"create":true`) {
		t.Fatalf("write without password: %d %s", w.Code, w.Body)
	}
	// First run: the wizard may save (and create the password) without a login.
	if w := do(h, "POST", "/api/setup", "{}", nil); w.Code != 200 {
		t.Fatalf("first setup: %d", w.Code)
	}
	if err := g.setPassword("short"); err == nil {
		t.Fatal("short password accepted")
	}
	if err := g.setPassword("correct horse"); err != nil {
		t.Fatal(err)
	}
	if w := do(h, "POST", "/api/setup", "{}", nil); w.Code != 401 {
		t.Fatalf("setup after password needs login: %d", w.Code)
	}
	if w := do(h, "GET", "/api/plugins", "", nil); w.Code != 401 {
		t.Fatalf("plugin settings readable without login: %d", w.Code)
	}
	// Log in, then change things.
	w := do(h, "POST", "/api/login", `{"password":"correct horse"}`, nil)
	if w.Code != 200 {
		t.Fatalf("login: %d %s", w.Code, w.Body)
	}
	c := w.Result().Cookies()[0]
	if !c.HttpOnly || c.SameSite != http.SameSiteStrictMode {
		t.Fatalf("cookie flags: %+v", c)
	}
	if w := do(h, "PUT", "/api/settings", "{}", nil, c); w.Code != 200 {
		t.Fatalf("signed-in write: %d", w.Code)
	}
	// Another web site's page can't use that cookie to change settings.
	if w := do(h, "PUT", "/api/settings", "{}", map[string]string{"Origin": "https://evil.example"}, c); w.Code != 403 {
		t.Fatalf("cross-site write: %d", w.Code)
	}
	// A forged or expired cookie is no good.
	bad := &http.Cookie{Name: sessionCookie, Value: "9999999999.forged"}
	if w := do(h, "PUT", "/api/settings", "{}", nil, bad); w.Code != 401 {
		t.Fatalf("forged cookie: %d", w.Code)
	}
	// Changing the password signs every other screen out.
	if w := do(h, "POST", "/api/password", `{"current":"correct horse","password":"battery staple"}`, nil, c); w.Code != 200 {
		t.Fatalf("change password: %d %s", w.Code, w.Body)
	}
	if w := do(h, "PUT", "/api/settings", "{}", nil, c); w.Code != 401 {
		t.Fatalf("old session still valid: %d", w.Code)
	}
	// Password survives a restart.
	if !newGuard(g.path[:strings.LastIndex(g.path, "/")]).checkPassword("battery staple") {
		t.Fatal("password not persisted")
	}
}

func TestLoginLockout(t *testing.T) {
	g, h := guardedMux(t)
	g.setPassword("correct horse")
	for i := 0; i < 5; i++ {
		do(h, "POST", "/api/login", `{"password":"nope"}`, nil)
	}
	if w := do(h, "POST", "/api/login", `{"password":"correct horse"}`, nil); w.Code != http.StatusTooManyRequests {
		t.Fatalf("not locked out: %d", w.Code)
	}
}

func TestHTTPSAndRedirect(t *testing.T) {
	dir := t.TempDir()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, map[bool]string{true: "secure", false: "plain"}[r.TLS != nil])
	})}
	go serveApp(srv, ln, Config{DataDir: dir})
	defer srv.Close()
	base := ln.Addr().String()
	time.Sleep(200 * time.Millisecond)

	// HTTPS works with the generated certificate.
	c := &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: true}}}
	res, err := c.Get("https://" + base + "/x")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if string(b) != "secure" {
		t.Fatalf("https body %q", b)
	}
	// Plain HTTP from this computer is served (loopback never leaves the machine).
	res, err = http.Get("http://" + base + "/x")
	if err != nil {
		t.Fatal(err)
	}
	b, _ = io.ReadAll(res.Body)
	res.Body.Close()
	if string(b) != "plain" {
		t.Fatalf("loopback http body %q", b)
	}
	// From anywhere else it's redirected to https.
	r := httptest.NewRequest("GET", "http://192.0.2.1:8073/a?b=1", nil)
	r.RemoteAddr = "192.0.2.50:1234"
	w := httptest.NewRecorder()
	plainHandler(srv.Handler).ServeHTTP(w, r)
	if w.Code != http.StatusPermanentRedirect || w.Header().Get("Location") != "https://192.0.2.1:8073/a?b=1" {
		t.Fatalf("redirect: %d %q", w.Code, w.Header().Get("Location"))
	}
}
