// Package dxhunter polls a DX Hunter server (github.com/jnunham/dxhunter) for
// the DXCC opportunities you still need, so the shack display can show them
// at a glance. DX Hunter does the logbook work (Wavelog sync, ATNO / band /
// digital needs, receiver filtering); QTHClock only reads its dashboard.
package dxhunter

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"qthclock/internal/pin"
	"strings"
	"time"
)

// Spot is one needed station on the air, in the short-key style of the
// display's other streams.
type Spot struct {
	Watched bool     `json:"watched,omitempty"`
	Call    string   `json:"call"`
	Entity  string   `json:"entity"`
	DXCC    int      `json:"dxcc,omitempty"`
	KHz     float64  `json:"f"`
	Band    string   `json:"b"`
	Mode    string   `json:"m"`
	De      string   `json:"de"`
	Src     string   `json:"src"`
	SNR     *int     `json:"snr,omitempty"`
	Km      *float64 `json:"km,omitempty"` // receiver distance from your QTH
	T       int64    `json:"t"`            // unix ms of the report
	Lat     *float64 `json:"lat,omitempty"`
	Lon     *float64 `json:"lon,omitempty"`
}

// Stats are your DXCC totals as DX Hunter computes them from Wavelog.
type Stats struct {
	Confirmed   int `json:"confirmed"`
	Worked      int `json:"worked"`
	Unconfirmed int `json:"unconfirmed"`
	ATNO        int `json:"atno"`
}

// State is what the display receives (SSE event "dxhunter").
type State struct {
	OK      bool   `json:"ok"`
	Error   string `json:"error,omitempty"`
	At      int64  `json:"at"`
	Profile string `json:"profile,omitempty"`
	Sync    string `json:"sync,omitempty"`
	Stats   *Stats `json:"stats,omitempty"`
	Total   int    `json:"total"`
	Spots   []Spot `json:"spots"`
}

// dashboard is the part of DX Hunter's GET /api/dashboard we use.
type dashboard struct {
	Spots []struct {
		Watched  bool     `json:"watched"`
		Call     string   `json:"call"`
		Entity   string   `json:"entity"`
		DXCC     *int     `json:"dxcc"`
		KHz      float64  `json:"khz"`
		Band     string   `json:"band"`
		Mode     string   `json:"mode"`
		Spotter  string   `json:"spotter"`
		Source   string   `json:"source"`
		SNR      *int     `json:"snr"`
		Distance *float64 `json:"distance"`
		Age      int      `json:"age"`
	} `json:"spots"`
	Visible int    `json:"visible"`
	Stats   *Stats `json:"stats"`
	Sync    string `json:"sync"`
	Profile string `json:"profile"`
}

type Poller struct {
	Stream        bool
	legacyUntil   time.Time
	URL           string // e.g. https://192.0.2.10:8096
	Username      string
	Password      string
	SkipTLSVerify bool   // DX Hunter makes a self-signed certificate: pin it instead of verifying a chain
	CertSHA256    string // pinned certificate; empty = remember the first one seen
	OnPin         func(fp string)
	Interval      time.Duration
	Max           int // spots passed to the display
	Publish       func(State)
	Locate        func(*Spot) // fills Lat/Lon from the callsign

	client *http.Client
}

func (p *Poller) init() {
	if p.client != nil {
		return
	}
	tr := http.DefaultTransport.(*http.Transport).Clone()
	if p.SkipTLSVerify {
		tr.TLSClientConfig = pin.Config(p.CertSHA256, p.OnPin)
	}
	p.client = &http.Client{Timeout: 20 * time.Second, Transport: tr}
	if p.Max <= 0 {
		p.Max = 12
	}
	if p.Interval <= 0 {
		p.Interval = 15 * time.Second
	}
}

// Fetch prefers a bounded display response and supports older dashboard-only servers. Used by Run and by `qthclock -check-dxhunter`.
func (p *Poller) Fetch(ctx context.Context) (State, error) {
	p.init()
	now := time.Now()
	st := State{At: now.UnixMilli(), Spots: []Spot{}}
	if now.Before(p.legacyUntil) {
		return p.fetch(ctx, "/api/dashboard", st)
	}
	return p.fetch(ctx, p.endpoint(""), st)
}

func (p *Poller) endpoint(suffix string) string {
	return fmt.Sprintf("/api/v1/opportunities%s?limit=%d", suffix, min(p.Max, 250))
}

func (p *Poller) fetch(ctx context.Context, path string, st State) (State, error) {
	url := strings.TrimRight(strings.TrimSpace(p.URL), "/") + path
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return st, fmt.Errorf("bad DX Hunter url %q: %w", p.URL, err)
	}
	req.SetBasicAuth(p.Username, p.Password)
	req.Header.Set("Accept", "application/json")
	res, err := p.client.Do(req)
	if err != nil {
		var cert *tls.CertificateVerificationError
		if errors.As(err, &cert) {
			return st, errors.New(`DX Hunter's certificate is self-signed: tick "Accept a self-signed HTTPS certificate" (skipTLSVerify)`)
		}
		return st, fmt.Errorf("can't reach DX Hunter at %s: %w", p.URL, err)
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound, http.StatusMethodNotAllowed:
		if path != "/api/dashboard" {
			res.Body.Close()
			p.legacyUntil = time.Now().Add(10 * time.Minute)
			return p.fetch(ctx, "/api/dashboard", st)
		}
		return st, fmt.Errorf("DX Hunter answered HTTP %d", res.StatusCode)
	case http.StatusUnauthorized:
		return st, errors.New("DX Hunter rejected the username or password")
	case http.StatusConflict:
		return st, errors.New("DX Hunter isn't set up yet: open it in a browser and finish the setup wizard")
	default:
		return st, fmt.Errorf("DX Hunter answered HTTP %d", res.StatusCode)
	}
	var d dashboard
	if err := json.NewDecoder(io.LimitReader(res.Body, 8<<20)).Decode(&d); err != nil {
		return st, fmt.Errorf("unexpected reply from DX Hunter (is the url right?): %w", err)
	}
	return p.state(d, st), nil
}

func (p *Poller) state(d dashboard, st State) State {
	now := time.UnixMilli(st.At)
	st.OK, st.Profile, st.Sync, st.Stats, st.Total = true, d.Profile, d.Sync, d.Stats, d.Visible
	for _, s := range d.Spots {
		if len(st.Spots) == p.Max {
			break
		}
		sp := Spot{Watched: s.Watched, Call: s.Call, Entity: s.Entity, KHz: s.KHz, Band: s.Band, Mode: s.Mode,
			De: s.Spotter, Src: s.Source, SNR: s.SNR, Km: s.Distance,
			T: now.Add(-time.Duration(s.Age) * time.Second).UnixMilli()}
		if s.DXCC != nil {
			sp.DXCC = *s.DXCC
		}
		if p.Locate != nil {
			p.Locate(&sp)
		}
		st.Spots = append(st.Spots, sp)
	}
	return st
}

// The optional stream sends one compact JSON snapshot per data line.
// A stalled proxy must not leave stale opportunities on the display.
func (p *Poller) stream(ctx context.Context) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	url := strings.TrimRight(strings.TrimSpace(p.URL), "/") + p.endpoint("/stream")
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return
	}
	req.SetBasicAuth(p.Username, p.Password)
	req.Header.Set("Accept", "text/event-stream")
	client := *p.client
	client.Timeout = 0
	watchdog := time.AfterFunc(20*time.Second, cancel)
	defer watchdog.Stop()
	res, err := client.Do(req)
	if err != nil {
		return
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") {
		return
	}
	scanner := bufio.NewScanner(res.Body)
	scanner.Buffer(nil, 8<<20)
	for scanner.Scan() {
		data, ok := strings.CutPrefix(scanner.Text(), "data:")
		if !ok {
			continue
		}
		var d dashboard
		if json.Unmarshal([]byte(data), &d) != nil {
			return
		}
		watchdog.Reset(20 * time.Second)
		if p.Publish != nil {
			p.Publish(p.state(d, State{At: time.Now().UnixMilli(), Spots: []Spot{}}))
		}
		if ctx.Err() != nil {
			return
		}
	}
}

// Run polls until ctx is cancelled. Errors are published (so the panel can
// say what's wrong) and back off up to five minutes.
func (p *Poller) Run(ctx context.Context) {
	p.init()
	wait := p.Interval
	lastErr := ""
	for {
		if p.Stream && !time.Now().Before(p.legacyUntil) {
			p.stream(ctx)
			if ctx.Err() != nil {
				return
			}
		}
		st, err := p.Fetch(ctx)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			st.Error = err.Error()
			if st.Error != lastErr {
				log.Printf("dxhunter: %v", err)
			}
			lastErr = st.Error
			wait = min(wait*2, 5*time.Minute)
		} else {
			if lastErr != "" {
				log.Printf("dxhunter: connected again")
			}
			lastErr, wait = "", p.Interval
		}
		if p.Publish != nil {
			p.Publish(st)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}

// Demo is a fixed sample for `make demo`, so the panel can be seen without a
// DX Hunter server.
func Demo(locate func(*Spot)) State {
	now := time.Now()
	snr := func(v int) *int { return &v }
	st := State{OK: true, At: now.UnixMilli(), Profile: "ATNO", Sync: "Current",
		Stats: &Stats{Confirmed: 87, Worked: 112, Unconfirmed: 25, ATNO: 228}, Total: 5}
	at := [][2]float64{{-54.4, 3.4}, {-51.7, -59.5}, {-43.9, -176.5}, {-21.2, -175.2}}
	for i, s := range []Spot{
		{Call: "3Y0J", Entity: "Bouvet", KHz: 14090.0, Band: "20m", Mode: "FT8", De: "DEMO", Src: "WSJT-X", SNR: snr(-14)},
		{Call: "VP8PJ", Entity: "Falkland Islands", KHz: 7056.0, Band: "40m", Mode: "FT8", De: "K1TTT", Src: "RBN", SNR: snr(6)},
		{Call: "ZL7DX", Entity: "Chatham Islands", KHz: 18100.0, Band: "17m", Mode: "FT8", De: "W3LPL", Src: "RBN", SNR: snr(3)},
		{Call: "A35JP", Entity: "Tonga", KHz: 21074.0, Band: "15m", Mode: "FT8", De: "N2QT", Src: "Cluster"},
	} {
		s.T = now.Add(-time.Duration(i*4) * time.Minute).UnixMilli()
		if locate != nil {
			locate(&s)
		}
		if s.Lat == nil {
			la, lo := at[i][0], at[i][1]
			s.Lat, s.Lon = &la, &lo
		}
		st.Spots = append(st.Spots, s)
	}
	return st
}
