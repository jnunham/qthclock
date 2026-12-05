// qthclock: a live-spotting ham radio display.
//
// The server holds connections to the spot feeds, merges them, and streams
// batches to any number of browsers using Server-Sent Events (/api/stream).
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"sync/atomic"
	"syscall"
	"time"

	"qthclock/internal/geo"
	"qthclock/internal/logbook"
	"qthclock/internal/solar"
	"qthclock/internal/sources"
	"qthclock/internal/spots"
)

func main() {
	cfgPath := flag.String("config", "", "path to config file (default: config.json here; on Windows %LOCALAPPDATA%\\QTHClock\\config.json)")
	noBrowser := flag.Bool("no-browser", false, "don't open a browser on start (Windows/macOS)")
	showVersion := flag.Bool("version", false, "print the version and exit")
	demo := flag.Bool("demo", false, "generate fake spots instead of connecting to live feeds")
	checkWL := flag.Bool("check-wavelog", false, "test the Wavelog connection once and exit")
	checkDX := flag.Bool("check-dxhunter", false, "test the DX Hunter connection once and exit")
	resetPW := flag.Bool("reset-password", false, "forget the admin password; the next change in the browser asks for a new one")
	flag.Parse()
	if *showVersion {
		fmt.Println("QTHClock", version)
		return
	}
	if *cfgPath == "" {
		*cfgPath = defaultConfigPath()
	}

	cfg, err := loadConfig(*cfgPath)
	if err != nil {
		log.Fatalf("config: %v", err)
	}
	resolveDataDir(&cfg, *cfgPath)
	if *resetPW {
		if err := os.Remove(filepath.Join(cfg.DataDir, authFile)); err != nil && !os.IsNotExist(err) {
			log.Fatalf("reset password: %v", err)
		}
		fmt.Println("Admin password removed. Open QTHClock in a browser to set a new one.")
		return
	}
	url := localURL(cfg.Listen)
	if !*checkWL && !*checkDX && alreadyRunning(cfg.Listen) {
		log.Printf("QTHClock is already running at %s", url)
		if !*noBrowser {
			openBrowser(url)
		}
		return
	}
	if *checkWL {
		os.Exit(checkWavelog(cfg))
	}
	if *checkDX {
		os.Exit(checkDXHunter(cfg))
	}
	fileDemo := cfg.Demo.Enabled
	if *demo {
		cfg.Demo.Enabled = true
	}
	// On Windows the browser setup wizard asks instead.
	if !cfg.configured() && !cfg.Demo.Enabled && stdinIsTerminal() && runtime.GOOS != "windows" {
		if err := promptStation(&cfg); err != nil {
			log.Printf("setup: %v", err)
		} else if err := saveConfig(*cfgPath, cfg, fileDemo); err != nil {
			log.Fatalf("saving %s: %v", *cfgPath, err)
		} else {
			log.Printf("saved %s", *cfgPath)
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	hub := spots.NewHub(cfg.HistoryMax, time.Duration(cfg.HistoryMinutes)*time.Minute)
	cty := geo.NewCTY()
	go func() {
		if err := cty.LoadOrFetch(filepath.Join(cfg.DataDir, "cty.dat"), cfg.CTY.URL); err != nil {
			log.Printf("cty: %v (RBN/cluster spots won't have map positions until cty.dat is available)", err)
		}
	}()

	recent := logbook.NewRecent(10, func(q []logbook.QSO) { hub.SetState("qsos", q) })
	// Where a QSO partner is: the grid they reported when they spotted me
	// (their own software's locator) is the source of truth; else the grid
	// in the log; else unknown, and they aren't put on the map at all. No
	// guessing from the callsign's country.
	recent.Locate = func(q *logbook.QSO) {
		if g, _, ok := hub.SpotterGrid(q.Call); ok {
			if la, lo, ok := geo.GridToLatLon(g); ok {
				q.Lat, q.Lon, q.Loc, q.SpotGrid = spots.F(la), spots.F(lo), "spot", g
				return
			}
		}
		q.SpotGrid = ""
		if la, lo, ok := geo.GridToLatLon(q.Grid); ok {
			q.Lat, q.Lon, q.Loc = spots.F(la), spots.F(lo), "grid"
			return
		}
		q.Lat, q.Lon, q.Loc = nil, nil, ""
	}
	go func() { // a QSO partner may spot me after the QSO is logged
		t := time.NewTicker(30 * time.Second)
		defer t.Stop()
		for range t.C {
			recent.Refresh()
		}
	}()

	// Map outlines (Natural Earth 1:50m, public domain): built once into
	// data/basemap.json. The map shows a plain grid until it's ready.
	worldPath := filepath.Join(cfg.DataDir, "basemap.json")
	go func() {
		// Retry a few times: right after boot the network may not be up yet.
		for attempt, wait := 1, 30*time.Second; ; attempt, wait = attempt+1, wait*2 {
			err := geo.EnsureBasemap(worldPath)
			if err == nil {
				log.Printf("map: outlines ready (%s)", worldPath)
				return
			}
			log.Printf("map: couldn't download the map outlines: %v", err)
			if attempt == 5 || ctx.Err() != nil {
				log.Printf("map: giving up for now; restart QTHClock to try again, or see README (QTHCLOCK_NATURAL_EARTH) for an offline install")
				return
			}
			log.Printf("map: retrying in %s", wait)
			select {
			case <-ctx.Done():
				return
			case <-time.After(wait):
			}
		}
	}()

	// Country shapes for the Classic map style: optional, fetched after the
	// outlines, and only once. Without them Classic shows plain land.
	countriesPath := filepath.Join(cfg.DataDir, "countries.json")
	go func() {
		sleep := func(d time.Duration) bool {
			select {
			case <-ctx.Done():
				return false
			case <-time.After(d):
				return true
			}
		}
		for { // after the outlines: they share the download mirrors
			if _, err := os.Stat(worldPath); err == nil {
				break
			}
			if !sleep(10 * time.Second) {
				return
			}
		}
		for attempt, wait := 1, time.Minute; ; attempt, wait = attempt+1, wait*2 {
			err := geo.EnsureCountries(countriesPath)
			if err == nil {
				return
			}
			log.Printf("map: couldn't get the country shapes (Classic map shows plain land): %v", err)
			if attempt == 4 || !sleep(wait) {
				return
			}
		}
	}()

	st := &station{cfg: cfg, path: *cfgPath, fileDemo: fileDemo, hub: hub, recent: recent, loc: sources.Locator{CTY: cty}, parent: ctx}
	st.start()

	// Space weather from NOAA SWPC. Each file is polled at its own pace with
	// conditional requests; every screen shares this one copy.
	homeLat, homeLon, _ := geo.GridToLatLon(cfg.Grid)
	space := solar.NewPoller(homeLat, homeLon)
	st.onHome = space.SetHome // a new grid moves the nearest ionosonde and aurora hemisphere
	if cfg.Solar.Enabled {
		if cfg.Demo.Enabled {
			hub.SetState("solar", solar.DemoReport())
		}
		go space.Run(ctx, func(r solar.Report) { hub.SetState("solar", r) })
	}

	display := newDisplaySettings(cfg.DataDir, hub)
	boot := time.Now().UnixMilli() // lets open screens notice a restart and reload new code

	mux := http.NewServeMux()
	guard := newGuard(cfg.DataDir)
	guard.routes(mux)
	mux.HandleFunc("GET /api/world", func(w http.ResponseWriter, r *http.Request) {
		if _, err := os.Stat(worldPath); err != nil {
			http.Error(w, "map outlines not ready yet", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, worldPath)
	})
	mux.HandleFunc("GET /api/countries", func(w http.ResponseWriter, r *http.Request) {
		if _, err := os.Stat(countriesPath); err != nil {
			http.Error(w, "country shapes not ready", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, countriesPath)
	})
	mux.HandleFunc("GET /api/aurora.jpg", func(w http.ResponseWriter, r *http.Request) {
		img, at := space.Aurora.Get()
		if img == nil {
			http.Error(w, "aurora image not downloaded yet", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		w.Header().Set("Cache-Control", "max-age=600")
		http.ServeContent(w, r, "aurora.jpg", at, bytes.NewReader(img))
	})
	st.pluginRoutes(mux)
	newUpdates(ctx, *cfgPath).routes(mux)
	autostartRoutes(mux, *cfgPath)
	mux.HandleFunc("GET /api/settings", display.get)
	mux.HandleFunc("PUT /api/settings", display.put)
	mux.HandleFunc("GET /api/config", func(w http.ResponseWriter, r *http.Request) {
		c := st.config()
		out := map[string]any{"callsign": c.Callsign, "grid": c.Grid,
			"demo": c.Demo.Enabled, "nearKm": c.NearKm, "configured": c.configured(), "boot": boot, "ips": lanIPs(),
			"feeds": c.feeds(), "version": version}
		if la, lo, ok := geo.GridToLatLon(c.Grid); ok {
			out["lat"], out["lon"] = la, lo
		}
		if e, _, _, ok := cty.Lookup(c.Callsign); ok {
			out["country"], out["cont"] = e.Name, e.Continent
		} else if c.Demo.Enabled {
			out["country"], out["cont"] = "United States", "NA"
		}
		out["wavelog"] = (c.Wavelog.Enabled && c.Wavelog.URL != "" && c.Wavelog.APIKey != "") || c.Demo.Enabled
		out["dxhunter"] = c.DXHunter.Enabled || c.Demo.Enabled
		writeJSON(w, out)
	})
	mux.HandleFunc("POST /api/setup", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Callsign, Grid string
			Feeds          *feedForm
			Password       string // admin password, created by the first-run wizard
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		newPassword := !guard.hasPassword()
		if newPassword {
			if err := checkNewPassword(req.Password); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				writeJSON(w, map[string]string{"error": err.Error()})
				return
			}
		}
		if err := st.setStation(req.Callsign, req.Grid, req.Feeds); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			writeJSON(w, map[string]string{"error": err.Error()})
			return
		}
		if newPassword {
			if err := guard.setPassword(req.Password); err != nil {
				w.WriteHeader(http.StatusInternalServerError)
				writeJSON(w, map[string]string{"error": err.Error()})
				return
			}
			guard.issue(w, r)
		}
		writeJSON(w, map[string]bool{"ok": true})
	})
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		h := hub.Stats()
		h["cty"] = cty.Loaded()
		writeJSON(w, h)
	})
	mux.HandleFunc("GET /api/stream", func(w http.ResponseWriter, r *http.Request) { serveSSE(w, r, hub) })
	mux.Handle("/", newStatic(cfg.WebDir, boot))

	srv := &http.Server{Addr: cfg.Listen, Handler: guard.wrap(mux), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		sh, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		srv.Shutdown(sh)
	}()
	ln, err := listen(cfg.Listen, 20*time.Second)
	if err != nil {
		log.Fatal(err)
	}
	windowsBanner(url)
	printURLs(cfg.Listen, st.config().configured(), tlsEnabled(cfg))
	if !*noBrowser {
		openBrowser(url)
	}
	currentListen, bootID = cfg.Listen, boot
	var handingOver atomic.Bool
	releasePort = func() { handingOver.Store(true); ln.Close() }
	if err := serveApp(srv, ln, cfg); err != nil && err != http.ErrServerClosed && !handingOver.Load() {
		log.Fatal(err)
	}
	if handingOver.Load() {
		select {} // the self-updater exits this process once the new one is up
	}
}

func serveSSE(w http.ResponseWriter, r *http.Request, hub *spots.Hub) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", 500)
		return
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("X-Accel-Buffering", "no")

	events, unsub := hub.Subscribe()
	defer unsub()
	fmt.Fprint(w, "retry: 3000\n\n")
	fl.Flush()

	keep := time.NewTicker(20 * time.Second)
	defer keep.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-keep.C:
			fmt.Fprint(w, ": ping\n\n")
			fl.Flush()
		case e, ok := <-events:
			if !ok {
				return
			}
			fmt.Fprintf(w, "event: %s\ndata: %s\n\n", e.Name, e.Data)
			fl.Flush()
		}
	}
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
