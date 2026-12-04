package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestCertStale(t *testing.T) {
	cert, err := makeCert([]string{"localhost", "127.0.0.1", "::1", "abc123container", "172.17.0.5", "192.168.1.50"})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if certStale(cert.Leaf, []string{"localhost", "127.0.0.1", "::1", "192.168.1.50"}, now) {
		t.Error("a certificate covering every required name was called stale")
	}
	if !certStale(cert.Leaf, []string{"localhost", "shack.example"}, now) {
		t.Error("a missing required name wasn't noticed")
	}
	if !certStale(cert.Leaf, []string{"localhost"}, now.AddDate(2, 0, -10)) {
		t.Error("a certificate about to expire wasn't renewed")
	}
	if !certStale(nil, nil, now) {
		t.Error("no certificate wasn't called stale")
	}
}

// An update recreates the container with a new hostname and address; the
// certificate (and the browser exception saved for it) must survive that.
func TestLoadCertKeptAcrossRestarts(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("QTHCLOCK_TLS_NAMES", "")
	first, err := loadCert(dir)
	if err != nil {
		t.Fatal(err)
	}
	// What an older version (or another container) left in the marker.
	os.WriteFile(filepath.Join(dir, "tls", "generated"), []byte("::1,127.0.0.1,0a1b2c3d4e5f,172.18.0.3,localhost"), 0o644)
	again, err := loadCert(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(first.Certificate[0], again.Certificate[0]) {
		t.Fatal("certificate was remade on restart")
	}
	// A name the owner added is a reason to remake it, once.
	t.Setenv("QTHCLOCK_TLS_NAMES", "192.168.1.50")
	added, err := loadCert(dir)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Equal(first.Certificate[0], added.Certificate[0]) {
		t.Fatal("certificate wasn't remade for the new name")
	}
	if added.Leaf.VerifyHostname("192.168.1.50") != nil {
		t.Fatal("new certificate doesn't cover the added name")
	}
	kept, _ := loadCert(dir)
	if !bytes.Equal(added.Certificate[0], kept.Certificate[0]) {
		t.Fatal("certificate was remade again with nothing changed")
	}
}
