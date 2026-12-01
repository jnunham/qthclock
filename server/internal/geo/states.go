package geo

import "strings"

// State and province centres, for placing a QSO whose log entry has a
// state (ADIF STATE, usually filled by Wavelog from QRZ / HamQTH) but no
// grid. Far better than the country's single cty.dat point, which for the
// USA is in southern Missouri. US states use their geographic centre;
// Canadian provinces use a point in the populated south, where nearly all
// stations are.

type place struct {
	name     string
	lat, lon float64
}

var usStates = map[string]place{
	"AL": {"Alabama", 32.8, -86.8}, "AK": {"Alaska", 61.4, -150.0}, "AZ": {"Arizona", 34.3, -111.7},
	"AR": {"Arkansas", 34.9, -92.4}, "CA": {"California", 37.2, -119.5}, "CO": {"Colorado", 39.0, -105.5},
	"CT": {"Connecticut", 41.6, -72.7}, "DE": {"Delaware", 39.0, -75.5}, "DC": {"District of Columbia", 38.9, -77.0},
	"FL": {"Florida", 28.6, -82.4}, "GA": {"Georgia", 32.7, -83.4}, "HI": {"Hawaii", 20.8, -156.3},
	"ID": {"Idaho", 44.4, -114.6}, "IL": {"Illinois", 40.0, -89.2}, "IN": {"Indiana", 39.9, -86.3},
	"IA": {"Iowa", 42.1, -93.5}, "KS": {"Kansas", 38.5, -98.4}, "KY": {"Kentucky", 37.5, -85.3},
	"LA": {"Louisiana", 31.1, -92.0}, "ME": {"Maine", 45.4, -69.2}, "MD": {"Maryland", 39.0, -76.8},
	"MA": {"Massachusetts", 42.3, -71.8}, "MI": {"Michigan", 43.8, -84.7}, "MN": {"Minnesota", 46.3, -94.3},
	"MS": {"Mississippi", 32.7, -89.7}, "MO": {"Missouri", 38.4, -92.5}, "MT": {"Montana", 47.0, -109.6},
	"NE": {"Nebraska", 41.5, -99.8}, "NV": {"Nevada", 39.3, -116.6}, "NH": {"New Hampshire", 43.7, -71.6},
	"NJ": {"New Jersey", 40.2, -74.7}, "NM": {"New Mexico", 34.4, -106.1}, "NY": {"New York", 42.9, -75.5},
	"NC": {"North Carolina", 35.6, -79.4}, "ND": {"North Dakota", 47.5, -100.5}, "OH": {"Ohio", 40.3, -82.8},
	"OK": {"Oklahoma", 35.6, -97.5}, "OR": {"Oregon", 43.9, -120.6}, "PA": {"Pennsylvania", 40.9, -77.8},
	"RI": {"Rhode Island", 41.7, -71.5}, "SC": {"South Carolina", 33.9, -80.9}, "SD": {"South Dakota", 44.4, -100.2},
	"TN": {"Tennessee", 35.9, -86.4}, "TX": {"Texas", 31.5, -99.3}, "UT": {"Utah", 39.3, -111.7},
	"VT": {"Vermont", 44.1, -72.7}, "VA": {"Virginia", 37.5, -78.9}, "WA": {"Washington", 47.4, -120.5},
	"WV": {"West Virginia", 38.6, -80.6}, "WI": {"Wisconsin", 44.6, -89.9}, "WY": {"Wyoming", 43.0, -107.6},
}

var caProvinces = map[string]place{
	"AB": {"Alberta", 52.5, -114.0}, "BC": {"British Columbia", 49.5, -122.5}, "MB": {"Manitoba", 50.0, -97.5},
	"NB": {"New Brunswick", 46.0, -66.0}, "NL": {"Newfoundland and Labrador", 48.5, -55.0},
	"NS": {"Nova Scotia", 45.0, -63.5}, "NT": {"Northwest Territories", 62.5, -114.5}, "NU": {"Nunavut", 64.0, -80.0},
	"ON": {"Ontario", 44.5, -79.5}, "PE": {"Prince Edward Island", 46.3, -63.2}, "QC": {"Quebec", 46.8, -71.5},
	"SK": {"Saskatchewan", 51.5, -106.0}, "YT": {"Yukon", 61.0, -135.0},
}

// StateCenter returns the centre of an ADIF state / province code for a
// station in the given DXCC entity (cty.dat name). Only the USA (incl.
// Alaska and Hawaii) and Canada are covered: other countries reuse the
// same two-letter codes for different regions.
func StateCenter(entity, code string) (name string, lat, lon float64, ok bool) {
	code = strings.ToUpper(strings.TrimSpace(code))
	var p place
	switch entity {
	case "United States", "Alaska", "Hawaii":
		p, ok = usStates[code]
	case "Canada":
		p, ok = caProvinces[code]
	}
	return p.name, p.lat, p.lon, ok
}
