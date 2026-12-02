package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The admin password protects every change (settings, plugins and their
// secrets, updates). Watching the clock needs no login, so a wall display
// keeps working on its own.
//
// The password is stored as a salted PBKDF2-SHA256 hash in auth.json in the
// data folder. A login sets a signed, HttpOnly, SameSite=Strict cookie valid
// for 30 days; changing the password changes the signing key, which signs
// every screen out. Forgot it? Run qthclock -reset-password (see README).

const (
	authFile      = "auth.json"
	sessionCookie = "qthclock_session"
	sessionFor    = 30 * 24 * time.Hour
	pbkdfIter     = 210_000
	minPassword   = 8
)

type authRecord struct {
	Salt string `json:"salt"`
	Hash string `json:"hash"`
	Iter int    `json:"iter"`
	Key  string `json:"key"` // cookie signing key
}

type guard struct {
	path string

	mu    sync.Mutex
	rec   *authRecord
	fails map[string]*failCount
}

type failCount struct {
	n     int
	until time.Time
}

func newGuard(dataDir string) *guard {
	g := &guard{path: filepath.Join(dataDir, authFile), fails: map[string]*failCount{}}
	if b, err := os.ReadFile(g.path); err == nil {
		var r authRecord
		if json.Unmarshal(b, &r) == nil && r.Hash != "" && r.Key != "" {
			g.rec = &r
		}
	}
	return g
}

func (g *guard) hasPassword() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.rec != nil
}

func checkNewPassword(pw string) error {
	if len([]rune(pw)) < minPassword {
		return errors.New("use at least 8 characters for the admin password")
	}
	return nil
}

func (g *guard) setPassword(pw string) error {
	if err := checkNewPassword(pw); err != nil {
		return err
	}
	salt, key := randomBytes(16), randomBytes(32)
	r := &authRecord{Salt: hex.EncodeToString(salt), Iter: pbkdfIter, Key: hex.EncodeToString(key),
		Hash: hex.EncodeToString(pbkdf2SHA256([]byte(pw), salt, pbkdfIter, 32))}
	b, _ := json.MarshalIndent(r, "", "  ")
	if err := os.MkdirAll(filepath.Dir(g.path), 0o700); err != nil {
		return err
	}
	tmp := g.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, g.path); err != nil {
		return err
	}
	g.mu.Lock()
	g.rec = r
	g.mu.Unlock()
	return nil
}

func (g *guard) checkPassword(pw string) bool {
	g.mu.Lock()
	r := g.rec
	g.mu.Unlock()
	if r == nil {
		return false
	}
	salt, _ := hex.DecodeString(r.Salt)
	want, _ := hex.DecodeString(r.Hash)
	got := pbkdf2SHA256([]byte(pw), salt, r.Iter, len(want))
	return subtle.ConstantTimeCompare(got, want) == 1
}

// issue signs the browser in for 30 days.
func (g *guard) issue(w http.ResponseWriter, r *http.Request) {
	exp := time.Now().Add(sessionFor).Unix()
	v := strconv.FormatInt(exp, 10) + "." + g.sign(exp)
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: v, Path: "/", MaxAge: int(sessionFor.Seconds()),
		HttpOnly: true, Secure: r.TLS != nil, SameSite: http.SameSiteStrictMode})
}

func (g *guard) sign(exp int64) string {
	g.mu.Lock()
	key, _ := hex.DecodeString(g.rec.Key)
	g.mu.Unlock()
	m := hmac.New(sha256.New, key)
	m.Write([]byte("qthclock-session:" + strconv.FormatInt(exp, 10)))
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

func (g *guard) signedIn(r *http.Request) bool {
	if !g.hasPassword() {
		return false
	}
	c, err := r.Cookie(sessionCookie)
	if err != nil {
		return false
	}
	ts, sig, ok := strings.Cut(c.Value, ".")
	exp, err := strconv.ParseInt(ts, 10, 64)
	if !ok || err != nil || time.Now().Unix() > exp {
		return false
	}
	return hmac.Equal([]byte(sig), []byte(g.sign(exp)))
}

// Brute-force guard: after 5 wrong passwords from one address, wait a minute
// (doubling, up to an hour).
func (g *guard) blocked(ip string) time.Duration {
	g.mu.Lock()
	defer g.mu.Unlock()
	if f := g.fails[ip]; f != nil && time.Now().Before(f.until) {
		return time.Until(f.until)
	}
	return 0
}

func (g *guard) failed(ip string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	f := g.fails[ip]
	if f == nil {
		if len(g.fails) > 1000 {
			g.fails = map[string]*failCount{}
		}
		f = &failCount{}
		g.fails[ip] = f
	}
	f.n++
	if f.n >= 5 {
		f.until = time.Now().Add(min(time.Hour, time.Minute<<min(f.n-5, 6)))
	}
}

func (g *guard) succeeded(ip string) {
	g.mu.Lock()
	delete(g.fails, ip)
	g.mu.Unlock()
}

func clientIP(r *http.Request) string {
	h, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return h
}

// publicWrites are changes allowed without a login.
func (g *guard) openForWrite(r *http.Request) bool {
	switch r.URL.Path {
	case "/api/login", "/api/logout":
		return true
	case "/api/password", "/api/setup":
		// Only until a password exists: the setup wizard creates it.
		return !g.hasPassword()
	}
	return false
}

// privateReads are GETs that reveal configuration (addresses, user names).
var privateReads = map[string]bool{"/api/plugins": true}

// wrap adds security headers, blocks cross-site requests, and requires a
// login for changes.
func (g *guard) wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "+
			"img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'")

		write := r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions
		if write && !sameOrigin(r) {
			http.Error(w, "cross-site request refused", http.StatusForbidden)
			return
		}
		if (write && !g.openForWrite(r)) || privateReads[r.URL.Path] {
			if !g.signedIn(r) {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusUnauthorized)
				json.NewEncoder(w).Encode(map[string]any{"error": "login required", "login": true, "create": !g.hasPassword()})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// sameOrigin rejects requests a different web site's page made in the
// background (CSRF). Browsers send Origin (or at least Sec-Fetch-Site) on
// every POST/PUT; tools like curl send neither and are allowed.
func sameOrigin(r *http.Request) bool {
	if o := r.Header.Get("Origin"); o != "" {
		u, err := url.Parse(o)
		return err == nil && strings.EqualFold(u.Host, r.Host)
	}
	if s := r.Header.Get("Sec-Fetch-Site"); s != "" {
		return s == "same-origin" || s == "none"
	}
	return true
}

func (g *guard) routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/login", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]bool{"signedIn": g.signedIn(r), "hasPassword": g.hasPassword()})
	})
	mux.HandleFunc("POST /api/login", func(w http.ResponseWriter, r *http.Request) {
		ip := clientIP(r)
		if wait := g.blocked(ip); wait > 0 {
			w.WriteHeader(http.StatusTooManyRequests)
			writeJSON(w, map[string]string{"error": "too many wrong passwords; try again in " + wait.Round(time.Second).String()})
			return
		}
		var req struct{ Password string }
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req) != nil || !g.checkPassword(req.Password) {
			g.failed(ip)
			w.WriteHeader(http.StatusUnauthorized)
			writeJSON(w, map[string]any{"error": "wrong password", "login": true})
			return
		}
		g.succeeded(ip)
		g.issue(w, r)
		writeJSON(w, map[string]bool{"ok": true})
	})
	mux.HandleFunc("POST /api/logout", func(w http.ResponseWriter, r *http.Request) {
		http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true,
			Secure: r.TLS != nil, SameSite: http.SameSiteStrictMode})
		writeJSON(w, map[string]bool{"ok": true})
	})
	// Create the password (first time) or change it (signed in, with the current one).
	mux.HandleFunc("POST /api/password", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Current, Password string }
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req) != nil {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		if g.hasPassword() && !g.checkPassword(req.Current) {
			g.failed(clientIP(r))
			w.WriteHeader(http.StatusUnauthorized)
			writeJSON(w, map[string]string{"error": "current password is wrong"})
			return
		}
		if err := g.setPassword(req.Password); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			writeJSON(w, map[string]string{"error": err.Error()})
			return
		}
		g.issue(w, r) // the new key signed everyone else out; keep this screen in
		writeJSON(w, map[string]bool{"ok": true})
	})
}

func randomBytes(n int) []byte {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return b
}

// pbkdf2SHA256 is RFC 8018 PBKDF2 with HMAC-SHA256 (crypto/pbkdf2 needs Go 1.24).
func pbkdf2SHA256(password, salt []byte, iter, keyLen int) []byte {
	prf := hmac.New(sha256.New, password)
	var out []byte
	for block := uint32(1); len(out) < keyLen; block++ {
		prf.Reset()
		prf.Write(salt)
		var b [4]byte
		binary.BigEndian.PutUint32(b[:], block)
		prf.Write(b[:])
		u := prf.Sum(nil)
		t := append([]byte(nil), u...)
		for i := 1; i < iter; i++ {
			prf.Reset()
			prf.Write(u)
			u = prf.Sum(u[:0])
			for j := range t {
				t[j] ^= u[j]
			}
		}
		out = append(out, t...)
	}
	return out[:keyLen]
}
