package geo

import "testing"

func TestStateCenter(t *testing.T) {
	name, lat, lon, ok := StateCenter("United States", "oh")
	if !ok || name != "Ohio" || lat < 38 || lat > 42 || lon < -85 || lon > -80 {
		t.Fatalf("OH: %v %v %v %v", name, lat, lon, ok)
	}
	if _, _, _, ok := StateCenter("Canada", "ON"); !ok {
		t.Fatal("Ontario missing")
	}
	// Other countries reuse two-letter codes for different regions.
	if _, _, _, ok := StateCenter("Brazil", "MA"); ok {
		t.Fatal("US state table used for Brazil")
	}
	// Every US state code and Canadian province is a sane point.
	for code, p := range usStates {
		if p.lat < 18 || p.lat > 72 || p.lon > -66 || p.lon < -170 {
			t.Errorf("%s %s looks wrong: %v,%v", code, p.name, p.lat, p.lon)
		}
	}
	for code, p := range caProvinces {
		if p.lat < 42 || p.lat > 70 || p.lon > -52 || p.lon < -141 {
			t.Errorf("%s %s looks wrong: %v,%v", code, p.name, p.lat, p.lon)
		}
	}
	if len(usStates) != 51 || len(caProvinces) != 13 {
		t.Fatalf("got %d US, %d CA", len(usStates), len(caProvinces))
	}
}
