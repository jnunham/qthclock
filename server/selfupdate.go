package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Self-update for the downloadable builds (Windows exe, Linux/macOS
// binaries) published as GitHub releases by .github/workflows/release.yml.
// The Docker install uses the updater container instead (updates.go).
//
// Update now: download this platform's binary and SHA256SUMS from the
// latest release, check the hash, run the new binary once (-version) to make
// sure it works here, swap it in (a running exe can be renamed, even on
// Windows), then hand over: release the port, start the new copy, and exit
// once it answers. If it doesn't within 40 s, put the old binary back and
// start that instead, and say so in the update dialog.

const releasesRepo = "jnunham/qthclock"

var (
	// Set by main once listening: stop accepting connections so the new
	// copy can take the port.
	releasePort func()
	bootID      int64
)

type selfUpdate struct {
	repo   string
	client *http.Client

	mu   sync.Mutex
	st   updateStatus
	rel  *release
	etag string
	busy bool
}

type updateChange struct {
	SHA     string `json:"sha"`
	Subject string `json:"subject"`
	When    string `json:"when"`
}

// updateStatus has the same shape as the Docker updater's, so the browser
// needs only one dialog.
type updateStatus struct {
	Current   string         `json:"current"`
	Latest    string         `json:"latest,omitempty"`
	Behind    int            `json:"behind"`
	Changes   []updateChange `json:"changes,omitempty"`
	State     string         `json:"state"`
	Step      string         `json:"step,omitempty"`
	Error     string         `json:"error,omitempty"`
	CheckedAt int64          `json:"checkedAt,omitempty"`
	Log       []string       `json:"log,omitempty"`
}

type release struct {
	Tag       string `json:"tag_name"`
	Body      string `json:"body"`
	Published string `json:"published_at"`
	Assets    []struct {
		Name string `json:"name"`
		URL  string `json:"browser_download_url"`
	} `json:"assets"`
}

func newSelfUpdate(ctx context.Context) *selfUpdate {
	u := &selfUpdate{repo: releasesRepo, client: &http.Client{Timeout: 5 * time.Minute},
		st: updateStatus{Current: version, State: "idle"}}
	if r := os.Getenv("QTHCLOCK_RELEASES_REPO"); r != "" {
		u.repo = r
	}
	// A failed update leaves a note for the copy that was put back.
	if exe, err := os.Executable(); err == nil {
		note := exe + ".update-failed"
		if b, err := os.ReadFile(note); err == nil {
			u.st.State, u.st.Error = "rolled_back", strings.TrimSpace(string(b))
			os.Remove(note)
		}
		// Tidy the previous version away once this one has run a while.
		go func() {
			select {
			case <-ctx.Done():
			case <-time.After(3 * time.Minute):
				os.Remove(exe + ".old")
			}
		}()
	}
	go func() {
		for {
			u.check(ctx)
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Hour):
			}
		}
	}()
	return u
}

func (u *selfUpdate) status() updateStatus {
	u.mu.Lock()
	defer u.mu.Unlock()
	s := u.st
	s.Changes = append([]updateChange(nil), u.st.Changes...)
	s.Log = append([]string(nil), u.st.Log...)
	return s
}

func (u *selfUpdate) set(f func(*updateStatus)) {
	u.mu.Lock()
	f(&u.st)
	u.mu.Unlock()
}

func (u *selfUpdate) logf(format string, a ...any) {
	line := time.Now().UTC().Format("15:04:05 ") + fmt.Sprintf(format, a...)
	log.Print("update: " + line)
	u.set(func(s *updateStatus) { s.Log = append(s.Log, line) })
}

// newerVersion reports whether a ("1.0.57") is newer than b ("1.0.42").
func newerVersion(a, b string) bool {
	pa, pb := strings.Split(strings.TrimPrefix(a, "v"), "."), strings.Split(strings.TrimPrefix(b, "v"), ".")
	for i := 0; i < max(len(pa), len(pb)); i++ {
		var x, y int
		if i < len(pa) {
			x, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			y, _ = strconv.Atoi(pb[i])
		}
		if x != y {
			return x > y
		}
	}
	return false
}

// releaseChanges reads the "- subject" lines the release workflow writes.
func releaseChanges(body string) []updateChange {
	var out []updateChange
	sc := bufio.NewScanner(strings.NewReader(body))
	for sc.Scan() {
		l := strings.TrimSpace(sc.Text())
		if strings.HasPrefix(l, "- ") {
			out = append(out, updateChange{Subject: strings.TrimPrefix(l, "- ")})
		}
	}
	return out
}

func (u *selfUpdate) check(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	api := "https://api.github.com"
	if v := os.Getenv("QTHCLOCK_RELEASES_API"); v != "" { // tests only
		api = strings.TrimRight(v, "/")
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", api+"/repos/"+u.repo+"/releases/latest", nil)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "QTHClock/"+version)
	u.mu.Lock()
	if u.etag != "" {
		req.Header.Set("If-None-Match", u.etag) // unchanged: a free 304
	}
	u.mu.Unlock()
	res, err := u.client.Do(req)
	if err != nil {
		u.set(func(s *updateStatus) { s.CheckedAt = time.Now().UnixMilli() })
		log.Printf("update check: %v", err)
		return
	}
	defer res.Body.Close()
	now := time.Now().UnixMilli()
	switch res.StatusCode {
	case http.StatusNotModified:
		u.set(func(s *updateStatus) { s.CheckedAt = now })
		return
	case http.StatusOK:
	default:
		u.set(func(s *updateStatus) { s.CheckedAt = now })
		log.Printf("update check: GitHub answered HTTP %d", res.StatusCode)
		return
	}
	var rel release
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&rel); err != nil {
		log.Printf("update check: %v", err)
		return
	}
	latest := strings.TrimPrefix(rel.Tag, "v")
	u.mu.Lock()
	defer u.mu.Unlock()
	u.etag, u.rel = res.Header.Get("ETag"), &rel
	u.st.Latest, u.st.CheckedAt, u.st.Behind, u.st.Changes = latest, now, 0, nil
	if newerVersion(latest, version) {
		u.st.Changes = releaseChanges(rel.Body)
		u.st.Behind = max(1, len(u.st.Changes))
	}
}

func assetName() string {
	ext := ""
	if runtime.GOOS == "windows" {
		ext = ".exe"
	}
	return fmt.Sprintf("qthclock-%s-%s%s", runtime.GOOS, runtime.GOARCH, ext)
}

func (u *selfUpdate) download(ctx context.Context, url string, limit int64) ([]byte, error) {
	req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
	req.Header.Set("User-Agent", "QTHClock/"+version)
	res, err := u.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("HTTP %d", res.StatusCode)
	}
	return io.ReadAll(io.LimitReader(res.Body, limit))
}

// start runs an update in the background.
func (u *selfUpdate) start() error {
	u.mu.Lock()
	if u.busy {
		u.mu.Unlock()
		return errors.New("an update is already running")
	}
	rel := u.rel
	if rel == nil || !newerVersion(strings.TrimPrefix(rel.Tag, "v"), version) {
		u.mu.Unlock()
		return errors.New("no newer version to install")
	}
	u.busy = true
	u.st.State, u.st.Error, u.st.Step, u.st.Log = "updating", "", "Starting", nil
	u.mu.Unlock()
	go u.run(*rel)
	return nil
}

func (u *selfUpdate) fail(err error) {
	u.logf("failed: %v", err)
	u.set(func(s *updateStatus) { s.State, s.Error, s.Step = "failed", err.Error(), "" })
	u.mu.Lock()
	u.busy = false
	u.mu.Unlock()
}

func (u *selfUpdate) step(s string) {
	u.set(func(st *updateStatus) { st.Step = s })
	u.logf("%s", s)
}

func (u *selfUpdate) run(rel release) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	latest := strings.TrimPrefix(rel.Tag, "v")
	want := assetName()
	var binURL, sumURL string
	for _, a := range rel.Assets {
		switch a.Name {
		case want:
			binURL = a.URL
		case "SHA256SUMS":
			sumURL = a.URL
		}
	}
	if binURL == "" || sumURL == "" {
		u.fail(fmt.Errorf("release %s has no %s (or no SHA256SUMS)", rel.Tag, want))
		return
	}
	exe, err := os.Executable()
	if err == nil {
		exe, err = filepath.EvalSymlinks(exe)
	}
	if err != nil {
		u.fail(fmt.Errorf("can't find my own program file: %v", err))
		return
	}

	u.step("Downloading QTHClock " + latest)
	sums, err := u.download(ctx, sumURL, 64<<10)
	if err != nil {
		u.fail(fmt.Errorf("downloading SHA256SUMS: %v", err))
		return
	}
	bin, err := u.download(ctx, binURL, 200<<20)
	if err != nil {
		u.fail(fmt.Errorf("downloading %s: %v", want, err))
		return
	}
	u.step("Checking the download")
	if err := verifySum(sums, want, bin); err != nil {
		u.fail(err)
		return
	}
	next := exe + ".new"
	if err := os.WriteFile(next, bin, 0o755); err != nil {
		u.fail(fmt.Errorf("can't write next to %s (is it in a read-only folder like Program Files?): %v", exe, err))
		return
	}
	out, err := exec.CommandContext(ctx, next, "-version").CombinedOutput()
	if err != nil || !strings.Contains(string(out), latest) {
		os.Remove(next)
		u.fail(fmt.Errorf("the new version didn't run on this computer: %v %s", err, strings.TrimSpace(string(out))))
		return
	}

	u.step("Installing")
	old := exe + ".old"
	os.Remove(old)
	if err := os.Rename(exe, old); err != nil {
		os.Remove(next)
		u.fail(fmt.Errorf("can't replace %s: %v", exe, err))
		return
	}
	if err := os.Rename(next, exe); err != nil {
		os.Rename(old, exe)
		u.fail(fmt.Errorf("can't put the new version in place: %v", err))
		return
	}

	u.step("Restarting on " + latest)
	if os.Getenv("INVOCATION_ID") != "" {
		// Running under systemd: exit and let it start the new binary.
		time.Sleep(time.Second)
		os.Exit(0)
	}
	if err := handOver(exe, old); err != nil {
		u.fail(err)
	}
}

func verifySum(sums []byte, name string, bin []byte) error {
	got := sha256.Sum256(bin)
	sc := bufio.NewScanner(bytes.NewReader(sums))
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) == 2 && strings.TrimPrefix(f[1], "*") == name {
			if strings.EqualFold(f[0], hex.EncodeToString(got[:])) {
				return nil
			}
			return fmt.Errorf("%s doesn't match its published checksum; not installing it", name)
		}
	}
	return fmt.Errorf("SHA256SUMS doesn't list %s", name)
}

// handOver starts the new binary and exits once it answers; if it doesn't,
// the previous binary is restored and started instead.
func handOver(exe, old string) error {
	args := os.Args[1:]
	noBrowser := false
	for _, a := range args {
		noBrowser = noBrowser || strings.TrimLeft(a, "-") == "no-browser"
	}
	if !noBrowser {
		args = append(args, "-no-browser") // open screens reload by themselves
	}
	launch := func() (*exec.Cmd, error) {
		cmd := exec.Command(exe, args...)
		cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
		return cmd, cmd.Start()
	}
	if releasePort != nil {
		releasePort()
	}
	cmd, err := launch()
	if err == nil && answers(40*time.Second) {
		log.Printf("update: the new version is running; this one is exiting")
		os.Exit(0)
	}
	if cmd != nil && cmd.Process != nil {
		cmd.Process.Kill()
		cmd.Wait()
	}
	why := "the new version didn't start"
	if err != nil {
		why += ": " + err.Error()
	}
	log.Printf("update: %s; putting the previous version back", why)
	os.Remove(exe + ".bad")
	os.Rename(exe, exe+".bad")
	if rerr := os.Rename(old, exe); rerr != nil {
		return fmt.Errorf("%s, and putting the previous version back failed: %v (it's at %s)", why, rerr, old)
	}
	os.WriteFile(exe+".update-failed", []byte(why+", so the previous version was put back."), 0o644)
	if _, err := launch(); err != nil {
		return fmt.Errorf("%s; restarting the previous version failed: %v", why, err)
	}
	os.Exit(0)
	return nil
}

// answers waits for a different QTHClock process (new boot id) on our port.
func answers(wait time.Duration) bool {
	c := &http.Client{Timeout: 2 * time.Second}
	deadline := time.Now().Add(wait)
	for time.Now().Before(deadline) {
		time.Sleep(time.Second)
		res, err := c.Get(localURL(currentListen) + "/api/config")
		if err != nil {
			continue
		}
		var v struct {
			Boot int64 `json:"boot"`
		}
		ok := json.NewDecoder(res.Body).Decode(&v) == nil && v.Boot != 0 && v.Boot != bootID
		res.Body.Close()
		if ok {
			return true
		}
	}
	return false
}

var currentListen = ":8073"

func (u *selfUpdate) routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/update/status", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, u.status()) })
	mux.HandleFunc("POST /api/update/check", func(w http.ResponseWriter, r *http.Request) {
		u.check(r.Context())
		writeJSON(w, u.status())
	})
	mux.HandleFunc("POST /api/update/start", func(w http.ResponseWriter, r *http.Request) {
		if err := u.start(); err != nil {
			w.WriteHeader(http.StatusConflict)
			writeJSON(w, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, u.status())
	})
}

// newUpdates picks how this install updates itself: the Docker updater
// container, GitHub releases for a downloaded binary, or not at all for a
// build from source.
func newUpdates(ctx context.Context, cfgPath string) interface{ routes(*http.ServeMux) } {
	if os.Getenv("QTHCLOCK_UPDATER_URL") != "" {
		return newUpdateRelay()
	}
	if version != "dev" {
		return newSelfUpdate(ctx)
	}
	return newUpdateRelay() // reports "unavailable"
}
