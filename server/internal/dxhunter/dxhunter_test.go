package dxhunter

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const sample = `{"spots":[
 {"call":"3Y0J","entity":"Bouvet","dxcc":24,"khz":14074.5,"band":"20m","mode":"FT8","spotter":"N0CALL","source":"WSJT-X","snr":-12,"distance":null,"age":30},
 {"call":"VP8XYZ","entity":"Falkland Islands","dxcc":141,"khz":7074.0,"band":"40m","mode":"FT8","spotter":"K1TTT","source":"RBN","snr":5,"distance":61.2,"age":300}],
 "visible":2,"stats":{"worked":120,"confirmed":87,"unconfirmed":33,"atno":220},
 "sync":"Current","profile":"ATNO"}`

func TestFetchDashboard(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, pw, ok := r.BasicAuth()
		if r.URL.Path != "/api/dashboard" || !ok || u != "op" || pw != "secret-pass" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Write([]byte(sample))
	}))
	defer srv.Close()

	p := &Poller{URL: srv.URL + "/", Username: "op", Password: "secret-pass", SkipTLSVerify: true, Max: 1,
		Locate: func(s *Spot) { la, lo := -54.4, 3.4; s.Lat, s.Lon = &la, &lo }}
	st, err := p.Fetch(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !st.OK || st.Total != 2 || len(st.Spots) != 1 || st.Stats.Confirmed != 87 || st.Profile != "ATNO" {
		t.Fatalf("unexpected state %+v", st)
	}
	s := st.Spots[0]
	if s.Call != "3Y0J" || s.DXCC != 24 || s.Src != "WSJT-X" || *s.SNR != -12 || s.Lat == nil || st.At-s.T != 30_000 {
		t.Fatalf("unexpected spot %+v", s)
	}

	p2 := &Poller{URL: srv.URL, Username: "op", Password: "wrong", SkipTLSVerify: true}
	if _, err := p2.Fetch(context.Background()); err == nil || !strings.Contains(err.Error(), "password") {
		t.Fatalf("want auth error, got %v", err)
	}
	p3 := &Poller{URL: srv.URL, Username: "op", Password: "secret-pass"}
	if _, err := p3.Fetch(context.Background()); err == nil || !strings.Contains(err.Error(), "skipTLSVerify") {
		t.Fatalf("want self-signed hint, got %v", err)
	}
}

func TestSetupNotFinished(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusConflict)
	}))
	defer srv.Close()
	_, err := (&Poller{URL: srv.URL}).Fetch(context.Background())
	if err == nil || !strings.Contains(err.Error(), "setup") {
		t.Fatalf("want setup hint, got %v", err)
	}
}
