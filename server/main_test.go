package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestValidateStation(t *testing.T) {
	ok := map[[2]string][2]string{
		{"k1abc", "fn31pr"}: {"K1ABC", "FN31pr"},
		{"VE3XYZ", "FN03"}:  {"VE3XYZ", "FN03"},
		{"2E0ABC", "IO91"}:  {"2E0ABC", "IO91"},
		{"W1AW/7", "DM42"}:  {"W1AW/7", "DM42"},
	}
	for in, want := range ok {
		c, g, err := validateStation(in[0], in[1])
		if err != nil || c != want[0] || g != want[1] {
			t.Errorf("%v -> %q %q %v", in, c, g, err)
		}
	}
	for _, bad := range [][2]string{{"", "FN31"}, {"HELLO", "FN31"}, {"K1ABC", "ZZ99"}, {"K1ABC", "FN3"}} {
		if _, _, err := validateStation(bad[0], bad[1]); err == nil {
			t.Errorf("%v accepted", bad)
		}
	}
}

func TestStaticVersioning(t *testing.T) {
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "dist"), 0o755)
	os.WriteFile(filepath.Join(dir, "index.html"), []byte(`<link rel="stylesheet" href="styles.css"><script type="module" src="dist/main.js"></script>`), 0o644)
	os.WriteFile(filepath.Join(dir, "dist", "main.js"), []byte("console.log(1)"), 0o644)
	s := newStatic(dir, 42)

	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, httptest.NewRequest("GET", "/", nil))
	body := rec.Body.String()
	if !strings.Contains(body, `src="v/42/dist/main.js"`) || !strings.Contains(body, `href="v/42/styles.css"`) || rec.Header().Get("Cache-Control") != "no-cache" {
		t.Fatalf("index: %s %v", body, rec.Header())
	}
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, httptest.NewRequest("GET", "/v/42/dist/main.js", nil))
	if rec.Code != 200 || rec.Body.String() != "console.log(1)" || !strings.Contains(rec.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("versioned: %d %q %v", rec.Code, rec.Body.String(), rec.Header())
	}
}

func TestApplyPlugin(t *testing.T) {
	c := defaultConfig()
	if _, err := applyPlugin(c, "dxhunter", pluginForm{Enabled: true, URL: "ftp://x"}); err == nil {
		t.Error("bad scheme accepted")
	}
	if _, err := applyPlugin(c, "dxhunter", pluginForm{Enabled: true, URL: "https://h:8096"}); err == nil {
		t.Error("enabled without password accepted")
	}
	c, err := applyPlugin(c, "dxhunter", pluginForm{Enabled: true, URL: "https://h:8096/", Username: "op", Secret: "pw"})
	if err != nil || c.DXHunter.URL != "https://h:8096" || c.DXHunter.Password != "pw" || c.DXHunter.Username != "op" {
		t.Fatalf("save: %v %+v", err, c.DXHunter)
	}
	// A blank secret keeps the stored one; a new address needs it again.
	c2, err := applyPlugin(c, "dxhunter", pluginForm{Enabled: false, URL: "https://h:8096"})
	if err != nil || c2.DXHunter.Password != "pw" || c2.DXHunter.Enabled {
		t.Fatalf("keep secret: %v %+v", err, c2.DXHunter)
	}
	if _, err := applyPlugin(c, "dxhunter", pluginForm{Enabled: true, URL: "https://other:8096"}); err == nil {
		t.Error("stored password reused for a new address")
	}
	if _, err := applyPlugin(c, "wavelog", pluginForm{Enabled: true, URL: "http://wl", Secret: "classic"}); err == nil {
		t.Error("classic key without station id accepted")
	}
	if _, err := applyPlugin(c, "wavelog", pluginForm{Enabled: true, URL: "http://wl", Secret: "wl2_x"}); err != nil {
		t.Errorf("v2 token rejected: %v", err)
	}
}

func TestPluginAPIHidesSecrets(t *testing.T) {
	dir := t.TempDir()
	st := &station{cfg: defaultConfig(), path: filepath.Join(dir, "config.json")}
	mux := http.NewServeMux()
	st.pluginRoutes(mux)
	put := httptest.NewRequest("PUT", "/api/plugins/dxhunter",
		strings.NewReader(`{"enabled":false,"url":"https://h:8096","username":"op","secret":"top-secret"}`))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, put)
	if rec.Code != 200 || strings.Contains(rec.Body.String(), "top-secret") || !strings.Contains(rec.Body.String(), `"hasSecret":true`) {
		t.Fatalf("PUT: %d %s", rec.Code, rec.Body)
	}
	saved, _ := os.ReadFile(st.path)
	if !strings.Contains(string(saved), "top-secret") {
		t.Fatal("password not saved to config.json")
	}
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/plugins", nil))
	if strings.Contains(rec.Body.String(), "top-secret") {
		t.Fatal("GET leaked the password")
	}
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("PUT", "/api/plugins/nope", strings.NewReader(`{}`)))
	if rec.Code != 404 {
		t.Fatalf("unknown plugin: %d", rec.Code)
	}
}

func TestUpdateRelay(t *testing.T) {
	var gotAuth string
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"behind":2,"state":"idle"}`))
	}))
	defer up.Close()
	tok := filepath.Join(t.TempDir(), "token")
	os.WriteFile(tok, []byte("abc\n"), 0o600)

	mux := http.NewServeMux()
	(&updateRelay{url: up.URL, tokenFile: tok, client: http.DefaultClient}).routes(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/update/status", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"behind":2`) || gotAuth != "Bearer abc" {
		t.Fatalf("relay: %d %s auth=%q", rec.Code, rec.Body, gotAuth)
	}
	// Not running in Docker with the updater: report unavailable, never fail.
	mux = http.NewServeMux()
	(&updateRelay{}).routes(mux)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/update/status", nil))
	if !strings.Contains(rec.Body.String(), "unavailable") {
		t.Fatalf("no updater: %s", rec.Body)
	}
}

func TestApplyFeeds(t *testing.T) {
	c := defaultConfig()
	if err := applyFeeds(&c, &feedForm{Cluster: true, ClusterAddr: "nohost", NearKm: 1000}); err == nil {
		t.Error("bad cluster address accepted")
	}
	if err := applyFeeds(&c, &feedForm{NearKm: 10}); err == nil {
		t.Error("tiny distance accepted")
	}
	if err := applyFeeds(&c, &feedForm{PSKReporter: true, Cluster: true, ClusterAddr: " dx.example:7300 ", NearKm: 800}); err != nil {
		t.Fatal(err)
	}
	if c.RBN.Enabled || !c.Cluster.Enabled || c.Cluster.Addr != "dx.example:7300" || c.NearKm != 800 {
		t.Fatalf("applied: %+v", c.feeds())
	}
	before := c
	if err := applyFeeds(&c, nil); err != nil || c.feeds() != before.feeds() {
		t.Fatal("nil feeds changed something")
	}
}
