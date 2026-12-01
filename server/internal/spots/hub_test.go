package spots

import (
	"testing"
	"time"
)

func TestSpotterGrid(t *testing.T) {
	h := NewHub(100, time.Hour)
	now := time.Now().UnixMilli()
	h.Publish(Spot{Source: "pskr", DX: "W8JLN", DE: "w8ede", DEGrid: "EN81ab", Rel: "me", Time: now - 60_000, FreqKHz: 50313})
	// Spots that aren't of me, or have no grid, don't count.
	h.Publish(Spot{Source: "pskr", DX: "K1ABC", DE: "W9XYZ", DEGrid: "EN61", Rel: "near", Time: now, FreqKHz: 14074})
	h.Publish(Spot{Source: "rbn", DX: "W8JLN", DE: "K1TTT", Rel: "me", Time: now, FreqKHz: 7074})
	if g, _, ok := h.SpotterGrid("W8EDE"); !ok || g != "EN81ab" {
		t.Fatalf("W8EDE: %q %v", g, ok)
	}
	if g, _, ok := h.SpotterGrid("W8EDE/P"); !ok || g != "EN81ab" {
		t.Fatalf("portable call should match home call: %q %v", g, ok)
	}
	for _, c := range []string{"W9XYZ", "K1TTT", "N0CALL"} {
		if _, _, ok := h.SpotterGrid(c); ok {
			t.Errorf("%s should have no spotter grid", c)
		}
	}
	h.Reset()
	if _, _, ok := h.SpotterGrid("W8EDE"); ok {
		t.Fatal("Reset (new call or grid) must forget who heard me")
	}
}
