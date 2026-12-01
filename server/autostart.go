package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
)

// "Start with Windows": a small .cmd in the user's Startup folder that
// launches QTHClock minimised, without opening a browser. Only offered on
// Windows; other systems use systemd (see scripts/qthclock.service) or Docker.

func startupFile() string {
	if runtime.GOOS != "windows" || os.Getenv("APPDATA") == "" {
		return ""
	}
	return filepath.Join(os.Getenv("APPDATA"), `Microsoft\Windows\Start Menu\Programs\Startup`, "QTHClock.cmd")
}

func autostartEnabled() bool {
	f := startupFile()
	if f == "" {
		return false
	}
	_, err := os.Stat(f)
	return err == nil
}

func setAutostart(on bool, cfgPath string) error {
	f := startupFile()
	if f == "" {
		return fmt.Errorf("start-up at login is only built in on Windows")
	}
	if !on {
		if err := os.Remove(f); err != nil && !os.IsNotExist(err) {
			return err
		}
		return nil
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	cfg, _ := filepath.Abs(cfgPath)
	body := fmt.Sprintf("@echo off\r\nrem Starts QTHClock at login (Settings > Start with Windows).\r\nstart \"QTHClock\" /min \"%s\" -no-browser -config \"%s\"\r\n", exe, cfg)
	return os.WriteFile(f, []byte(body), 0o644)
}

func autostartRoutes(mux *http.ServeMux, cfgPath string) {
	mux.HandleFunc("GET /api/autostart", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]bool{"supported": startupFile() != "", "enabled": autostartEnabled()})
	})
	mux.HandleFunc("PUT /api/autostart", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Enabled bool `json:"enabled"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&req); err != nil {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		if err := setAutostart(req.Enabled, cfgPath); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			writeJSON(w, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, map[string]bool{"supported": true, "enabled": autostartEnabled()})
	})
}
