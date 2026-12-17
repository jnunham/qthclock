// Package solar polls NOAA SWPC for space weather (solar flux, sunspot
// number, X-ray class, planetary K and A indices and the 3-day Kp forecast,
// solar wind speed and IMF Bt/Bz, NOAA R/S/G scales, hemispheric power, the
// aurora oval image) and KC2G for live ionosonde data near your QTH.
//
// Being a good API citizen:
//   - one server fetches for every screen; browsers never call NOAA
//   - each item is polled no faster than NOAA updates it (see intervals)
//   - conditional requests (ETag / If-Modified-Since): unchanged files cost
//     NOAA a 304 with no body
//   - an identifying User-Agent, and failures back off instead of retrying
package solar

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	base      = "https://services.swpc.noaa.gov/"
	userAgent = "QTHClock/1.0 (amateur radio shack display; +https://github.com/jnunham/qthclock)"
)

// KpPoint is one 3-hour planetary Kp value.
type KpPoint struct {
	T  int64   `json:"t"` // start of the 3-hour period, unix ms
	Kp float64 `json:"kp"`
}

// Scale is one NOAA space weather scale (R radio blackouts, S radiation
// storms, G geomagnetic storms): the level now, or a forecast probability.
type Scale struct {
	Level    int      `json:"level"`              // 0 = none, 1..5 = R1..R5 etc.
	Text     string   `json:"text,omitempty"`     // "none", "minor", ...
	Prob     *float64 `json:"prob,omitempty"`     // S forecast: chance of S1+
	MinorPct *float64 `json:"minorPct,omitempty"` // R forecast: chance of R1-R2
	MajorPct *float64 `json:"majorPct,omitempty"` // R forecast: chance of R3+
}

// ScaleDay is NOAA's scales for one day ("now" or a forecast date).
type ScaleDay struct {
	Date string `json:"date"`
	R    Scale  `json:"r"`
	S    Scale  `json:"s"`
	G    Scale  `json:"g"`
}

// Ionosonde is the latest reading from the nearest qualifying ionosonde.
type Ionosonde struct {
	Station string   `json:"station"`
	Km      float64  `json:"km"`
	At      int64    `json:"at"`             // unix ms
	CS      float64  `json:"cs"`             // KC2G/GIRO confidence score, 0-100
	MUF     *float64 `json:"muf,omitempty"`  // MUF(3000)F2, MHz
	FoF2    *float64 `json:"fof2,omitempty"` // F2 critical frequency, MHz
	FoEs    *float64 `json:"foes,omitempty"` // sporadic E critical frequency, MHz
	HmF2    *float64 `json:"hmf2,omitempty"` // F2 peak height, km
	AgeMin  int      `json:"ageMin"`         // minutes old when picked
}

type Report struct {
	SFI    *float64   `json:"sfi,omitempty"`
	SFIAt  int64      `json:"sfiAt,omitempty"`
	SSN    *float64   `json:"ssn,omitempty"` // daily sunspot number
	SSNAt  int64      `json:"ssnAt,omitempty"`
	Wind   *float64   `json:"wind,omitempty"` // solar wind speed, km/s
	WindAt int64      `json:"windAt,omitempty"`
	Bt     *float64   `json:"bt,omitempty"` // IMF total field, nT
	Bz     *float64   `json:"bz,omitempty"` // IMF Bz (GSM), nT; negative = southward
	MagAt  int64      `json:"magAt,omitempty"`
	XRayAt int64      `json:"xrayAt,omitempty"`
	KpFc   []KpPoint  `json:"kpFc,omitempty"`   // NOAA's predicted 3-hour Kp
	Scales []ScaleDay `json:"scales,omitempty"` // [0] = now, then forecast days
	Iono   *Ionosonde `json:"iono,omitempty"`
	// IonoMap is KC2G's assimilated ionosphere map read at the QTH (see
	// ionomap.go): MUF and foF2 for your own grid.
	IonoMap *IonoMap `json:"ionoMap,omitempty"`
	// IonoNote says why there's no ionosonde reading (none nearby, or KC2G
	// unreachable), so the screen can explain instead of going blank.
	IonoNote string    `json:"ionoNote,omitempty"`
	Kp       *float64  `json:"kp,omitempty"`      // latest estimated Kp (1-minute)
	KpMax24  *float64  `json:"kpMax24,omitempty"` // highest 3-hour Kp in the last 24 h
	A        *float64  `json:"a,omitempty"`       // estimated planetary A for today (UTC)
	HPINorth *float64  `json:"hpiN,omitempty"`    // hemispheric power, GW
	HPISouth *float64  `json:"hpiS,omitempty"`
	XRay     string    `json:"xray,omitempty"` // e.g. "C2.4"
	XRayRaw  *float64  `json:"xrayRaw,omitempty"`
	Kp24     []KpPoint `json:"kp24,omitempty"`   // last 24 h of 3-hour Kp
	Aurora   int64     `json:"aurora,omitempty"` // when the aurora image last changed (cache-buster)
	Updated  int64     `json:"updated"`
}

// item is one NOAA file with its own polling interval.
type item struct {
	name     string
	path     string // under NOAA SWPC's base URL
	url      string // or a full URL elsewhere
	every    time.Duration
	next     time.Time
	failures int
	etag     string
	modified string
	body     []byte
	apply    func(r *Report, body []byte) error
	onErr    func(r *Report, err error) // optional: show a fetch failure
}

// Aurora holds the latest aurora oval image for the hemisphere you're in.
type Aurora struct {
	mu   sync.RWMutex
	img  []byte
	at   time.Time
	path string
}

func (a *Aurora) Get() ([]byte, time.Time) {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.img, a.at
}

type Poller struct {
	client *http.Client
	items  []*item
	Aurora *Aurora

	mu       sync.Mutex
	lat, lon float64
	moved    bool      // home changed: re-pick the ionosonde
	stations []ionoRow // last KC2G download
	mufMap   []contour // KC2G's MUF(3000) contours
	fof2Map  []contour // KC2G's foF2 contours
	mapAt    time.Time
}

// NewPoller sets up the feeds for a QTH at lat, lon (degrees).
func NewPoller(lat, lon float64) *Poller {
	p := &Poller{client: &http.Client{Timeout: 30 * time.Second}, Aurora: &Aurora{}, lat: lat, lon: lon}
	hemi := "north"
	if lat < 0 {
		hemi = "south"
	}
	p.Aurora.path = "images/animations/ovation/" + hemi + "/latest.jpg"
	p.items = []*item{
		// Daily value: hourly is plenty.
		{name: "sfi", path: "json/f107_cm_flux.json", every: time.Hour, apply: applySFI},
		// 1-minute data; we show it every 10 minutes.
		{name: "kp", path: "json/planetary_k_index_1m.json", every: 10 * time.Minute, apply: applyKpNow},
		// 3-hour values (and running A): changes at most every 3 h, check every 30 min.
		{name: "kp3h", path: "products/noaa-planetary-k-index.json", every: 30 * time.Minute, apply: applyKp3h},
		// Daily sunspot number. A long history file (~10k rows), so rarely,
		// and conditional requests make unchanged checks nearly free.
		{name: "ssn", path: "json/solar-cycle/swpc_observed_ssn.json", every: 6 * time.Hour, apply: applySSN},
		// 1-minute summaries from the real-time solar wind; 5 minutes is plenty.
		{name: "wind", path: "products/summary/solar-wind-speed.json", every: 5 * time.Minute, apply: applyWind},
		{name: "mag", path: "products/summary/solar-wind-mag-field.json", every: 5 * time.Minute, apply: applyMag},
		// Kp forecast and NOAA scales are issued a few times a day.
		{name: "kpfc", path: "products/noaa-planetary-k-index-forecast.json", every: time.Hour, apply: applyKpForecast},
		{name: "scales", path: "products/noaa-scales.json", every: 30 * time.Minute, apply: applyScales},
		// KC2G's ionosonde summary (GIRO data); stations report every 5-15 min.
		{name: "iono", url: kc2gStations, every: 10 * time.Minute, apply: p.applyIono,
			onErr: func(r *Report, err error) {
				r.Iono, r.IonoNote = nil, "can't reach KC2G for ionosonde data ("+err.Error()+")"
			}},
		// KC2G's assimilated maps are rebuilt every 15 minutes.
		{name: "mufmap", url: kc2gMUFMap, every: 15 * time.Minute, apply: p.applyMap(false)},
		{name: "fof2map", url: kc2gFoF2Map, every: 15 * time.Minute, apply: p.applyMap(true)},
		// 5-minute cadence; every 10 minutes is enough for a display.
		{name: "hpi", path: "text/aurora-nowcast-hemi-power.txt", every: 10 * time.Minute, apply: applyHPI},
		{name: "xray", path: "json/goes/primary/xrays-6-hour.json", every: 10 * time.Minute, apply: applyXray},
		{name: "aurora", path: p.Aurora.path, every: 15 * time.Minute, apply: func(r *Report, b []byte) error {
			// NOAA overwrites this file every few minutes; a download caught
			// mid-write is cut off. Keep the previous image unless this one
			// is a complete JPEG.
			if !completeJPEG(b) {
				return fmt.Errorf("incomplete aurora image (%d bytes); keeping the previous one", len(b))
			}
			p.Aurora.mu.Lock()
			p.Aurora.img, p.Aurora.at = b, time.Now()
			p.Aurora.mu.Unlock()
			r.Aurora = time.Now().UnixMilli()
			return nil
		}},
	}
	return p
}

// Run polls each item when it's due and publishes the merged report when
// anything changed.
func (p *Poller) Run(ctx context.Context, publish func(Report)) {
	var r Report
	for {
		changed := false
		now := time.Now()
		p.mu.Lock()
		if p.moved {
			p.moved = false
			changed = p.pickIono(&r) || changed
			if p.mufMap != nil || p.fof2Map != nil {
				p.readMap(&r)
				changed = true
			}
			hemi := "north"
			if p.lat < 0 {
				hemi = "south"
			}
			for _, it := range p.items {
				if it.name == "aurora" && !strings.Contains(it.path, "/"+hemi+"/") {
					it.path = "images/animations/ovation/" + hemi + "/latest.jpg"
					it.etag, it.modified, it.next = "", "", time.Time{}
				}
			}
		}
		p.mu.Unlock()
		for _, it := range p.items {
			if now.Before(it.next) {
				continue
			}
			fresh, err := p.fetch(ctx, it)
			if err != nil {
				it.failures++
				// Back off on errors: 2, 4, 8 ... up to 60 minutes.
				wait := time.Duration(math.Min(60, math.Pow(2, float64(it.failures)))) * time.Minute
				it.next = now.Add(wait)
				if it.failures <= 3 || it.failures%10 == 0 {
					log.Printf("solar: %s: %v (retrying in %s)", it.name, err, wait)
				}
				// Only worth publishing once real data has gone out; until
				// then (or in demo mode) a lone error would blank the panel.
				if it.onErr != nil && r.Updated != 0 {
					it.onErr(&r, err)
					changed = true
				}
				continue
			}
			it.failures = 0
			it.next = now.Add(it.every)
			if !fresh {
				continue // 304 Not Modified
			}
			if err := it.apply(&r, it.body); err != nil {
				log.Printf("solar: %s: %v", it.name, err)
				// Bad content (e.g. a half-written file): forget the cache
				// validators and try again in a couple of minutes.
				it.etag, it.modified = "", ""
				it.next = now.Add(2 * time.Minute)
				continue
			}
			changed = true
		}
		if changed {
			r.Updated = time.Now().UnixMilli()
			publish(r)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(30 * time.Second):
		}
	}
}

// fetch does a conditional GET. fresh is false when NOAA says nothing changed.
func (p *Poller) fetch(ctx context.Context, it *item) (fresh bool, err error) {
	u := it.url
	if u == "" {
		u = base + it.path
	}
	req, _ := http.NewRequestWithContext(ctx, "GET", u, nil)
	req.Header.Set("User-Agent", userAgent)
	if it.etag != "" {
		req.Header.Set("If-None-Match", it.etag)
	}
	if it.modified != "" {
		req.Header.Set("If-Modified-Since", it.modified)
	}
	resp, err := p.client.Do(req)
	if err != nil {
		return false, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotModified {
		return false, nil
	}
	if resp.StatusCode != 200 {
		return false, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return false, err
	}
	it.etag, it.modified, it.body = resp.Header.Get("ETag"), resp.Header.Get("Last-Modified"), b
	return true, nil
}

// ---- parsers -------------------------------------------------------------

// rows reads either a JSON array of objects or the older "first row is the
// header" array-of-arrays format into maps. NOAA moved several products
// from the second to the first in 2026; we accept both.
func rows(b []byte) ([]map[string]any, error) {
	var objs []map[string]any
	if err := json.Unmarshal(b, &objs); err == nil {
		return objs, nil
	}
	var arr [][]any
	if err := json.Unmarshal(b, &arr); err != nil {
		return nil, err
	}
	if len(arr) < 2 {
		return nil, nil
	}
	var out []map[string]any
	for _, row := range arr[1:] {
		m := map[string]any{}
		for i, k := range arr[0] {
			if ks, ok := k.(string); ok && i < len(row) {
				m[ks] = row[i]
			}
		}
		out = append(out, m)
	}
	return out, nil
}

// num reads a number that may be a JSON number or a quoted string, trying
// several key spellings.
func num(m map[string]any, keys ...string) (float64, bool) {
	for _, k := range keys {
		for mk, v := range m {
			if !strings.EqualFold(mk, k) {
				continue
			}
			switch x := v.(type) {
			case float64:
				return x, true
			case string:
				if f, err := strconv.ParseFloat(strings.TrimSpace(x), 64); err == nil {
					return f, true
				}
			}
		}
	}
	return 0, false
}

func timeTag(m map[string]any) (time.Time, bool) {
	s, _ := m["time_tag"].(string)
	for _, layout := range []string{"2006-01-02T15:04:05Z", "2006-01-02T15:04:05", "2006-01-02 15:04:05.000", "2006-01-02 15:04:05", time.RFC3339} {
		if t, err := time.Parse(layout, s); err == nil {
			return t.UTC(), true
		}
	}
	return time.Time{}, false
}

// latest returns the value of keys from the row with the newest time_tag.
func latest(b []byte, keys ...string) (float64, error) {
	v, _, err := latestAt(b, keys...)
	return v, err
}

func latestAt(b []byte, keys ...string) (float64, time.Time, error) {
	rs, err := rows(b)
	if err != nil {
		return 0, time.Time{}, err
	}
	var best time.Time
	var val float64
	found := false
	for _, r := range rs {
		t, ok := timeTag(r)
		v, okv := num(r, keys...)
		if ok && okv && (!found || !t.Before(best)) {
			best, val, found = t, v, true
		}
	}
	if !found {
		return 0, time.Time{}, fmt.Errorf("no %v values", keys)
	}
	return val, best, nil
}

func applySFI(r *Report, b []byte) error {
	v, t, err := latestAt(b, "flux")
	if err == nil {
		r.SFI, r.SFIAt = &v, t.UnixMilli()
	}
	return err
}

func applyKpNow(r *Report, b []byte) error {
	v, err := latest(b, "estimated_kp", "kp_index")
	if err == nil {
		v = math.Round(v*100) / 100
		r.Kp = &v
	}
	return err
}

func applyKp3h(r *Report, b []byte) error {
	rs, err := rows(b)
	if err != nil {
		return err
	}
	type pt struct {
		t  time.Time
		kp float64
		a  float64
		ha bool
	}
	var pts []pt
	for _, row := range rs {
		t, ok := timeTag(row)
		kp, okk := num(row, "Kp", "kp_index")
		if !ok || !okk {
			continue
		}
		a, oka := num(row, "a_running", "ap")
		pts = append(pts, pt{t, kp, a, oka})
	}
	if len(pts) == 0 {
		return fmt.Errorf("no Kp values")
	}
	sort.Slice(pts, func(i, j int) bool { return pts[i].t.Before(pts[j].t) })
	cut := time.Now().Add(-24 * time.Hour)
	r.Kp24 = nil
	maxKp := -1.0
	for _, p := range pts {
		if p.t.Before(cut.Add(-3 * time.Hour)) {
			continue
		}
		r.Kp24 = append(r.Kp24, KpPoint{T: p.t.UnixMilli(), Kp: p.kp})
		if p.kp > maxKp {
			maxKp = p.kp
		}
	}
	if maxKp >= 0 {
		r.KpMax24 = &maxKp
	}
	// Estimated A for today: the mean of today's 3-hourly ap values.
	today := time.Now().UTC().Truncate(24 * time.Hour)
	sum, n := 0.0, 0
	for _, p := range pts {
		if p.ha && !p.t.Before(today) {
			sum += p.a
			n++
		}
	}
	if n > 0 {
		a := math.Round(sum / float64(n))
		r.A = &a
	}
	return nil
}

// applyHPI reads the last data line of aurora-nowcast-hemi-power.txt:
// "observation_time forecast_time north_GW south_GW".
func applyHPI(r *Report, b []byte) error {
	var last []string
	sc := bufio.NewScanner(bytes.NewReader(b))
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if f := strings.Fields(line); len(f) >= 4 {
			last = f
		}
	}
	if last == nil {
		return fmt.Errorf("no hemispheric power data")
	}
	n, err1 := strconv.ParseFloat(last[2], 64)
	s, err2 := strconv.ParseFloat(last[3], 64)
	if err1 != nil || err2 != nil {
		return fmt.Errorf("unexpected HPI line %q", strings.Join(last, " "))
	}
	r.HPINorth, r.HPISouth = &n, &s
	return nil
}

func applyXray(r *Report, b []byte) error {
	rs, err := rows(b)
	if err != nil {
		return err
	}
	var best time.Time
	var flux float64
	found := false
	for _, row := range rs {
		if e, _ := row["energy"].(string); e != "0.1-0.8nm" {
			continue
		}
		t, ok := timeTag(row)
		v, okv := num(row, "flux")
		if ok && okv && v > 0 && (!found || !t.Before(best)) {
			best, flux, found = t, v, true
		}
	}
	if !found {
		return fmt.Errorf("no 0.1-0.8nm flux")
	}
	r.XRayRaw = &flux
	r.XRay = xrayClass(flux)
	r.XRayAt = best.UnixMilli()
	return nil
}

func xrayClass(flux float64) string {
	classes := []struct {
		c   string
		min float64
	}{{"X", 1e-4}, {"M", 1e-5}, {"C", 1e-6}, {"B", 1e-7}, {"A", 1e-8}}
	for _, k := range classes {
		if flux >= k.min {
			return fmt.Sprintf("%s%.1f", k.c, flux/k.min)
		}
	}
	return "A0.0"
}

// DemoReport is plausible quiet-day data so the panel isn't empty offline.
func DemoReport() Report {
	f := func(v float64) *float64 { return &v }
	now := time.Now().UTC().Truncate(3 * time.Hour)
	var kp []KpPoint
	for i, v := range []float64{1.33, 3, 2.33, 2, 1.67, 0.67, 1.67, 2.33, 1} {
		kp = append(kp, KpPoint{T: now.Add(time.Duration(i-8) * 3 * time.Hour).UnixMilli(), Kp: v})
	}
	var fc []KpPoint
	for i, v := range []float64{1.67, 2, 2.33, 3, 2.67, 2, 1.67, 1.33, 2, 2.67, 3.33, 4.67, 3, 2.33, 2, 1.67} {
		fc = append(fc, KpPoint{T: now.Add(time.Duration(i+1) * 3 * time.Hour).UnixMilli(), Kp: v})
	}
	at := time.Now().Add(-6 * time.Minute).UnixMilli()
	minor, major, s1 := 5.0, 1.0, 1.0
	day := func(d int) string { return time.Now().UTC().AddDate(0, 0, d).Format("2006-01-02") }
	fcst := func(d int) ScaleDay {
		return ScaleDay{Date: day(d), R: Scale{MinorPct: &minor, MajorPct: &major}, S: Scale{Prob: &s1}}
	}
	return Report{SFI: f(127), SFIAt: at, SSN: f(84), SSNAt: at, Kp: f(1.33), KpMax24: f(3), A: f(11),
		HPINorth: f(15), HPISouth: f(14), XRay: "B7.0", XRayRaw: f(7e-7), XRayAt: at,
		Wind: f(412), WindAt: at, Bt: f(5), Bz: f(-2), MagAt: at, Kp24: kp, KpFc: fc,
		Scales:  []ScaleDay{{Date: day(0), R: Scale{Text: "none"}, S: Scale{Text: "none"}, G: Scale{Text: "none"}}, fcst(0), fcst(1), fcst(2)},
		Iono:    &Ionosonde{Station: "Millstone Hill, MA, USA", Km: 150, At: at, CS: 70, MUF: f(28.5), FoF2: f(7.72), FoEs: f(2.45), HmF2: f(221)},
		Updated: time.Now().UnixMilli()}
}

// completeJPEG checks the start-of-image and end-of-image markers.
func completeJPEG(b []byte) bool {
	if len(b) < 2048 || b[0] != 0xFF || b[1] != 0xD8 {
		return false
	}
	// Allow a little trailing padding after the end marker.
	tail := b[len(b)-min(len(b), 64):]
	return bytes.Contains(tail, []byte{0xFF, 0xD9})
}

// ---- solar wind, sunspots, forecast, scales ------------------------------

func applySSN(r *Report, b []byte) error {
	var rs []struct {
		Obsdate string   `json:"Obsdate"`
		SSN     *float64 `json:"swpc_ssn"`
	}
	if err := json.Unmarshal(b, &rs); err != nil {
		return err
	}
	for i := len(rs) - 1; i >= 0; i-- {
		if rs[i].SSN == nil {
			continue
		}
		t, err := time.Parse("2006-01-02T15:04:05", rs[i].Obsdate)
		if err != nil {
			return fmt.Errorf("sunspot date %q: %v", rs[i].Obsdate, err)
		}
		v := *rs[i].SSN
		r.SSN, r.SSNAt = &v, t.UnixMilli()
		return nil
	}
	return fmt.Errorf("no sunspot numbers")
}

// summary reads NOAA's one-row "products/summary" files, e.g.
// [{"proton_speed": 317, "time_tag": "2026-12-01T04:32:00Z"}].
func summary(b []byte) (map[string]any, time.Time, error) {
	rs, err := rows(b)
	if err != nil {
		return nil, time.Time{}, err
	}
	if len(rs) == 0 {
		return nil, time.Time{}, fmt.Errorf("empty summary")
	}
	t, _ := timeTag(rs[len(rs)-1])
	return rs[len(rs)-1], t, nil
}

func applyWind(r *Report, b []byte) error {
	m, t, err := summary(b)
	if err != nil {
		return err
	}
	v, ok := num(m, "proton_speed", "WindSpeed")
	if !ok {
		return fmt.Errorf("no solar wind speed")
	}
	r.Wind, r.WindAt = &v, t.UnixMilli()
	return nil
}

func applyMag(r *Report, b []byte) error {
	m, t, err := summary(b)
	if err != nil {
		return err
	}
	bt, ok1 := num(m, "bt")
	bz, ok2 := num(m, "bz_gsm", "bz")
	if !ok1 || !ok2 {
		return fmt.Errorf("no Bt/Bz")
	}
	r.Bt, r.Bz, r.MagAt = &bt, &bz, t.UnixMilli()
	return nil
}

// applyKpForecast keeps NOAA's predicted 3-hour Kp (rows marked "predicted").
func applyKpForecast(r *Report, b []byte) error {
	rs, err := rows(b)
	if err != nil {
		return err
	}
	var fc []KpPoint
	for _, row := range rs {
		if o, _ := row["observed"].(string); o != "predicted" {
			continue
		}
		t, ok := timeTag(row)
		kp, okk := num(row, "kp", "Kp")
		if ok && okk {
			fc = append(fc, KpPoint{T: t.UnixMilli(), Kp: kp})
		}
	}
	if len(fc) == 0 {
		return fmt.Errorf("no predicted Kp")
	}
	sort.Slice(fc, func(i, j int) bool { return fc[i].T < fc[j].T })
	r.KpFc = fc
	return nil
}

// applyScales reads noaa-scales.json: "0" is now, "1".."3" are forecast days.
func applyScales(r *Report, b []byte) error {
	type rs struct {
		Scale     *string `json:"Scale"`
		Text      *string `json:"Text"`
		Prob      *string `json:"Prob"`
		MinorProb *string `json:"MinorProb"`
		MajorProb *string `json:"MajorProb"`
	}
	var raw map[string]struct {
		DateStamp string `json:"DateStamp"`
		R, S, G   rs
	}
	if err := json.Unmarshal(b, &raw); err != nil {
		return err
	}
	pct := func(s *string) *float64 {
		if s == nil {
			return nil
		}
		f, err := strconv.ParseFloat(strings.TrimSpace(*s), 64)
		if err != nil {
			return nil
		}
		return &f
	}
	conv := func(x rs) Scale {
		sc := Scale{Prob: pct(x.Prob), MinorPct: pct(x.MinorProb), MajorPct: pct(x.MajorProb)}
		if x.Scale != nil {
			sc.Level, _ = strconv.Atoi(strings.TrimSpace(*x.Scale))
		}
		if x.Text != nil {
			sc.Text = *x.Text
		}
		return sc
	}
	var days []ScaleDay
	for _, k := range []string{"0", "1", "2", "3"} {
		d, ok := raw[k]
		if !ok {
			continue
		}
		days = append(days, ScaleDay{Date: d.DateStamp, R: conv(d.R), S: conv(d.S), G: conv(d.G)})
	}
	if len(days) == 0 {
		return fmt.Errorf("no NOAA scales")
	}
	r.Scales = days
	return nil
}

// ---- ionosonde (KC2G / GIRO) ---------------------------------------------

const kc2gStations = "https://prop.kc2g.com/api/stations.json"

// ionoRow is one entry of KC2G's stations.json. Times are UTC without a
// zone; station longitudes run 0-360 degrees east.
type ionoRow struct {
	Time string   `json:"time"`
	CS   float64  `json:"cs"`
	MUFD *float64 `json:"mufd"`
	FoF2 *float64 `json:"fof2"`
	FoEs *float64 `json:"foes"`
	HmF2 *float64 `json:"hmf2"`
	St   struct {
		Name string `json:"name"`
		Lat  string `json:"latitude"`
		Lon  string `json:"longitude"`
	} `json:"station"`
}

// Which ionosonde readings to trust. A reading is only useful for your
// area if the station is reasonably close; within that, prefer fresh,
// confident readings (K4MJV's rule) and fall back to older or less
// confident ones (flagged by CS and AgeMin) before giving up.
const ionoMaxKm = 2500

var ionoTiers = []struct {
	maxAge time.Duration
	minCS  int
}{{time.Hour, 60}, {3 * time.Hour, 40}}

func (p *Poller) applyIono(r *Report, b []byte) error {
	var rows []ionoRow
	if err := json.Unmarshal(b, &rows); err != nil {
		return err
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.stations = rows
	p.pickIono(r)
	return nil
}

// pickIono chooses the nearest qualifying ionosonde. Called with p.mu held.
func (p *Poller) pickIono(r *Report) bool {
	before := r.Iono
	r.Iono = nearestIonosonde(p.stations, p.lat, p.lon, time.Now())
	r.IonoNote = ""
	if r.Iono == nil && p.stations != nil {
		r.IonoNote = "no ionosonde within 2,500 km has a trustworthy reading from the last 3 hours"
	}
	return before != r.Iono
}

func nearestIonosonde(rows []ionoRow, lat, lon float64, now time.Time) *Ionosonde {
	for _, tier := range ionoTiers {
		var best *Ionosonde
		for _, x := range rows {
			if x.CS < float64(tier.minCS) || x.MUFD == nil {
				continue
			}
			t, err := time.Parse("2006-01-02T15:04:05", x.Time)
			if err != nil || now.Sub(t) > tier.maxAge || t.After(now.Add(10*time.Minute)) {
				continue
			}
			la, err1 := strconv.ParseFloat(x.St.Lat, 64)
			lo, err2 := strconv.ParseFloat(x.St.Lon, 64)
			if err1 != nil || err2 != nil {
				continue
			}
			if lo > 180 {
				lo -= 360
			}
			km := greatCircleKm(lat, lon, la, lo)
			if km > ionoMaxKm || (best != nil && km >= best.Km) {
				continue
			}
			best = &Ionosonde{Station: x.St.Name, Km: math.Round(km), At: t.UnixMilli(), CS: x.CS,
				AgeMin: int(now.Sub(t).Minutes()), MUF: x.MUFD, FoF2: x.FoF2, FoEs: x.FoEs, HmF2: x.HmF2}
		}
		if best != nil {
			return best
		}
	}
	return nil
}

func greatCircleKm(lat1, lon1, lat2, lon2 float64) float64 {
	rad := math.Pi / 180
	dlat, dlon := (lat2-lat1)*rad, (lon2-lon1)*rad
	a := math.Sin(dlat/2)*math.Sin(dlat/2) + math.Cos(lat1*rad)*math.Cos(lat2*rad)*math.Sin(dlon/2)*math.Sin(dlon/2)
	return 6371 * 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
}

// SetHome moves the QTH (after a grid change in Settings): the nearest
// ionosonde and the aurora hemisphere follow.
func (p *Poller) SetHome(lat, lon float64) {
	p.mu.Lock()
	p.lat, p.lon, p.moved = lat, lon, true
	p.mu.Unlock()
}
