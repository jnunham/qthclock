package geo

import (
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
)

// Country shapes for the Classic map style, from Natural Earth 1:50m
// admin-0 countries (public domain). Each country carries Natural Earth's
// MAPCOLOR7 attribute: a colour index 1–7 chosen so that neighbouring
// countries never share one. The screens pick the actual colours.
//
// Kept apart from the basemap so an offline install without this file still
// gets the normal map; the Classic style then falls back to plain land.
const countriesVersion = 1

const countriesFile = "ne_50m_admin_0_countries.geojson"

// Countries is what the screens receive.
type Countries struct {
	V         int       `json:"v"`
	Countries []Country `json:"countries"`
}

// Country is one country's polygons (rings packed like the basemap's) and
// its colour index.
type Country struct {
	C     int       `json:"c"`
	Polys [][][]int `json:"p"`
}

// EnsureCountries builds path if it's missing or from an older version.
func EnsureCountries(path string) error {
	if b, err := os.ReadFile(path); err == nil {
		var v struct{ V int }
		if json.Unmarshal(b, &v) == nil && v.V == countriesVersion {
			return nil
		}
	}
	log.Printf("map: downloading Natural Earth country shapes for the Classic map (about 4 MB, one time)...")
	raw, err := fetchLayer(countriesFile)
	if err != nil {
		return fmt.Errorf("%s: %w", countriesFile, err)
	}
	cs, err := ParseCountries(raw)
	if err != nil {
		return fmt.Errorf("%s: %w", countriesFile, err)
	}
	out, err := json.Marshal(Countries{V: countriesVersion, Countries: cs})
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, out, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// ParseCountries reads a Natural Earth admin-0 FeatureCollection.
func ParseCountries(b []byte) ([]Country, error) {
	var fc struct {
		Features []struct {
			Properties map[string]any  `json:"properties"`
			Geometry   json.RawMessage `json:"geometry"`
		} `json:"features"`
	}
	if err := json.Unmarshal(b, &fc); err != nil {
		return nil, err
	}
	var out []Country
	for _, f := range fc.Features {
		polys, _, err := ParseGeoJSON([]byte(`{"features":[{"geometry":` + string(orNull(f.Geometry)) + `}]}`))
		if err != nil || len(polys) == 0 {
			continue
		}
		out = append(out, Country{C: colorIndex(f.Properties), Polys: polys})
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("no country shapes found")
	}
	return out, nil
}

func orNull(r json.RawMessage) json.RawMessage {
	if len(r) == 0 {
		return json.RawMessage("null")
	}
	return r
}

// colorIndex reads MAPCOLOR7 (the key's case differs between Natural Earth
// releases); 0 if it's missing.
func colorIndex(p map[string]any) int {
	for _, k := range []string{"MAPCOLOR7", "mapcolor7"} {
		if v, ok := p[k].(float64); ok && v >= 1 && v <= 7 {
			return int(v)
		}
	}
	return 0
}
