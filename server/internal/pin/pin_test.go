package pin

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestTrustOnFirstUse(t *testing.T) {
	a := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer a.Close()
	b := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	b.TLS = &tls.Config{Certificates: []tls.Certificate{selfSigned(t)}}
	b.StartTLS()
	defer b.Close()

	var learned string
	c := &http.Client{Transport: &http.Transport{TLSClientConfig: Config("", func(fp string) { learned = fp })}}
	if _, err := c.Get(a.URL); err != nil || learned == "" {
		t.Fatalf("first use: %v %q", err, learned)
	}
	// Same pin, a different server (impersonation): refused.
	c2 := &http.Client{Transport: &http.Transport{TLSClientConfig: Config(learned, nil)}}
	if _, err := c2.Get(a.URL); err != nil {
		t.Fatalf("pinned server refused: %v", err)
	}
	if _, err := c2.Get(b.URL); err == nil || !strings.Contains(err.Error(), "certificate changed") {
		t.Fatalf("impostor accepted: %v", err)
	}
}

func selfSigned(t *testing.T) tls.Certificate {
	key, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	tpl := &x509.Certificate{SerialNumber: big.NewInt(2), IPAddresses: []net.IP{net.ParseIP("127.0.0.1")}}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}
}
