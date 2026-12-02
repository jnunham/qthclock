// Package pin trusts one specific self-signed certificate.
//
// Home servers like DX Hunter and Wavelog often use a self-signed HTTPS
// certificate, which normal verification rejects. Turning verification off
// would let anyone on the network impersonate the server and collect the
// password or API key. Instead the first certificate seen is remembered
// (its SHA-256 fingerprint) and every later connection must present the
// same one: "trust on first use", like SSH host keys.
package pin

import (
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync"
)

// Fingerprint is the uppercase hex SHA-256 of a certificate.
func Fingerprint(c *x509.Certificate) string {
	sum := sha256.Sum256(c.Raw)
	return strings.ToUpper(hex.EncodeToString(sum[:]))
}

// Short formats a fingerprint for people: the first 8 bytes, colon-separated.
func Short(fp string) string {
	var parts []string
	for i := 0; i+2 <= len(fp) && i < 16; i += 2 {
		parts = append(parts, fp[i:i+2])
	}
	return strings.Join(parts, ":")
}

// Config returns a TLS client config that accepts only the certificate with
// fingerprint want. With want empty, the first certificate seen is accepted
// and handed to learn (to be saved), and is required from then on.
func Config(want string, learn func(fp string)) *tls.Config {
	var mu sync.Mutex
	want = strings.ToUpper(strings.ReplaceAll(want, ":", ""))
	return &tls.Config{
		MinVersion: tls.VersionTLS12,
		// Chain verification is replaced by the fingerprint check below.
		InsecureSkipVerify: true,
		VerifyConnection: func(cs tls.ConnectionState) error {
			if len(cs.PeerCertificates) == 0 {
				return errors.New("server sent no certificate")
			}
			got := Fingerprint(cs.PeerCertificates[0])
			mu.Lock()
			defer mu.Unlock()
			if want == "" {
				want = got
				if learn != nil {
					learn(got)
				}
				return nil
			}
			if got != want {
				return fmt.Errorf("the server's certificate changed (expected %s, got %s): if you reinstalled it, save the plugin settings again to trust the new one; otherwise something on your network may be impersonating it", Short(want), Short(got))
			}
			return nil
		},
	}
}
