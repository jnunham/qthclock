package solar

import (
	"encoding/json"
	"math"
	"testing"
)

// ring is a closed contour: a circle of radius r degrees around (lat, lon).
func ring(level, lat, lon, r float64) map[string]any {
	var pts [][2]float64
	for i := 0; i <= 72; i++ {
		a := float64(i) * 5 * math.Pi / 180
		pts = append(pts, [2]float64{lon + r*math.Cos(a)/math.Cos(lat*math.Pi/180), lat + r*math.Sin(a)})
	}
	return map[string]any{
		"type":       "Feature",
		"properties": map[string]any{"level-value": level, "title": "x"},
		"geometry":   map[string]any{"type": "LineString", "coordinates": pts},
	}
}

func geo(fs ...map[string]any) []byte {
	b, _ := json.Marshal(map[string]any{"type": "FeatureCollection", "features": fs})
	return b
}

func TestValueAtInterpolatesBetweenContours(t *testing.T) {
	// A peak at 40N 85W: 5.3 MHz 30 deg out, 7.0 at 20, 10.1 at 10.
	cs, err := parseContours(geo(ring(5.3, 40, -85, 30), ring(7.0, 40, -85, 20), ring(10.1, 40, -85, 10)))
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		lat, lon, want, tol float64
	}{
		{40, -85, 10.1, 0.01},                               // inside the innermost ring: at least its level
		{55, -85, 8.55, 0.3},                                // halfway between 7.0 (20) and 10.1 (10)
		{40 - 25, -85, 6.15, 0.3},                           // halfway between 5.3 and 7.0
		{40, -85 + 10/math.Cos(40*math.Pi/180), 10.1, 0.05}, // on the 10.1 line
	} {
		got, ok := valueAt(cs, tc.lat, tc.lon)
		if !ok || math.Abs(got-tc.want) > tc.tol {
			t.Errorf("valueAt(%v, %v) = %.2f, want %.2f±%.2f", tc.lat, tc.lon, got, tc.want, tc.tol)
		}
	}
}

func TestValueAtAcrossTheDateLine(t *testing.T) {
	// Rings centred on the date line: the point at 179.5W is just inside.
	cs, _ := parseContours(geo(ring(7.0, -17, 180, 20), ring(14, -17, 180, 5)))
	got, ok := valueAt(cs, -17, -179.5)
	if !ok || got < 13.5 {
		t.Errorf("date-line value = %.2f, want about 14", got)
	}
}

func TestParseContoursRejectsEmpty(t *testing.T) {
	if _, err := parseContours(geo()); err == nil {
		t.Error("an empty map should be an error")
	}
	if _, err := parseContours([]byte("<html>")); err == nil {
		t.Error("HTML should be an error")
	}
}

func TestReadMapAtHome(t *testing.T) {
	p := NewPoller(42.35, -84.13)
	var r Report
	if err := p.applyMap(false)(&r, geo(ring(7.0, 42.35, -84.13, 20), ring(10.1, 42.35, -84.13, 2))); err != nil {
		t.Fatal(err)
	}
	if r.IonoMap == nil || r.IonoMap.MUF == nil || *r.IonoMap.MUF < 9.9 || r.IonoMap.FoF2 != nil {
		t.Fatalf("IonoMap = %+v", r.IonoMap)
	}
	if err := p.applyMap(true)(&r, geo(ring(3.0, 42.35, -84.13, 20), ring(4.0, 42.35, -84.13, 1))); err != nil {
		t.Fatal(err)
	}
	if r.IonoMap.FoF2 == nil || *r.IonoMap.FoF2 < 3.9 {
		t.Fatalf("foF2 = %v", r.IonoMap.FoF2)
	}
}

func TestValueAtInAHollow(t *testing.T) {
	// Night-time low: 7.0 MHz 20 deg out, 5.3 at 10; the middle reads 5.3,
	// and between the rings reads in between.
	cs, _ := parseContours(geo(ring(7.0, 42, -84, 20), ring(5.3, 42, -84, 10)))
	if got, _ := valueAt(cs, 42, -84); math.Abs(got-5.3) > 0.01 {
		t.Errorf("middle of the hollow = %.2f, want 5.3", got)
	}
	if got, _ := valueAt(cs, 42+15, -84); math.Abs(got-6.15) > 0.3 {
		t.Errorf("between the rings = %.2f, want about 6.15", got)
	}
}
