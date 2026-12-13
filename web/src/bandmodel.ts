import { sunPosition } from "./geo.js";
import type { Solar } from "./types.js";

/** The Sun's height above the horizon at a place, degrees (negative = below). */
export function sunElevation(now: number, lat: number, lon: number): number {
  const sun = sunPosition(new Date(now));
  const r = Math.PI / 180;
  const cos = Math.sin(lat * r) * Math.sin(sun.lat * r) + Math.cos(lat * r) * Math.cos(sun.lat * r) * Math.cos((lon - sun.lon) * r);
  return Math.asin(Math.max(-1, Math.min(1, cos))) / r;
}

/**
 * Time of day for propagation, from the Sun's height at the QTH:
 *  - "day": Sun more than 6 degrees up. The D layer absorbs the low bands
 *    (strongest around noon), so 160 m is out and 80/60/40 m are short
 *    range only.
 *  - "grayline": Sun between 6 degrees below and 6 degrees above the
 *    horizon. The D layer is fading or not yet formed while the F layer is
 *    still up: the classic low-band DX window.
 *  - "night": the low bands work long distance.
 */
export type Daylight = "day" | "grayline" | "night";
export function daylight(elev: number): Daylight {
  return elev > 6 ? "day" : elev >= -6 ? "grayline" : "night";
}

/** Lower edge of each band, MHz. */
export const BAND_MHZ: Record<string, number> = {
  "160m": 1.8, "80m": 3.5, "60m": 5.3, "40m": 7.0, "30m": 10.1, "20m": 14.0,
  "17m": 18.068, "15m": 21.0, "12m": 24.89, "10m": 28.0, "6m": 50.0,
};

export interface Verdict { short: string; cls: "heard" | "both" | "dx" | "edge" | "closed" | "weak" | "local"; tip: string }

/** Bands the daytime D layer shuts down for DX. */
const LOW = new Set(["160m", "80m", "60m", "40m"]);

/** MUF and foF2 for the QTH: KC2G's map for your grid, else the nearest ionosonde. */
export function ionosphere(s?: Solar): { muf?: number; fof2?: number; from: string } | undefined {
  if (s?.ionoMap && (s.ionoMap.muf != null || s.ionoMap.fof2 != null))
    return { muf: s.ionoMap.muf, fof2: s.ionoMap.fof2, from: "KC2G's ionosphere map for your grid" };
  if (s?.iono && (s.iono.muf != null || s.iono.fof2 != null))
    return { muf: s.iono.muf, fof2: s.iono.fof2, from: `the ${s.iono.station.split(",")[0]} ionosonde` };
  return undefined;
}

/**
 * What a band is doing now. Live evidence wins: if DX is being heard
 * strongly near you on the band, it's open, whatever the model says.
 * Otherwise, from the ionosphere over your grid and the time of day:
 *  - above the MUF: closed for skip (ground wave / line of sight only);
 *  - within 15% under the MUF: marginal, openings come and go;
 *  - by day, the low bands are limited by D-layer absorption:
 *    160 m absorbed; 80 m near only (NVIS, a few hundred km);
 *    60 and 40 m regional (up to roughly 1,500 km), not DX;
 *  - around sunrise and sunset (gray line), the low bands open for DX;
 *  - at or under foF2: open near and far (NVIS and skip);
 *  - otherwise: open for DX (skips over nearby stations).
 */
export function verdict(band: string, heard: number, iono: ReturnType<typeof ionosphere>, when: Daylight): Verdict | undefined {
  if (heard) return { short: "Heard now", cls: "heard", tip: `${heard} DX station${heard === 1 ? "" : "s"} heard strongly near you in the last 15 minutes` };
  const f = BAND_MHZ[band];
  if (!iono?.muf || f == null) return undefined;
  const { muf, fof2 } = iono;
  const why = `MUF ${muf.toFixed(1)} MHz${fof2 != null ? `, foF2 ${fof2.toFixed(1)} MHz` : ""} from ${iono.from}`;
  const near = fof2 != null && f <= fof2;
  if (f > muf) return { short: "Closed", cls: "closed", tip: `Above the MUF: ground wave and line of sight only. (${why})` };
  if (f > 0.85 * muf) return { short: "Marginal", cls: "edge", tip: `Close to the MUF: openings come and go; FT8 and CW do best. (${why})` };
  if (when === "day" && LOW.has(band)) {
    if (band === "160m") return { short: "Absorbed", cls: "weak", tip: `Daytime D-layer absorption: 160 m works after dark (DX best around sunset and sunrise). (${why})` };
    if (band === "80m") return near
      ? { short: "Near only", cls: "local", tip: `By day the D layer absorbs longer paths: 80 m is good for NVIS out to a few hundred km; DX opens after dark. (${why})` }
      : { short: "Absorbed", cls: "weak", tip: `Daytime absorption, and above foF2 so no NVIS either: 80 m comes alive after dark. (${why})` };
    return { short: "Regional", cls: "local", tip: `By day the D layer limits ${band.replace("m", " m")} to regional contacts (up to roughly 1,500 km${near ? ", including NVIS nearby" : ""}); DX opens near sunset and after dark. (${why})` };
  }
  if (when === "grayline" && LOW.has(band))
    return { short: "Gray line DX", cls: "dx", tip: `Around sunrise and sunset the D layer is weak while the F layer is up: the best time for low-band DX, especially along the gray line. (${why})` };
  if (near) return { short: "Near & far", cls: "both", tip: `Below foF2: open for nearby stations (NVIS) and for skip. (${why})` };
  return { short: "Open for DX", cls: "dx", tip: `Good for skip: signals jump over nearby stations. (${why})` };
}
