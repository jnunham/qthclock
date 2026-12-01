import type { KpPoint, Panel, Solar, UpdateContext } from "../types.js";
import { km } from "../astro.js";

/** Geomagnetic status words, from Kp. */
export function kpStatus(kp: number): { text: string; level: "good" | "fair" | "poor" } {
  if (kp >= 9) return { text: "G5 extreme storm", level: "poor" };
  if (kp >= 8) return { text: "G4 severe storm", level: "poor" };
  if (kp >= 7) return { text: "G3 strong storm", level: "poor" };
  if (kp >= 6) return { text: "G2 moderate storm", level: "poor" };
  if (kp >= 5) return { text: "G1 minor storm", level: "poor" };
  if (kp >= 4) return { text: "Active", level: "fair" };
  if (kp >= 3) return { text: "Unsettled", level: "fair" };
  return { text: "Quiet", level: "good" };
}

const lvl = (v: number | undefined, good: (v: number) => boolean, fair: (v: number) => boolean) =>
  v == null ? "" : good(v) ? "good" : fair(v) ? "fair" : "poor";

/** "now", "12m", "3h", "2d": how old a reading is. */
function ago(at: number | undefined, now: number): string {
  if (!at) return "";
  const m = Math.max(0, Math.round((now - at) / 60000));
  return m < 2 ? "now" : m < 90 ? `${m}m ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Solar and propagation conditions, after K4MJV's propagation page:
 * current conditions (SFI, sunspots, Kp, A, solar wind, Bt, Bz, X-ray), the
 * nearest ionosonde's MUF / foF2 / sporadic-E / F2 height, NOAA's R/S/G
 * scales with the 3-day outlook, the aurora oval, and Kp for the last 24 h
 * plus NOAA's 3-day forecast.
 */
export class SpaceWeather implements Panel {
  el: HTMLElement;
  private parts: { stats: HTMLElement; iono: HTMLElement; scales: HTMLElement; kp: HTMLElement; cap: HTMLElement; img: HTMLImageElement; wait: HTMLElement };
  private last: Record<string, string> = {};
  private auroraVersion = 0;

  constructor() {
    this.el = document.createElement("section");
    this.el.className = "panel space";
    // Built once; updates only touch the parts that changed, so the aurora
    // image is never torn down and redrawn.
    this.el.innerHTML = `
      <h2>Solar conditions</h2>
      <div class="sw-stats"></div>
      <div class="sw-iono"></div>
      <div class="sw-scales"></div>
      <div class="sw-charts">
        <figure class="sw-aurora">
          <div class="muted hint sw-wait">Aurora forecast loading…</div>
          <img alt="NOAA aurora oval forecast" hidden>
          <figcaption class="sw-cap">Auroral oval forecast</figcaption>
        </figure>
        <figure class="sw-kp"><div class="sw-kpchart"></div><figcaption>Kp: last 24 h · NOAA forecast</figcaption></figure>
      </div>`;
    const q = <T extends HTMLElement>(sel: string) => this.el.querySelector<T>(sel)!;
    this.parts = {
      stats: q(".sw-stats"), iono: q(".sw-iono"), scales: q(".sw-scales"), kp: q(".sw-kpchart"),
      cap: q(".sw-cap"), img: q<HTMLImageElement>(".sw-aurora img"), wait: q(".sw-wait"),
    };
  }

  update(ctx: UpdateContext): void {
    const s = ctx.solar;
    if (!s || !s.updated) {
      this.set("stats", `<div class="muted hint">Waiting for NOAA space weather data…</div>`);
      return;
    }
    const now = ctx.now;
    const f = (v: number | undefined, d = 0) => (v == null ? "—" : v.toFixed(d));
    const tile = (label: string, value: string, level: string, sub: string, title: string) =>
      `<div class="sw-stat ${level}" title="${title}"><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;
    const kpNow = s.kp != null ? kpStatus(s.kp) : undefined;
    const xLevel = !s.xray ? "" : /^[XM]/.test(s.xray) ? "poor" : /^C/.test(s.xray) ? "fair" : "good";
    const bzLevel = s.bz == null ? "" : s.bz <= -10 ? "poor" : s.bz < -3 ? "fair" : "good";

    // ---- current conditions: eight tiles
    this.set("stats", [
      tile("SFI", f(s.sfi), lvl(s.sfi, (v) => v >= 150, (v) => v >= 90), ago(s.sfiAt, now),
        "10.7 cm solar flux: higher means better HF above 20 m"),
      tile("Sunspots", f(s.ssn), lvl(s.ssn, (v) => v >= 100, (v) => v >= 50), ago(s.ssnAt, now),
        "Daily sunspot number: more spots, more ionization"),
      tile("Kp", f(s.kp, 2), lvl(s.kp, (v) => v < 3, (v) => v < 5), kpNow?.text ?? "",
        "Planetary K index (estimated, latest): 5 or more is a geomagnetic storm"),
      tile("A", f(s.a), lvl(s.a, (v) => v < 20, (v) => v < 30), "today",
        "Estimated planetary A index for today (UTC): lower is quieter"),
      tile("Solar wind", s.wind != null ? `${f(s.wind)}<small>km/s</small>` : "—",
        lvl(s.wind, (v) => v < 500, (v) => v < 700), ago(s.windAt, now), "Solar wind speed: fast wind can stir up the geomagnetic field"),
      tile("Bt", s.bt != null ? `${f(s.bt)}<small>nT</small>` : "—", lvl(s.bt, (v) => v < 10, (v) => v < 20), ago(s.magAt, now),
        "Interplanetary magnetic field strength"),
      tile("Bz", s.bz != null ? `${s.bz > 0 ? "+" : ""}${f(s.bz)}<small>nT</small>` : "—", bzLevel,
        s.bz == null ? "" : s.bz < 0 ? "southward" : s.bz > 0 ? "northward" : "neutral",
        "IMF Bz: strongly southward (negative) lets solar wind energy in and triggers storms"),
      tile("X-ray", s.xray ?? "—", xLevel, ago(s.xrayAt, now), "GOES X-ray class: M/X flares can black out sunlit HF paths"),
    ].join(""));

    // ---- nearest ionosonde
    const io = s.iono;
    const mhz = (v?: number) => (v == null ? "—" : `${v.toFixed(v < 10 ? 2 : 1)}<small>MHz</small>`);
    this.set("iono", io
      ? `<div class="sw-iohead"><span>Ionosphere near you</span><span class="muted" title="KC2G / GIRO ionosonde · confidence ${io.cs}%">${esc(io.station)} · ${km(io.km)} · ${ago(io.at, now)}</span></div>
         <div class="sw-iorow">
           ${tile("MUF 3000 km", mhz(io.muf), lvl(io.muf, (v) => v >= 21, (v) => v >= 14), "", "Maximum usable frequency for a 3000 km hop near the ionosonde (not a path from you)")}
           ${tile("foF2", mhz(io.fof2), "", "", "F2 layer critical frequency: the highest frequency reflected straight up (NVIS)")}
           ${tile("Sporadic E", io.foes != null ? mhz(io.foes) : "none", lvl(io.foes, (v) => v < 5, (v) => v < 8).replace("good", ""), "", "Sporadic-E critical frequency: high values mean Es openings on 10 m and 6 m")}
           ${tile("F2 height", io.hmf2 != null ? `${f(io.hmf2)}<small>km</small>` : "—", "", "", "Height of the F2 layer peak")}
         </div>`
      : `<div class="sw-iohead"><span>Ionosphere near you</span><span class="muted">no ionosonde reporting nearby in the last hour</span></div>`);

    // ---- NOAA scales: now + 3-day outlook
    const sc = s.scales ?? [];
    if (sc.length) {
      const cur = sc[0];
      const pill = (k: string, name: string, x: { level: number; text?: string }) =>
        `<div class="pill ${x.level >= 3 ? "poor" : x.level >= 1 ? "fair" : "good"}" title="NOAA ${name} scale, now"><i></i>${k}${x.level || ""} ${x.level ? esc(x.text ?? "") : "none"}</div>`;
      const pct = (v?: number) => (v == null ? "—" : `${v}%`);
      const days = sc.slice(1).map((d) => {
        const day = new Date(d.date + "T12:00:00Z").toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" });
        const g = d.g.level ? `G${d.g.level}` : "—";
        return `<tr><th>${day}</th><td title="Chance of R1-R2 / R3+ radio blackouts">${pct(d.r.minorPct)} / ${pct(d.r.majorPct)}</td><td title="Chance of an S1+ radiation storm">${pct(d.s.prob)}</td><td title="Forecast geomagnetic storm level">${g}</td></tr>`;
      }).join("");
      this.set("scales", `
        <div class="sw-now">${pill("R", "radio blackout", cur.r)}${pill("S", "radiation storm", cur.s)}${pill("G", "geomagnetic storm", cur.g)}</div>
        ${days ? `<table class="sw-outlook"><thead><tr><th></th><th>Blackouts R1–2 / R3+</th><th>Radiation S1+</th><th>Storm</th></tr></thead><tbody>${days}</tbody></table>` : ""}`);
    } else {
      this.set("scales", "");
    }

    this.set("kp", kpChart(s, now));
    this.set("cap", s.hpiN != null
      ? `Auroral oval · power N ${f(s.hpiN)} / S ${f(s.hpiS)} GW`
      : "Auroral oval forecast");

    // Aurora image: load the new one fully in the background, then swap,
    // so the screen never shows a half-drawn picture.
    if (s.aurora && s.aurora !== this.auroraVersion) {
      const version = s.aurora;
      this.auroraVersion = version;
      const next = new Image();
      next.src = `api/aurora.jpg?t=${version}`;
      next.decode().then(() => {
        if (this.auroraVersion !== version) return; // a newer one is already on its way
        this.parts.img.src = next.src;
        this.parts.img.hidden = false;
        this.parts.wait.hidden = true;
      }).catch(() => {
        this.auroraVersion = 0; // try again on the next update
      });
    }
  }

  private set(part: "stats" | "iono" | "scales" | "kp" | "cap", html: string) {
    if (this.last[part] === html) return;
    this.last[part] = html;
    this.parts[part].innerHTML = html;
  }
}

/**
 * 3-hour Kp as an SVG bar chart: the last 24 h observed (solid) and NOAA's
 * forecast for the next 3 days (faded), with a "now" line between them.
 */
function kpChart(s: Solar, now: number): string {
  const past = (s.kp24 ?? []).slice(-8);
  const fc = (s.kpFc ?? []).filter((p) => p.t > (past.at(-1)?.t ?? now - 3 * 3600e3)).slice(0, 24);
  const pts: (KpPoint & { fc: boolean })[] = [...past.map((p) => ({ ...p, fc: false })), ...fc.map((p) => ({ ...p, fc: true }))];
  if (!pts.length) return `<div class="muted hint">No Kp data yet</div>`;
  const W = 360, H = 200, L = 18, B = 18, T = 6, R = 4;
  const cw = (W - L - R) / pts.length;
  const y = (kp: number) => T + (H - T - B) * (1 - kp / 9);
  const color = (kp: number) => (kp >= 5 ? "var(--poor)" : kp >= 4 ? "var(--fair)" : "var(--good)");
  const grid = [0, 3, 6, 9].map((v) =>
    `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${L - 5}" y="${y(v) + 3.5}" text-anchor="end">${v}</text>`).join("");
  const bars = pts.map((p, i) => {
    const h = Math.max(1.5, y(0) - y(p.kp));
    const when = new Date(p.t).toISOString();
    return `<rect x="${L + i * cw + cw * 0.15}" y="${y(0) - h}" width="${cw * 0.7}" height="${h}" rx="1.5" fill="${color(p.kp)}" ${p.fc ? 'class="fc"' : ""}><title>${when.slice(5, 10)} ${when.slice(11, 16)}Z  Kp ${p.kp.toFixed(2)}${p.fc ? " (forecast)" : ""}</title></rect>`;
  }).join("");
  // Day labels at each UTC midnight; dashed storm threshold (Kp 5) and a "now" line.
  const days = pts.map((p, i) => {
    const d = new Date(p.t);
    return d.getUTCHours() === 0
      ? `<line x1="${L + i * cw}" x2="${L + i * cw}" y1="${T}" y2="${y(0)}" class="mid"/><text x="${L + i * cw + 2}" y="${H - 4}">${d.toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" })}</text>`
      : "";
  }).join("");
  const storm = `<line x1="${L}" x2="${W - R}" y1="${y(5)}" y2="${y(5)}" class="storm"/>`;
  const split = past.length && fc.length
    ? `<line x1="${L + past.length * cw}" x2="${L + past.length * cw}" y1="${T}" y2="${y(0)}" class="now"/><text x="${L + past.length * cw + 3}" y="${T + 9}" class="nowt">forecast →</text>` : "";
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${grid}${storm}${days}${split}${bars}</svg>`;
}
