package main

import (
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

// In-app updates. In the Docker install a separate "updater" container (see
// updater/) can pull the latest code and rebuild QTHClock. QTHClock only
// relays the browser's requests to it, adding the updater's token, which it
// reads from a file the two containers share. Without the updater (e.g. on a
// Raspberry Pi install) /api/update/status reports "unavailable" and the UI
// shows nothing.

type updateRelay struct {
	url       string // e.g. http://updater:9300
	tokenFile string
	client    *http.Client
}

func newUpdateRelay() *updateRelay {
	return &updateRelay{
		url:       strings.TrimRight(os.Getenv("QTHCLOCK_UPDATER_URL"), "/"),
		tokenFile: os.Getenv("QTHCLOCK_UPDATER_TOKEN_FILE"),
		client:    &http.Client{Timeout: 3 * time.Minute},
	}
}

func (u *updateRelay) forward(method, path string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if u.url == "" {
			writeJSON(w, map[string]any{"unavailable": true})
			return
		}
		tok, err := os.ReadFile(u.tokenFile)
		if err != nil {
			writeJSON(w, map[string]any{"unavailable": true, "error": "updater not running yet"})
			return
		}
		req, _ := http.NewRequestWithContext(r.Context(), method, u.url+path, nil)
		req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(string(tok)))
		res, err := u.client.Do(req)
		if err != nil {
			writeJSON(w, map[string]any{"unavailable": true, "error": "can't reach the updater"})
			return
		}
		defer res.Body.Close()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(res.StatusCode)
		if res.StatusCode != http.StatusOK && !strings.HasPrefix(res.Header.Get("Content-Type"), "application/json") {
			b, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
			writeJSON(w, map[string]string{"error": strings.TrimSpace(string(b))})
			return
		}
		io.Copy(w, io.LimitReader(res.Body, 1<<20))
	}
}

func (u *updateRelay) routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/update/status", u.forward("GET", "/status"))
	mux.HandleFunc("POST /api/update/check", u.forward("POST", "/check"))
	mux.HandleFunc("POST /api/update/start", u.forward("POST", "/update"))
}
