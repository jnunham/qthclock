import type { Solar, Spot } from "./types.js";
import { km, sunTimes } from "./astro.js";
import { PATH_BANDS, pathEvidence } from "./paths.js";

/**
 * Turns the space-weather numbers into what they mean on the air.
 * Rules of thumb used by most ham propagation summaries; deliberately simple
 * so the screen can say "what's wrong" in plain words.
 */

export type Level = "good" | "fair" | "poor";

export interface Row {
  key: string;
  title: string;
  status: string; // short word or two, coloured by level
  level: Level;
  detail: string; // one sentence: what it means on the air
  /** Optional strip of band chips, one per band. */
  chips?: Chip[];
  /** One line explaining the chips, for screens nobody hovers over. */
  legend?: string;
}

export interface Chip {
  band: string;
  dx: number;      // distinct DX stations heard strongly near you (last 15 min)
  you: boolean;    // stations far away heard you on this band
  level: 0 | 1 | 2 | 3; // 0 nothing, 1 some DX, 2 busy, 3 the busiest band
}

export interface Assessment {
  level: Level;
  headline: string;
  rows: Row[];
}

// Band edges (MHz) for "highest band open".
const BANDS: [string, number][] = [["10 m", 28], ["12 m", 24.9], ["15 m", 21], ["17 m", 18.068], ["20 m", 14], ["30 m", 10.1], ["40 m", 7]];

export function isDaytime(now: number, lat: number, lon: number): boolean {
  const t = sunTimes(new Date(now), lat, lon);
  if (t.kind !== "normal") return t.kind === "day";
  // rise/set are for the UTC day; handle a sunset that falls after UTC midnight.
  const rise = t.rise.getTime(), set = t.set.getTime();
  return set > rise ? now >= rise && now <= set : now >= rise || now <= set;
}

/** Highest band likely to support ~3000 km hops, from an ionosonde MUF or a solar-flux estimate. */
function highestBand(s: Solar, day: boolean): { band: string; mhz: number; source: string } {
  if (s.ionoMap?.muf != null) {
    const muf = s.ionoMap.muf;
    const b = BANDS.find(([, f]) => f <= muf) ?? BANDS[BANDS.length - 1];
    return { band: b[0], mhz: b[1], source: `MUF ${muf.toFixed(1)} MHz for your grid (KC2G map)` };
  }
  if (s.iono?.muf != null) {
    const muf = s.iono.muf;
    const b = BANDS.find(([, f]) => f <= muf) ?? BANDS[BANDS.length - 1];
    return { band: b[0], mhz: b[1], source: `MUF ${muf.toFixed(1)} MHz at ${s.iono.station.split(",")[0]}` };
  }
  const sfi = s.sfi ?? 100;
  const day_ = sfi >= 150 ? "10 m" : sfi >= 120 ? "12 m" : sfi >= 100 ? "15 m" : sfi >= 80 ? "17 m" : "20 m";
  const night = sfi >= 150 ? "17 m" : sfi >= 100 ? "20 m" : "30 m";
  const band = day ? day_ : night;
  const mhz = BANDS.find(([b]) => b === band)![1];
  return { band, mhz, source: `estimate from solar flux ${Math.round(sfi)}, ${day ? "daytime" : "night"} here` };
}

function xrayLevel(xray?: string): { r: number; text: string } {
  if (!xray) return { r: 0, text: "" };
  const cls = xray[0], mag = parseFloat(xray.slice(1)) || 1;
  if (cls === "X") return mag >= 20 ? { r: 5, text: "R5" } : mag >= 10 ? { r: 4, text: "R4" } : { r: 3, text: "R3" };
  if (cls === "M") return mag >= 5 ? { r: 2, text: "R2" } : { r: 1, text: "R1" };
  return { r: 0, text: "" };
}

const dayName = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: "long" });

export interface LiveSpots {
  spots: Spot[];
  country?: string; // your DXCC entity, so domestic spots don't count as DX
}

const bandLabel = (b: string) => b.replace("m", " m");
const list = (xs: string[]) => xs.length <= 1 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1];

function bandsRow(s: Solar, live: (LiveSpots & { now?: number }) | undefined, day: boolean): Row {
  const ev = live ? pathEvidence(live.spots, live.now!, live.country) : undefined;
  const open = ev ? PATH_BANDS.filter((b) => ev.bands.has(b)) : [];
  if (ev && open.length) {
    const dxOn = (b: string) => ev.bands.get(b)?.dx.size ?? 0;
    const most = Math.max(0, ...PATH_BANDS.map(dxOn));
    const chips: Chip[] = PATH_BANDS.map((band) => {
      const e = ev.bands.get(band), dx = dxOn(band);
      const level = !e ? 0 : dx && dx === most ? 3 : dx && dx >= most / 2 ? 2 : 1;
      return { band, dx, you: !!e?.you.size, level };
    });
    const hf = open.filter((b) => b !== "6m");
    const top = hf[hf.length - 1] ?? open[open.length - 1];
    const silent = PATH_BANDS.filter((b) => !ev.bands.has(b) && b !== "6m" && PATH_BANDS.indexOf(b) > PATH_BANDS.indexOf(top));
    const far = Math.max(...open.map((b) => ev.bands.get(b)!.farKm));
    const youOn = open.filter((b) => ev.bands.get(b)!.you.size);
    const busiest = PATH_BANDS.filter((b) => most && dxOn(b) === most);
    const ranked = PATH_BANDS.filter(dxOn).sort((a, b) => dxOn(b) - dxOn(a)).slice(0, 3);
    const n = (x: number) => `${x} station${x === 1 ? "" : "s"}`;
    return {
      key: "bands", title: "Bands open now", level: "good",
      status: busiest.length ? `Most DX on ${list(busiest.map(bandLabel))}` : `${open.length} open, up to ${bandLabel(top)}`,
      chips,
      legend: "Last 15 min · brighter = more DX heard within 500 mi of you",
      detail: (ranked.length ? `Most DX heard near you: ${ranked.map((b, i) => `${bandLabel(b)} (${i ? dxOn(b) : n(dxOn(b))})`).join(", ")}. ` : "") +
        `${open.length} band${open.length === 1 ? "" : "s"} open, up to ${bandLabel(top)}` +
        (youOn.length === open.length ? "; you were heard far away on all of them" : youOn.length ? `; you were heard far away on ${list(youOn.map(bandLabel))}` : "") +
        (far ? `. Longest path ${km(far)}` : "") +
        (silent.length ? `. Nothing heard above ${bandLabel(top)}` : "") + ".",
    };
  }
  // No live evidence: say so, and fall back to the ionosonde, then a solar-flux estimate.
  const hb = highestBand(s, day);
  const why = !live ? "" : ev && ev.local > 0 ? "No distant stations heard near you in the last 15 minutes" : "No spots from skimmers near you yet (is RBN turned on?)";
  return {
    key: "bands", title: "Bands (estimate)", level: day && hb.mhz < 18 ? "fair" : "good",
    status: `Likely up to ${hb.band}`,
    detail: (why ? why + ", so this is " : "This is ") + `an estimate: bands up to ${hb.band} should carry DX ${day ? "today" : "tonight"} (${hb.source}). Treat it as a rough guide; real spots replace it as soon as there are any.`,
  };
}

export function assess(s: Solar, home: { lat: number; lon: number } | undefined, now: number, live?: LiveSpots & { now?: number }): Assessment {
  const day = home ? isDaytime(now, home.lat, home.lon) : true;
  const rows: Row[] = [];
  const kp = s.kp ?? s.kp24?.at(-1)?.kp;

  // 1. Which bands are actually open: live spots first, a model only if there are none.
  rows.push(bandsRow(s, live && { ...live, now }, day));

  // 2. Geomagnetic disturbance: fading, flutter, noise, aurora.
  if (kp != null) {
    const storm = kp >= 5, unsettled = kp >= 3;
    const g = storm ? Math.min(5, Math.floor(kp) - 4) : 0;
    let detail = storm
      ? "Expect weak, fading signals and higher noise, worst on paths to the north (Europe, Asia) and on the higher bands. Aurora may open 6 m."
      : unsettled ? "Some flutter and fading on paths that cross the far north, such as Europe and Asia."
      : "The Earth's magnetic field is quiet: no disturbance to signals.";
    const bzSouth = s.bz != null && s.bz <= -10, fastWind = s.wind != null && s.wind >= 500;
    if (!storm && bzSouth && fastWind) detail += " Watch out: a strong southward magnetic field in fast solar wind can start a storm within hours.";
    else if (!storm && bzSouth) detail += " The solar wind's field is pointing south, which can stir things up.";
    rows.push({
      key: "geo", title: "Geomagnetic storms", level: storm ? "poor" : unsettled || (bzSouth && fastWind) ? "fair" : "good",
      status: storm ? `Storm (G${g})` : kp >= 4 ? "Active" : unsettled ? "Unsettled" : "Quiet", detail,
    });
  }

  // 3. Solar flares: sudden HF fadeouts on the sunlit side.
  const flare = xrayLevel(s.xray);
  const rNow = Math.max(flare.r, s.scales?.[0]?.r.level ?? 0);
  rows.push({
    key: "flare", title: "Radio blackouts (flares)", level: rNow >= 3 ? "poor" : rNow >= 1 ? "fair" : "good",
    status: rNow >= 3 ? `Blackout (R${rNow})` : rNow === 2 ? "Fadeouts (R2)" : rNow === 1 ? "Minor (R1)" : "None",
    detail: (rNow >= 3 ? "A big flare is blacking out HF on the daylight side of the Earth, for up to an hour or more."
      : rNow === 2 ? "A strong flare: daytime signals, especially on 80–20 m, can fade out for tens of minutes."
      : rNow === 1 ? "A minor flare: daytime signals on the lower bands can drop out for a few minutes."
      : "No flares strong enough to affect HF right now.")
      + (rNow >= 1 && !day ? " It's night here, so your own signal path is mostly unaffected." : ""),
  });

  // 4. Radiation storm: absorption over the poles (only shown when active).
  const sNow = s.scales?.[0]?.s.level ?? 0;
  if (sNow >= 1) {
    rows.push({
      key: "polar", title: "Polar paths", level: sNow >= 3 ? "poor" : "fair", status: `Absorbed (S${sNow})`,
      detail: "A solar radiation storm is absorbing signals that cross the polar regions, such as Asia over the North Pole.",
    });
  }

  // 5. Sporadic E (only with a nearby ionosonde).
  const es = s.iono?.foes;
  if (es != null && es >= 5) {
    rows.push({
      key: "es", title: "Sporadic E", level: "good", status: es >= 7 ? "Likely" : "Possible",
      detail: es >= 7 ? "Patchy Es clouds overhead: short-skip openings on 10 m and possibly 6 m." : "Some Es around: short-skip openings on 10 m are possible.",
    });
  }

  // 6. Outlook: NOAA's 3-day Kp forecast and flare probabilities.
  const soon = (s.kpFc ?? []).filter((p) => p.t > now && p.t < now + 3 * 86400e3);
  const peak = soon.reduce<{ t: number; kp: number } | undefined>((m, p) => (!m || p.kp > m.kp ? p : m), undefined);
  const flareChance = Math.max(0, ...(s.scales ?? []).slice(1).map((d) => d.r.minorPct ?? 0));
  if (peak || flareChance) {
    const stormDue = peak && peak.kp >= 5, activeDue = peak && peak.kp >= 4;
    const parts = [
      stormDue ? `a geomagnetic storm (G${Math.min(5, Math.floor(peak!.kp) - 4)}) is forecast ${dayName(peak!.t)}`
        : activeDue ? `unsettled to active ${dayName(peak!.t)}` : "quiet geomagnetic field",
      flareChance >= 25 ? `${flareChance}% chance of flare fadeouts each day` : "flares unlikely",
    ];
    rows.push({
      key: "outlook", title: "Next 3 days", level: stormDue ? "poor" : activeDue || flareChance >= 50 ? "fair" : "good",
      status: stormDue ? "Storm likely" : activeDue ? "Some unrest" : "Quiet",
      detail: parts[0][0].toUpperCase() + parts[0].slice(1) + "; " + parts[1] + ".",
    });
  }

  const now_ = rows.filter((r) => r.key !== "outlook");
  const level: Level = now_.some((r) => r.level === "poor") ? "poor" : now_.some((r) => r.level === "fair") ? "fair" : "good";
  const problems = now_.filter((r) => r.level !== "good").map((r) => r.key === "bands" ? "upper bands weak" : r.title.replace(/ \(.*\)/, "").toLowerCase());
  const headline = level === "good" ? "Normal conditions"
    : `${level === "poor" ? "Disturbed" : "Some trouble"}: ${problems.join(", ")}`;
  return { level, headline, rows };
}
