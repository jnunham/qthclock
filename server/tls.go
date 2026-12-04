package main

import (
	"bufio"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"fmt"
	"log"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// HTTPS for QTHClock: on by default, on the same port as before.
//
//   - A certificate is created on first start (data/tls/), self-signed, for
//     this computer's names and addresses. Browsers warn about it once; after
//     you accept it, everything (logins, API keys) is encrypted on the wire.
//     It is kept across updates and restarts (it's only remade when it nears
//     expiry or QTHCLOCK_TLS_NAMES gains a name), so the warning doesn't
//     come back.
//   - Your own certificate (e.g. from mkcert or Let's Encrypt) can replace it:
//     put cert.pem and key.pem in data/tls/ and delete data/tls/generated.
//   - QTHCLOCK_TLS=off turns it off (behind a reverse proxy that does HTTPS).
//   - QTHCLOCK_TLS_NAMES adds names/addresses to the generated certificate,
//     e.g. the host's LAN address when running in Docker.
//
// Plain http:// on the same port is redirected to https://, except from this
// same computer (loopback), which never crosses the network: the Windows app's
// browser window and the Docker health check keep working without a warning.

func tlsEnabled(cfg Config) bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv("QTHCLOCK_TLS")))
	if v == "" {
		v = strings.ToLower(cfg.TLS)
	}
	return v != "off" && v != "false" && v != "0" && v != "no"
}

// tlsNames lists every name the generated certificate is made for.
func tlsNames() []string {
	names := requiredNames(false)
	if h, err := os.Hostname(); err == nil && h != "" {
		names = append(names, h, h+".local")
	}
	names = append(names, lanIPs()...)
	slices.Sort(names)
	return slices.Compact(names)
}

// requiredNames lists the names an existing generated certificate must still
// cover to be kept. Inside a container the hostname and addresses are the
// container's own and change every time it is recreated (every update), so
// they don't count there: remaking the certificate for them would throw away
// the exception every browser saved, and a kiosk display would sit on a
// certificate warning instead of reloading. On a plain computer they're real
// names people browse to, so they do count.
func requiredNames(withHost bool) []string {
	names := []string{"localhost", "127.0.0.1", "::1"}
	for _, n := range strings.FieldsFunc(os.Getenv("QTHCLOCK_TLS_NAMES"), func(r rune) bool { return r == ',' || r == ' ' }) {
		names = append(names, n)
	}
	if withHost {
		if h, err := os.Hostname(); err == nil && h != "" {
			names = append(names, h)
		}
		names = append(names, lanIPs()...)
	}
	return names
}

func inContainer() bool {
	for _, f := range []string{"/.dockerenv", "/run/.containerenv"} {
		if _, err := os.Stat(f); err == nil {
			return true
		}
	}
	return false
}

// certStale reports whether a generated certificate must be remade: it's
// missing, expiring within 30 days, or doesn't cover a required name.
func certStale(leaf *x509.Certificate, required []string, now time.Time) bool {
	if leaf == nil || leaf.NotAfter.Sub(now) < 30*24*time.Hour {
		return true
	}
	for _, n := range required {
		if leaf.VerifyHostname(strings.Trim(n, "[]")) != nil {
			return true
		}
	}
	return false
}

// loadCert returns the certificate to serve, creating or renewing the
// generated one when needed. The SHA-256 fingerprint is logged so it can be
// compared with what the browser shows.
func loadCert(dataDir string) (tls.Certificate, error) {
	dir := filepath.Join(dataDir, "tls")
	certPath, keyPath, marker := filepath.Join(dir, "cert.pem"), filepath.Join(dir, "key.pem"), filepath.Join(dir, "generated")
	names := tlsNames()
	_, mErr := os.Stat(marker)
	generated := mErr == nil
	cert, err := tls.LoadX509KeyPair(certPath, keyPath)
	if err == nil && cert.Leaf == nil && len(cert.Certificate) > 0 {
		cert.Leaf, _ = x509.ParseCertificate(cert.Certificate[0])
	}
	stale := err != nil
	if err == nil && generated {
		stale = certStale(cert.Leaf, requiredNames(!inContainer()), time.Now())
	}
	if err != nil && !generated {
		if _, statErr := os.Stat(certPath); statErr == nil {
			return cert, fmt.Errorf("your certificate in %s didn't load: %v", dir, err)
		}
	}
	if stale {
		if cert, err = makeCert(names); err != nil {
			return cert, err
		}
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return cert, err
		}
		key, _ := x509.MarshalECPrivateKey(cert.PrivateKey.(*ecdsa.PrivateKey))
		if err := os.WriteFile(keyPath, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: key}), 0o600); err != nil {
			return cert, err
		}
		if err := os.WriteFile(certPath, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: cert.Certificate[0]}), 0o644); err != nil {
			return cert, err
		}
		os.WriteFile(marker, []byte(strings.Join(names, ",")), 0o644)
		log.Printf("https: created a certificate for %s", strings.Join(names, ", "))
	}
	sum := sha256.Sum256(cert.Certificate[0])
	log.Printf("https: certificate fingerprint SHA-256 %s", strings.ToUpper(hex.EncodeToString(sum[:])))
	return cert, nil
}

func makeCert(names []string) (tls.Certificate, error) {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, err
	}
	serial, _ := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 120))
	host, _ := os.Hostname()
	t := &x509.Certificate{
		SerialNumber:          serial,
		Subject:               pkix.Name{CommonName: "QTHClock " + host, Organization: []string{"QTHClock (self-signed)"}},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().AddDate(2, 0, 0),
		KeyUsage:              x509.KeyUsageDigitalSignature,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		BasicConstraintsValid: true,
	}
	for _, n := range names {
		if ip := net.ParseIP(n); ip != nil {
			t.IPAddresses = append(t.IPAddresses, ip)
		} else {
			t.DNSNames = append(t.DNSNames, n)
		}
	}
	der, err := x509.CreateCertificate(rand.Reader, t, t, &key.PublicKey, key)
	if err != nil {
		return tls.Certificate{}, err
	}
	leaf, _ := x509.ParseCertificate(der)
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key, Leaf: leaf}, nil
}

// splitListener sorts incoming connections on one port: TLS handshakes go to
// the HTTPS server, anything else to the plain-HTTP one.
type splitListener struct {
	net.Listener
	tlsC, plainC chan net.Conn
	once         sync.Once
	done         chan struct{}
}

func newSplitListener(ln net.Listener) *splitListener {
	s := &splitListener{Listener: ln, tlsC: make(chan net.Conn), plainC: make(chan net.Conn), done: make(chan struct{})}
	go s.loop()
	return s
}

func (s *splitListener) loop() {
	for {
		c, err := s.Listener.Accept()
		if err != nil {
			s.once.Do(func() { close(s.done) })
			return
		}
		go func() {
			c.SetReadDeadline(time.Now().Add(10 * time.Second))
			br := bufio.NewReader(c)
			first, err := br.Peek(1)
			c.SetReadDeadline(time.Time{})
			if err != nil {
				c.Close()
				return
			}
			pc := &peekedConn{Conn: c, r: br}
			ch := s.plainC
			if first[0] == 0x16 { // TLS handshake record
				ch = s.tlsC
			}
			select {
			case ch <- pc:
			case <-s.done:
				c.Close()
			}
		}()
	}
}

type peekedConn struct {
	net.Conn
	r *bufio.Reader
}

func (c *peekedConn) Read(b []byte) (int, error) { return c.r.Read(b) }

type chanListener struct {
	parent *splitListener
	c      chan net.Conn
}

func (l chanListener) Accept() (net.Conn, error) {
	select {
	case c := <-l.c:
		return c, nil
	case <-l.parent.done:
		return nil, net.ErrClosed
	}
}
func (l chanListener) Close() error   { return l.parent.Close() }
func (l chanListener) Addr() net.Addr { return l.parent.Addr() }

func (s *splitListener) TLS() net.Listener   { return chanListener{s, s.tlsC} }
func (s *splitListener) Plain() net.Listener { return chanListener{s, s.plainC} }

func isLoopback(r *http.Request) bool {
	ip := net.ParseIP(clientIP(r))
	return ip != nil && ip.IsLoopback()
}

// plainHandler serves this computer over http and sends everyone else to https.
func plainHandler(app http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if isLoopback(r) {
			app.ServeHTTP(w, r)
			return
		}
		if r.Host == "" {
			http.Error(w, "use https://", http.StatusBadRequest)
			return
		}
		http.Redirect(w, r, "https://"+r.Host+r.URL.RequestURI(), http.StatusPermanentRedirect)
	})
}

// serveApp runs the app on ln: HTTPS + redirect when TLS is on, plain HTTP otherwise.
func serveApp(srv *http.Server, ln net.Listener, cfg Config) error {
	if !tlsEnabled(cfg) {
		return srv.Serve(ln)
	}
	cert, err := loadCert(cfg.DataDir)
	if err != nil {
		return err
	}
	srv.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12, Certificates: []tls.Certificate{cert}}
	split := newSplitListener(ln)
	plain := &http.Server{Handler: plainHandler(srv.Handler), ReadHeaderTimeout: 10 * time.Second,
		ErrorLog: log.New(discard{}, "", 0)}
	go plain.Serve(split.Plain())
	srv.ErrorLog = log.New(tlsNoise{}, "", 0)
	err = srv.Serve(tls.NewListener(split.TLS(), srv.TLSConfig))
	plain.Close()
	if errors.Is(err, net.ErrClosed) {
		return http.ErrServerClosed
	}
	return err
}

type discard struct{}

func (discard) Write(b []byte) (int, error) { return len(b), nil }

// tlsNoise hides the handshake errors every browser causes until its user
// accepts the self-signed certificate.
type tlsNoise struct{}

func (tlsNoise) Write(b []byte) (int, error) {
	if s := string(b); !strings.Contains(s, "TLS handshake error") {
		log.Print(strings.TrimRight(s, "\n"))
	}
	return len(b), nil
}
