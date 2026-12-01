package main

import (
	"crypto/sha256"
	"encoding/hex"
	"testing"
)

func TestNewerVersion(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{{"1.0.57", "1.0.42", true}, {"v1.0.10", "1.0.9", true}, {"1.0.9", "1.0.10", false},
		{"1.0.5", "1.0.5", false}, {"2.0.0", "1.9.99", true}, {"1.0.1", "dev", true}} {
		if got := newerVersion(c.a, c.b); got != c.want {
			t.Errorf("newerVersion(%q, %q) = %v", c.a, c.b, got)
		}
	}
}

func TestVerifySum(t *testing.T) {
	bin := []byte("pretend exe")
	h := sha256.Sum256(bin)
	sums := []byte(hex.EncodeToString(h[:]) + "  qthclock-windows-amd64.exe\n0000  qthclock-linux-amd64\n")
	if err := verifySum(sums, "qthclock-windows-amd64.exe", bin); err != nil {
		t.Fatal(err)
	}
	if verifySum(sums, "qthclock-windows-amd64.exe", []byte("tampered")) == nil {
		t.Fatal("tampered download accepted")
	}
	if verifySum(sums, "qthclock-darwin-arm64", bin) == nil {
		t.Fatal("unlisted file accepted")
	}
}

func TestReleaseChanges(t *testing.T) {
	c := releaseChanges("## What's new\n\n- Solar conditions panel\n- Eight new themes\nNot a change\n")
	if len(c) != 2 || c[1].Subject != "Eight new themes" {
		t.Fatalf("%+v", c)
	}
}
