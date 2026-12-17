package solar

import (
	"encoding/json"
	"testing"
	"time"
)

func TestKp3hBothFormats(t *testing.T) {
	old := []byte(`[["time_tag","Kp","a_running","station_count"],
		["2099-01-01 00:00:00.000","2.33","9","8"],["2099-01-01 03:00:00.000","4.00","27","8"]]`)
	updated := []byte(`[{"time_tag":"2099-01-01T00:00:00","Kp":2.33,"a_running":9,"station_count":8},
		{"time_tag":"2099-01-01T03:00:00","Kp":4.0,"a_running":27,"station_count":8}]`)
	for name, b := range map[string][]byte{"old": old, "new": updated} {
		var r Report
		if err := applyKp3h(&r, b); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if len(r.Kp24) != 2 || r.Kp24[1].Kp != 4 || r.KpMax24 == nil || *r.KpMax24 != 4 {
			t.Errorf("%s: %+v", name, r)
		}
	}
}

func TestHPI(t *testing.T) {
	b := []byte(`# Product: Ovation Aurora Short Term Forecast
# Observation  Forecast  North-Hemispheric-Power-Index  South-Hemispheric-Power-Index-GigaWatts
#------------------------------------------------
2026-11-11_16:40   2026-11-11_17:20    16    13
2026-11-11_16:45   2026-11-11_17:25    15    14
`)
	var r Report
	if err := applyHPI(&r, b); err != nil || *r.HPINorth != 15 || *r.HPISouth != 14 {
		t.Fatalf("%v %+v", err, r)
	}
}

func TestKpNowAndXray(t *testing.T) {
	var r Report
	if err := applyKpNow(&r, []byte(`[{"time_tag":"2026-11-11T16:00:00","kp_index":1,"estimated_kp":1.33,"kp":"1P"},{"time_tag":"2026-11-11T16:01:00","kp_index":1,"estimated_kp":1.67,"kp":"2M"}]`)); err != nil || *r.Kp != 1.67 {
		t.Fatalf("kp: %v %+v", err, r.Kp)
	}
	if err := applyXray(&r, []byte(`[{"time_tag":"2026-11-11T16:00:00Z","flux":7e-7,"energy":"0.1-0.8nm"},{"time_tag":"2026-11-11T16:00:00Z","flux":1e-9,"energy":"0.05-0.4nm"}]`)); err != nil || r.XRay != "B7.0" {
		t.Fatalf("xray: %v %q", err, r.XRay)
	}
}

func TestCompleteJPEG(t *testing.T) {
	full := make([]byte, 4096)
	full[0], full[1] = 0xFF, 0xD8
	full[len(full)-2], full[len(full)-1] = 0xFF, 0xD9
	if !completeJPEG(full) {
		t.Fatal("complete image rejected")
	}
	if completeJPEG(full[:3000]) {
		t.Fatal("truncated image accepted")
	}
}

// Shapes below are copied from the live feeds (checked 2026-12-01).

func TestSolarWindAndMag(t *testing.T) {
	var r Report
	if err := applyWind(&r, []byte(`[{"proton_speed": 317, "time_tag": "2026-12-01T04:32:00Z"}]`)); err != nil {
		t.Fatal(err)
	}
	if err := applyMag(&r, []byte(`[{"bt": 4, "bz_gsm": -2, "time_tag": "2026-12-01T05:06:00Z"}]`)); err != nil {
		t.Fatal(err)
	}
	if *r.Wind != 317 || *r.Bt != 4 || *r.Bz != -2 || r.MagAt != time.Date(2026, 12, 1, 5, 6, 0, 0, time.UTC).UnixMilli() {
		t.Fatalf("got wind %v bt %v bz %v at %v", *r.Wind, *r.Bt, *r.Bz, r.MagAt)
	}
}

func TestSunspotNumber(t *testing.T) {
	var r Report
	err := applySSN(&r, []byte(`[{"Obsdate":"1996-03-12T00:00:00","swpc_ssn":0},{"Obsdate":"2026-12-01T00:00:00","swpc_ssn":56}]`))
	if err != nil || *r.SSN != 56 || r.SSNAt != time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC).UnixMilli() {
		t.Fatalf("ssn: %v %+v", err, r)
	}
}

func TestKpForecastKeepsPredictedOnly(t *testing.T) {
	var r Report
	err := applyKpForecast(&r, []byte(`[
	 {"time_tag":"2026-11-24T00:00:00","kp":1.00,"observed":"observed","noaa_scale":null},
	 {"time_tag":"2026-12-01T18:00:00","kp":1.33,"observed":"estimated","noaa_scale":null},
	 {"time_tag":"2026-12-04T00:00:00","kp":4.67,"observed":"predicted","noaa_scale":"G1"},
	 {"time_tag":"2026-12-03T21:00:00","kp":3.33,"observed":"predicted","noaa_scale":null}]`))
	if err != nil || len(r.KpFc) != 2 || r.KpFc[0].Kp != 3.33 || r.KpFc[1].Kp != 4.67 {
		t.Fatalf("forecast: %v %+v", err, r.KpFc)
	}
}

func TestScales(t *testing.T) {
	var r Report
	err := applyScales(&r, []byte(`{
	 "-1": {"DateStamp": "2026-11-30", "TimeStamp": "06:51:00", "R": {"Scale": "0", "Text": "none", "MinorProb": null, "MajorProb": null}, "S": {"Scale": "0", "Text": "none", "Prob": null}, "G": {"Scale": "0", "Text": "none"}},
	 "0": {"DateStamp": "2026-12-01", "TimeStamp": "06:51:00", "R": {"Scale": "1", "Text": "minor", "MinorProb": null, "MajorProb": null}, "S": {"Scale": "0", "Text": "none", "Prob": null}, "G": {"Scale": "0", "Text": "none"}},
	 "1": {"DateStamp": "2026-12-01", "TimeStamp": "06:51:00", "R": {"Scale": null, "Text": null, "MinorProb": "5", "MajorProb": "1"}, "S": {"Scale": null, "Text": null, "Prob": "1"}, "G": {"Scale": "0", "Text": "none"}}}`))
	if err != nil || len(r.Scales) != 2 {
		t.Fatalf("scales: %v %+v", err, r.Scales)
	}
	now, f := r.Scales[0], r.Scales[1]
	if now.R.Level != 1 || now.R.Text != "minor" || *f.R.MinorPct != 5 || *f.R.MajorPct != 1 || *f.S.Prob != 1 || f.R.Text != "" {
		t.Fatalf("scales parsed: %+v", r.Scales)
	}
}

func TestNearestIonosonde(t *testing.T) {
	now := time.Date(2026, 12, 1, 19, 40, 0, 0, time.UTC)
	var rows []ionoRow
	// Millstone Hill (lon 288.5 = 71.5W): fresh, cs 70. Austin: stale.
	// Boa Vista: fresh but far. A nearby station with cs 40 must be skipped.
	err := json.Unmarshal([]byte(`[
	 {"time":"2026-03-19T22:10:05","cs":100,"mufd":28.827,"fof2":8.6,"foes":3.6,"hmf2":241.8,"station":{"name":"Austin, TX, USA","latitude":"30.4","longitude":"262.3"}},
	 {"time":"2026-12-01T19:22:30","cs":70.0,"mufd":28.505,"fof2":7.725,"foes":2.45,"hmf2":221.457,"station":{"name":"Millstone Hill, MA, USA","latitude":"42.6","longitude":"288.5"}},
	 {"time":"2026-12-01T19:35:00","cs":40,"mufd":20,"fof2":6,"foes":null,"hmf2":230,"station":{"name":"Low confidence, VA","latitude":"36.8","longitude":"283.8"}},
	 {"time":"2026-12-01T18:47:00","cs":100,"mufd":30.15,"fof2":10.55,"foes":4.3,"hmf2":250,"station":{"name":"Boa Vista, Brazil","latitude":"2.8","longitude":"299.3"}}]`), &rows)
	if err != nil {
		t.Fatal(err)
	}
	// From FM16vq (Chesapeake, VA): K4MJV's page picks Millstone Hill, 479 mi.
	got := nearestIonosonde(rows, 36.6875, -76.2083, now)
	if got == nil || got.Station != "Millstone Hill, MA, USA" || *got.MUF != 28.505 || got.Km < 760 || got.Km > 780 {
		t.Fatalf("nearest: %+v", got)
	}
	// Nothing fresh enough: no ionosonde rather than a stale one.
	if got := nearestIonosonde(rows[:1], 36.7, -76.2, now); got != nil {
		t.Fatalf("stale station used: %+v", got)
	}
	// From Michigan (EN72) with Millstone Hill untrusted (cs 0) and only
	// far-away stations fresh: none, rather than Brazil or Europe.
	var mi []ionoRow
	json.Unmarshal([]byte(`[
	 {"time":"2026-12-01T19:30:00","cs":0,"mufd":12.9,"station":{"name":"Millstone Hill, MA, USA","latitude":"42.6","longitude":"288.5"}},
	 {"time":"2026-12-01T19:30:00","cs":100,"mufd":30,"station":{"name":"Boa Vista, Brazil","latitude":"2.8","longitude":"299.3"}}]`), &mi)
	if got := nearestIonosonde(mi, 42.9, -83.5, now); got != nil {
		t.Fatalf("far or untrusted station used: %+v", got)
	}
	// Second tier: a 2-hour-old, confidence-50 reading nearby beats nothing.
	mi[0].CS, mi[0].Time = 50, "2026-12-01T17:40:00"
	if got := nearestIonosonde(mi, 42.9, -83.5, now); got == nil || got.CS != 50 || got.AgeMin != 120 {
		t.Fatalf("second tier: %+v", got)
	}
}
