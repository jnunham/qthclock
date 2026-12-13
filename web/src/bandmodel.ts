import type { Solar } from "./types.js";

/** Lower edge of each band, MHz. */
export const BAND_MHZ: Record<string, number> = {
  "160m": 1.8, "80m": 3.5, "60m": 5.3, "40m": 7.0, "30m": 10.1, "20m": 14.0,
  "17m": 18.068, "15m": 21.0, "12m": 24.89, "10m": 28.0, "6m": 50.0,
};

export interface Verdict { short: string; cls: "heard" | "both" | "dx" | "edge" | "closed" | "weak"; tip: string }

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
 * Otherwise, from the ionosphere over your grid:
 *  - above the MUF: closed for skip (ground wave / line of sight only);
 *  - within 15% under the MUF: marginal, openings come and go;
 *  - at or under foF2: open near and far (NVIS and skip);
 *  - otherwise: open for DX (skips over nearby stations);
 *  - 160 m by day: absorbed by the D layer.
 */
export function verdict(band: string, heard: number, iono: ReturnType<typeof ionosphere>, day: boolean): Verdict | undefined {
  if (heard) return { short: "Heard now", cls: "heard", tip: `${heard} DX station${heard === 1 ? "" : "s"} heard strongly near you in the last 15 minutes` };
  const f = BAND_MHZ[band];
  if (!iono?.muf || f == null) return undefined;
  const { muf, fof2 } = iono;
  const why = `MUF ${muf.toFixed(1)} MHz${fof2 != null ? `, foF2 ${fof2.toFixed(1)} MHz` : ""} from ${iono.from}`;
  if (band === "160m" && day) return { short: "Weak by day", cls: "weak", tip: `Daytime absorption: 160 m mostly works after dark. (${why})` };
  if (f > muf) return { short: "Closed", cls: "closed", tip: `Above the MUF: ground wave and line of sight only. (${why})` };
  if (f > 0.85 * muf) return { short: "Marginal", cls: "edge", tip: `Close to the MUF: openings come and go; FT8 and CW do best. (${why})` };
  if (fof2 != null && f <= fof2) return { short: "Near & far", cls: "both", tip: `Below foF2: open for nearby stations (NVIS) and for skip. (${why})` };
  return { short: "Open for DX", cls: "dx", tip: `Good for skip: signals jump over nearby stations. (${why})` };
}
