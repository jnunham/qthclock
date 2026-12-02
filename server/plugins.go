package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"qthclock/internal/pin"
	"strings"
	"time"

	"qthclock/internal/logbook"
)

// Plugins are optional connections (Wavelog, DX Hunter) that are switched on
// and set up from Settings › Plugins in the browser. They're saved to
// config.json like everything else, but nobody has to edit that file.
//
// Secrets (Wavelog API key, DX Hunter password) are write-only: the browser
// is told whether one is stored, never what it is. A blank secret in a save
// keeps the stored one.

// pluginForm is what the browser sends for one plugin.
type pluginForm struct {
	Enabled       bool   `json:"enabled"`
	URL           string `json:"url"`
	Username      string `json:"username"`
	Secret        string `json:"secret"` // DX Hunter password or Wavelog API key
	StationID     string `json:"stationId"`
	SkipTLSVerify bool   `json:"skipTLSVerify"`
}

type pluginView struct {
	Name          string `json:"name"`
	Enabled       bool   `json:"enabled"`
	URL           string `json:"url"`
	Username      string `json:"username,omitempty"`
	HasSecret     bool   `json:"hasSecret"`
	StationID     string `json:"stationId,omitempty"`
	SkipTLSVerify bool   `json:"skipTLSVerify"`
}

var pluginNames = []string{"dxhunter", "wavelog"}

func (s *station) pluginViews() []pluginView {
	c := s.config()
	return []pluginView{
		{Name: "dxhunter", Enabled: c.DXHunter.Enabled, URL: c.DXHunter.URL, Username: c.DXHunter.Username,
			HasSecret: c.DXHunter.Password != "", SkipTLSVerify: c.DXHunter.SkipTLSVerify},
		{Name: "wavelog", Enabled: c.Wavelog.Enabled, URL: c.Wavelog.URL, HasSecret: c.Wavelog.APIKey != "",
			StationID: c.Wavelog.StationID, SkipTLSVerify: c.Wavelog.SkipTLSVerify},
	}
}

// applyPlugin merges a form into a copy of cfg and checks it.
func applyPlugin(cfg Config, name string, f pluginForm) (Config, error) {
	f.URL = strings.TrimRight(strings.TrimSpace(f.URL), "/")
	f.Username, f.Secret, f.StationID = strings.TrimSpace(f.Username), strings.TrimSpace(f.Secret), strings.TrimSpace(f.StationID)
	if f.URL != "" {
		u, err := url.Parse(f.URL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return cfg, errors.New("enter the full address, starting with http:// or https://")
		}
	}
	switch name {
	case "dxhunter":
		d := &cfg.DXHunter
		if f.URL != d.URL && f.Secret == "" && d.Password != "" {
			return cfg, errors.New("enter the password again for the new address")
		}
		if f.URL != d.URL || f.SkipTLSVerify != d.SkipTLSVerify || f.Secret != "" {
			d.CertSHA256 = "" // a new address (or re-entered password) trusts the certificate seen next
		}
		d.Enabled, d.URL, d.SkipTLSVerify = f.Enabled, f.URL, f.SkipTLSVerify
		if f.Username != "" {
			d.Username = f.Username
		}
		if f.Secret != "" {
			d.Password = f.Secret
		}
		if d.Enabled && (d.URL == "" || d.Password == "") {
			return cfg, errors.New("enter DX Hunter's address and password")
		}
	case "wavelog":
		w := &cfg.Wavelog
		if f.URL != w.URL && f.Secret == "" && w.APIKey != "" {
			return cfg, errors.New("enter the API key again for the new address")
		}
		if f.URL != w.URL || f.SkipTLSVerify != w.SkipTLSVerify || f.Secret != "" {
			w.CertSHA256 = ""
		}
		w.Enabled, w.URL, w.StationID, w.SkipTLSVerify = f.Enabled, f.URL, f.StationID, f.SkipTLSVerify
		if f.Secret != "" {
			w.APIKey = f.Secret
		}
		if w.Enabled && (w.URL == "" || w.APIKey == "") {
			return cfg, errors.New("enter your Wavelog address and API key")
		}
		if w.Enabled && !strings.HasPrefix(w.APIKey, "wl2_") && w.StationID == "" {
			return cfg, errors.New("a classic Wavelog API key also needs the station location ID")
		}
	default:
		return cfg, fmt.Errorf("unknown plugin %q", name)
	}
	return cfg, nil
}

// savePin remembers the self-signed certificate a plugin's server presented
// the first time, if the plugin still points at the same address.
func (s *station) savePin(name, forURL, fp string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	cfg := s.cfg
	switch {
	case name == "dxhunter" && cfg.DXHunter.URL == forURL && cfg.DXHunter.CertSHA256 == "":
		cfg.DXHunter.CertSHA256 = fp
	case name == "wavelog" && cfg.Wavelog.URL == forURL && cfg.Wavelog.CertSHA256 == "":
		cfg.Wavelog.CertSHA256 = fp
	default:
		return
	}
	if err := saveConfig(s.path, cfg, s.fileDemo); err != nil {
		log.Printf("plugin %s: saving certificate pin: %v", name, err)
		return
	}
	s.cfg = cfg
	log.Printf("plugin %s: trusting its certificate %s from now on", name, pin.Short(fp))
}

// setPlugin saves a plugin's settings and restarts just the plugins.
func (s *station) setPlugin(name string, f pluginForm) error {
	s.mu.Lock()
	cfg, err := applyPlugin(s.cfg, name, f)
	if err != nil {
		s.mu.Unlock()
		return err
	}
	if err := saveConfig(s.path, cfg, s.fileDemo); err != nil {
		s.mu.Unlock()
		return fmt.Errorf("saving %s: %w", s.path, err)
	}
	s.cfg = cfg
	if s.feedCtx != nil && cfg.configured() {
		s.startPlugins(s.feedCtx, cfg)
	}
	s.mu.Unlock()
	log.Printf("plugin %s: %s", name, map[bool]string{true: "on", false: "off"}[f.Enabled])
	return nil
}

// testPlugin tries the form's settings once without saving them.
func (s *station) testPlugin(ctx context.Context, name string, f pluginForm) (string, error) {
	f.Enabled = true
	cfg, err := applyPlugin(s.config(), name, f)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	switch name {
	case "dxhunter":
		st, err := s.newDXHunter(cfg).Fetch(ctx)
		if err != nil {
			return "", err
		}
		msg := fmt.Sprintf("Connected: %s profile, %d needed on the air now", st.Profile, st.Total)
		if st.Stats != nil {
			msg += fmt.Sprintf(" · %d DXCC confirmed", st.Stats.Confirmed)
		} else {
			msg += " · DX Hunter is still waiting for its Wavelog sync"
		}
		return msg, nil
	default: // wavelog
		var got []logbook.QSO
		w := newWavelog(cfg, func(q ...logbook.QSO) { got = append(got, q...) }, nil)
		if err := w.Poll(ctx); err != nil {
			return "", err
		}
		if len(got) == 0 {
			return "Connected, but Wavelog returned no QSOs yet", nil
		}
		return fmt.Sprintf("Connected: newest QSO %s on %s", got[0].Call, time.UnixMilli(got[0].Time).UTC().Format("Jan 2 15:04Z")), nil
	}
}

func (s *station) pluginRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/plugins", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, s.pluginViews())
	})
	read := func(w http.ResponseWriter, r *http.Request) (string, pluginForm, bool) {
		name := r.PathValue("name")
		var f pluginForm
		known := false
		for _, n := range pluginNames {
			known = known || n == name
		}
		if !known {
			http.Error(w, "unknown plugin", http.StatusNotFound)
			return "", f, false
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&f); err != nil {
			http.Error(w, "bad request", http.StatusBadRequest)
			return "", f, false
		}
		return name, f, true
	}
	fail := func(w http.ResponseWriter, err error) {
		w.WriteHeader(http.StatusBadRequest)
		writeJSON(w, map[string]string{"error": err.Error()})
	}
	mux.HandleFunc("PUT /api/plugins/{name}", func(w http.ResponseWriter, r *http.Request) {
		name, f, ok := read(w, r)
		if !ok {
			return
		}
		if err := s.setPlugin(name, f); err != nil {
			fail(w, err)
			return
		}
		writeJSON(w, s.pluginViews())
	})
	mux.HandleFunc("POST /api/plugins/{name}/test", func(w http.ResponseWriter, r *http.Request) {
		name, f, ok := read(w, r)
		if !ok {
			return
		}
		msg, err := s.testPlugin(r.Context(), name, f)
		if err != nil {
			fail(w, err)
			return
		}
		writeJSON(w, map[string]string{"message": msg})
	})
}
