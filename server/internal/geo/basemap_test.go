package geo

import "testing"

func TestParseGeoJSON(t *testing.T) {
	b := []byte(`{"type":"FeatureCollection","features":[
	 {"type":"Feature","properties":{},"geometry":{"type":"Polygon","coordinates":[[[-90.0,41.5],[-82.4,41.7],[-82.4,46.0],[-90.0,46.0],[-90.0,41.5]],[[-87,43],[-86,43],[-86,44],[-87,43]]]}},
	 {"type":"Feature","properties":{},"geometry":{"type":"MultiPolygon","coordinates":[[[[1,1],[2,1],[2,2],[1,1]]],[[[5,5],[6,5],[6,6],[5,5]]]]}},
	 {"type":"Feature","properties":{},"geometry":{"type":"MultiLineString","coordinates":[[[-84.8,41.7],[-84.8,41.7],[-84.4,41.7]],[[0,0],[1,1]]]}},
	 {"type":"Feature","properties":{},"geometry":null}]}`)
	polys, lines, err := ParseGeoJSON(b)
	if err != nil {
		t.Fatal(err)
	}
	if len(polys) != 3 || len(polys[0]) != 2 || polys[0][0][0] != -9000 || polys[0][0][1] != 4150 {
		t.Fatalf("polys: %v", polys)
	}
	if len(lines) != 2 || len(lines[0]) != 4 { // duplicate point dropped
		t.Fatalf("lines: %v", lines)
	}
}

func TestParseCountries(t *testing.T) {
	in := `{"type":"FeatureCollection","features":[
	 {"properties":{"NAME":"A","MAPCOLOR7":3},"geometry":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,0]]]}},
	 {"properties":{"name":"B","mapcolor7":5},"geometry":{"type":"MultiPolygon","coordinates":[[[[2,2],[3,2],[3,3],[2,2]]],[[[4,4],[5,4],[5,5],[4,4]]]]}},
	 {"properties":{"NAME":"no shape"},"geometry":null},
	 {"properties":{"NAME":"C"},"geometry":{"type":"Polygon","coordinates":[[[6,6],[7,6],[7,7],[6,6]]]}}]}`
	cs, err := ParseCountries([]byte(in))
	if err != nil {
		t.Fatal(err)
	}
	if len(cs) != 3 {
		t.Fatalf("got %d countries, want 3", len(cs))
	}
	if cs[0].C != 3 || cs[1].C != 5 || cs[2].C != 0 {
		t.Errorf("colour indexes %d %d %d, want 3 5 0", cs[0].C, cs[1].C, cs[2].C)
	}
	if len(cs[1].Polys) != 2 {
		t.Errorf("multipolygon gave %d polygons, want 2", len(cs[1].Polys))
	}
	if _, err := ParseCountries([]byte(`{"features":[]}`)); err == nil {
		t.Error("an empty file should be an error")
	}
}
