import type { Solar } from "./types.js";
import { sunTimes } from "./astro.js";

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
}

export interface Assessment {
  level: Level;
  headline: string;
  rows: Row[];
}

// Band edges (MHz) for "highest band open".
const BANDS: [string, number][] = [["10 m", 28], ["12 m", 24.9], ["15 m", 21], ["17 m", 18.068], ["20 m", 14], ["30 m", 10.1], ["40 m", 7]];

function isDaytime(now: number, lat: number, lon: number): boolean {
  const t = sunTimes(new Date(now), lat, lon);
  if (t.kind !== "normal") return t.kind === "day";
  // rise/set are for the UTC day; handle a sunset that falls after UTC midnight.
  const rise = t.rise.getTime(), set = t.set.getTime();
  return set > rise ? now >= rise && now <= set : now >= rise || now <= set;
}

/** Highest band likely to support ~3000 km hops, from an ionosonde MUF or a solar-flux estimate. */
function highestBand(s: Solar, day: boolean): { band: string; mhz: number; source: string } {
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

export function assess(s: Solar, home: { lat: number; lon: number } | undefined, now: number): Assessment {
  const day = home ? isDaytime(now, home.lat, home.lon) : true;
  const rows: Row[] = [];
  const kp = s.kp ?? s.kp24?.at(-1)?.kp;

  // 1. How high up the HF spectrum signals will go.
  const hb = highestBand(s, day);
  if (day) {
    const upper: Level = hb.mhz >= 21 ? "good" : hb.mhz >= 18 ? "fair" : "poor";
    rows.push({
      key: "upper", title: "Upper bands (15–10 m)", level: upper,
      status: upper === "good" ? `Open to ${hb.band}` : upper === "fair" ? "Up to 17 m" : `Up to ${hb.band}`,
      detail: (upper === "good"
        ? `The ionosphere should carry signals up to ${hb.band}${hb.mhz < 28 ? "; 10 m only on the best paths" : ""}.`
        : upper === "fair" ? "15–10 m are marginal today; 20 and 17 m are the better bets."
        : `15–10 m are unlikely to open today; stay on ${hb.band} and lower.`) + ` (${hb.source})`,
    });
  } else {
    // The upper bands closing at night is normal, not a problem.
    rows.push({
      key: "upper", title: "Upper bands (15–10 m)", level: "good",
      status: hb.mhz >= 21 ? `Open to ${hb.band}` : `Night: up to ${hb.band}`,
      detail: (hb.mhz >= 21 ? `Still open to ${hb.band} after dark.`
        : `Normal for night-time: ${hb.band} and lower carry the DX until the higher bands reopen after sunrise.`) + ` (${hb.source})`,
    });
  }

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
  const problems = now_.filter((r) => r.level !== "good").map((r) => r.title.replace(/ \(.*\)/, "").toLowerCase());
  const headline = level === "good" ? "Normal conditions"
    : `${level === "poor" ? "Disturbed" : "Some trouble"}: ${problems.join(", ")}`;
  return { level, headline, rows };
}
