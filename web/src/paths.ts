import type { Spot } from "./types.js";
import { modeGroup } from "./bands.js";

/**
 * Live evidence of which bands are open from your QTH, shared by the
 * "Bands now" and "Space weather" panels so they never disagree.
 *
 *  - heard you: stations that spotted YOUR signal (PSK Reporter / RBN).
 *    Direct proof the path works both for them and for you.
 *  - hint: skimmers or cluster spotters within ~500 miles of you heard a
 *    distant station strongly enough that a modest station could work it.
 */

export const PATH_BANDS = ["160m", "80m", "40m", "30m", "20m", "17m", "15m", "12m", "10m", "6m"];
export const PATH_WINDOW_MS = 15 * 60_000;
export const HINT_RADIUS_KM = 800; // ≈ 500 miles
/** Paths shorter than this are ground wave or short skip, not DX. */
const DX_KM = 1000;

/** Skimmers with big antennas decode far weaker signals than you can. */
export function strongEnough(s: Spot): boolean {
  if (s.snr == null) return s.src === "cluster"; // a person spotted it, so they heard it fine
  const m = modeGroup(s.m);
  return m === "CW" || m === "RTTY" ? s.snr >= 15 : s.snr >= -10;
}

export interface BandEvidence {
  you: Map<string, Set<string>>; // continent -> calls that heard me
  hint: Set<string>;             // continents heard strongly near me
  stations: Set<string>;         // distinct far-end stations (either kind)
  dx: Set<string>;               // distinct DX stations heard strongly near me: how busy the band is
  dxBy: Map<string, Set<string>>; // continent -> those DX stations
  farKm: number;                 // longest path seen
}

export interface PathReport {
  bands: Map<string, BandEvidence>;
  /** Near-you spots of any distance in the window: zero means no skimmer data at all. */
  local: number;
}

export function pathEvidence(spots: Spot[], now: number, homeCountry?: string): PathReport {
  const bands = new Map<string, BandEvidence>();
  let local = 0;
  const get = (b: string) => {
    let e = bands.get(b);
    if (!e) bands.set(b, (e = { you: new Map(), hint: new Set(), stations: new Set(), dx: new Set(), dxBy: new Map(), farKm: 0 }));
    return e;
  };
  for (const s of spots) {
    if (now - s.t > PATH_WINDOW_MS || !s.b) continue;
    if (s.rel === "near" && (s.dek ?? Infinity) <= HINT_RADIUS_KM) local++;
    if (s.rel === "me" && s.dc) {
      if (s.km != null && s.km < DX_KM) continue;
      const e = get(s.b);
      const calls = e.you.get(s.dc) ?? new Set<string>();
      calls.add(s.de);
      e.you.set(s.dc, calls);
      e.stations.add(s.de);
      if (s.km != null) e.farKm = Math.max(e.farKm, s.km);
    } else if (s.rel === "near" && s.dxk && (s.dek ?? Infinity) <= HINT_RADIUS_KM && strongEnough(s)) {
      if (homeCountry && s.dxc === homeCountry) continue; // your own country says nothing about DX propagation
      if (s.km != null && s.km < DX_KM) continue;
      const e = get(s.b);
      e.hint.add(s.dxk);
      e.stations.add(s.dx);
      e.dx.add(s.dx);
      const by = e.dxBy.get(s.dxk) ?? new Set<string>();
      by.add(s.dx);
      e.dxBy.set(s.dxk, by);
      if (s.km != null) e.farKm = Math.max(e.farKm, s.km);
    }
  }
  return { bands, local };
}
