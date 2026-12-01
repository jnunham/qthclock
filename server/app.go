package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// version is set by release builds (-ldflags "-X main.version=1.0.42").
// "dev" means built from source: no self-update.
var version = "dev"

// appDir is where a double-clicked Windows exe keeps config.json and data:
// %LOCALAPPDATA%\QTHClock. Elsewhere QTHClock keeps them next to where it
// was started, as before.
func appDir() string {
	if runtime.GOOS == "windows" {
		if base := os.Getenv("LOCALAPPDATA"); base != "" {
			return filepath.Join(base, "QTHClock")
		}
	}
	return ""
}

// defaultConfigPath picks config.json's location when -config isn't given.
func defaultConfigPath() string {
	if d := appDir(); d != "" {
		os.MkdirAll(d, 0o755)
		return filepath.Join(d, "config.json")
	}
	return "config.json"
}

// resolveDataDir makes a relative dataDir relative to config.json's folder,
// so the app works whatever folder it was started from.
func resolveDataDir(cfg *Config, cfgPath string) {
	if cfg.DataDir != "" && !filepath.IsAbs(cfg.DataDir) {
		if abs, err := filepath.Abs(filepath.Join(filepath.Dir(cfgPath), cfg.DataDir)); err == nil {
			cfg.DataDir = abs
		}
	}
}

// openBrowser shows the clock in the default browser (Windows and macOS;
// a Linux shack display usually runs a kiosk browser instead).
func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		cmd = exec.Command("open", url)
	default:
		return
	}
	if err := cmd.Start(); err != nil {
		log.Printf("couldn't open a browser (%v): open %s yourself", err, url)
	}
}

func localURL(listen string) string {
	_, port, err := net.SplitHostPort(listen)
	if err != nil || port == "" {
		port = "8073"
	}
	return "http://localhost:" + port
}

// alreadyRunning reports whether a QTHClock already answers on the port
// (someone double-clicked the exe twice).
func alreadyRunning(listen string) bool {
	c := &http.Client{Timeout: 2 * time.Second}
	res, err := c.Get(localURL(listen) + "/api/config")
	if err != nil {
		return false
	}
	defer res.Body.Close()
	var v struct {
		Boot int64 `json:"boot"`
	}
	return res.StatusCode == 200 && json.NewDecoder(res.Body).Decode(&v) == nil && v.Boot > 0
}

// listen binds the port, waiting up to wait for it to be released (after a
// self-update the previous copy is still letting go of it).
func listen(addr string, wait time.Duration) (net.Listener, error) {
	deadline := time.Now().Add(wait)
	for {
		ln, err := net.Listen("tcp", addr)
		if err == nil || time.Now().After(deadline) {
			if err != nil && isAddrInUse(err) {
				return nil, fmt.Errorf("port %s is already used by another program; set \"listen\" in config.json to another port, e.g. \":8080\"", strings.TrimPrefix(addr, ":"))
			}
			return ln, err
		}
		time.Sleep(500 * time.Millisecond)
	}
}

func isAddrInUse(err error) bool {
	var op *net.OpError
	return errors.As(err, &op) && strings.Contains(strings.ToLower(op.Err.Error()), "in use") ||
		strings.Contains(strings.ToLower(err.Error()), "only one usage of each socket address")
}

// windowsBanner tells someone who double-clicked the exe what's going on.
func windowsBanner(url string) {
	if runtime.GOOS != "windows" {
		return
	}
	fmt.Print("\x1b]0;QTHClock\x07") // window title
	fmt.Printf("\n  QTHClock %s is running at %s\n", version, url)
	fmt.Println("  Leave this window open (minimise it); close it to stop QTHClock.")
	fmt.Println("  Other screens on your network can open the addresses below.")
	fmt.Println()
}
