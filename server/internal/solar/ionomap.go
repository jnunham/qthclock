package solar

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"time"
)

// KC2G's assimilated ionosphere map (prop.kc2g.com): every ionosonde's
// latest reading (GIRO) blended into the IRI model, published as contour
// lines of MUF(3000) and foF2. Reading the map at the QTH gives a value
// for your own grid even when the nearest sounder is thousands of km away.
// The contour levels are the band edges (5.3, 7.0, 10.1, 14 MHz, ...), so
// the value is exact where it matters: which side of each band it falls.
const (
	kc2gMUFMap  = "https://prop.kc2g.com/renders/current/mufd-normal-now.geojson"
	kc2gFoF2Map = "https://prop.kc2g.com/renders/current/fof2-normal-now.geojson"
)

// IonoMap is the map read at the QTH.
type IonoMap struct {
	MUF  *float64 `json:"muf,omitempty"`  // MUF(3000)F2 at the QTH, MHz
	FoF2 *float64 `json:"fof2,omitempty"` // foF2 at the QTH, MHz
	At   int64    `json:"at"`             // when the maps were last read, unix ms
}

type contour struct {
	level float64
	pts   [][2]float64 // lon, lat
}

func parseContours(b []byte) ([]contour, error) {
	var fc struct {
		Features []struct {
			Properties struct {
				Level *float64 `json:"level-value"`
			} `json:"properties"`
			Geometry struct {
				Type        string          `json:"type"`
				Coordinates json.RawMessage `json:"coordinates"`
			} `json:"geometry"`
		} `json:"features"`
	}
	if err := json.Unmarshal(b, &fc); err != nil {
		return nil, err
	}
	var out []contour
	for _, f := range fc.Features {
		if f.Properties.Level == nil {
			continue
		}
		var lines [][][2]float64
		switch f.Geometry.Type {
		case "LineString":
			var l [][2]float64
			if json.Unmarshal(f.Geometry.Coordinates, &l) == nil {
				lines = append(lines, l)
			}
		case "MultiLineString", "Polygon":
			_ = json.Unmarshal(f.Geometry.Coordinates, &lines)
		}
		for _, l := range lines {
			if len(l) > 1 {
				out = append(out, contour{*f.Properties.Level, l})
			}
		}
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("no contour lines in the KC2G map")
	}
	return out, nil
}

// valueAt reads a contour map at a point: the nearest contour gives one
// level; the nearest contour of a neighbouring level gives the other; the
// value is interpolated by distance between them. If both contours are
// closed rings and the point is inside both (or outside both), it isn't
// between them but beyond the nearer one (a peak or a hollow): its level.
func valueAt(cs []contour, lat, lon float64) (float64, bool) {
	if len(cs) == 0 {
		return 0, false
	}
	type near struct {
		d float64
		c *contour
	}
	nearest := map[float64]near{} // level -> closest line of that level
	k := math.Cos(lat * math.Pi / 180)
	for i := range cs {
		c := &cs[i]
		d := math.Inf(1)
		for j := 1; j < len(c.pts); j++ {
			d = math.Min(d, segDist(lon, lat, c.pts[j-1], c.pts[j], k))
		}
		if old, ok := nearest[c.level]; !ok || d < old.d {
			nearest[c.level] = near{d, c}
		}
	}
	levels := make([]float64, 0, len(nearest))
	for l := range nearest {
		levels = append(levels, l)
	}
	sort.Float64s(levels)
	ai := 0
	for i, l := range levels {
		if nearest[l].d < nearest[levels[ai]].d {
			ai = i
		}
	}
	a, na := levels[ai], nearest[levels[ai]]
	if na.d < 1e-9 {
		return a, true
	}
	// The neighbouring level whose line is closer is the other side.
	bi := -1
	for _, j := range []int{ai - 1, ai + 1} {
		if j >= 0 && j < len(levels) && (bi < 0 || nearest[levels[j]].d < nearest[levels[bi]].d) {
			bi = j
		}
	}
	if bi < 0 {
		return a, true
	}
	b, nb := levels[bi], nearest[levels[bi]]
	if closed(na.c) && closed(nb.c) && inside(na.c, lat, lon, k) == inside(nb.c, lat, lon, k) {
		return a, true
	}
	return a + (b-a)*na.d/(na.d+nb.d), true
}

func closed(c *contour) bool {
	f, l := c.pts[0], c.pts[len(c.pts)-1]
	return math.Abs(f[0]-l[0]) < 1e-6 && math.Abs(f[1]-l[1]) < 1e-6
}

// inside reports whether the point is inside a closed ring (ray casting,
// longitudes wrapped around the point).
func inside(c *contour, lat, lon, k float64) bool {
	in := false
	wrap := func(x float64) float64 { return math.Remainder(x-lon, 360) * k }
	for i, j := 0, len(c.pts)-1; i < len(c.pts); j, i = i, i+1 {
		xi, yi := wrap(c.pts[i][0]), c.pts[i][1]-lat
		xj, yj := wrap(c.pts[j][0]), c.pts[j][1]-lat
		if (yi > 0) != (yj > 0) && 0 < xi+(0-yi)*(xj-xi)/(yj-yi) {
			in = !in
		}
	}
	return in
}

// segDist is the distance from (x, y) to segment p-q, with longitudes
// wrapped to the point and scaled by k = cos(latitude).
func segDist(x, y float64, p, q [2]float64, k float64) float64 {
	wrap := func(lon float64) float64 { return math.Remainder(lon-x, 360) * k }
	px, py := wrap(p[0]), p[1]-y
	qx, qy := wrap(q[0]), q[1]-y
	if math.Abs(qx-px) > 180*k { // segment crosses the date line far from us
		return math.Min(math.Hypot(px, py), math.Hypot(qx, qy))
	}
	dx, dy := qx-px, qy-py
	t := 0.0
	if l := dx*dx + dy*dy; l > 0 {
		t = math.Max(0, math.Min(1, -(px*dx+py*dy)/l))
	}
	return math.Hypot(px+t*dx, py+t*dy)
}

func round1(v float64) *float64 {
	v = math.Round(v*10) / 10
	return &v
}

// readMap updates r.IonoMap from the stored contours. Called with p.mu held.
func (p *Poller) readMap(r *Report) {
	m := IonoMap{At: p.mapAt.UnixMilli()}
	if v, ok := valueAt(p.mufMap, p.lat, p.lon); ok {
		m.MUF = round1(v)
	}
	if v, ok := valueAt(p.fof2Map, p.lat, p.lon); ok {
		m.FoF2 = round1(v)
	}
	if m.MUF == nil && m.FoF2 == nil {
		r.IonoMap = nil
		return
	}
	r.IonoMap = &m
}

func (p *Poller) applyMap(fof2 bool) func(*Report, []byte) error {
	return func(r *Report, b []byte) error {
		cs, err := parseContours(b)
		if err != nil {
			return err
		}
		p.mu.Lock()
		defer p.mu.Unlock()
		if fof2 {
			p.fof2Map = cs
		} else {
			p.mufMap = cs
		}
		p.mapAt = time.Now()
		p.readMap(r)
		return nil
	}
}
