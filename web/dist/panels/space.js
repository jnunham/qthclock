import { morph } from "../dom.js";
import { km } from "../astro.js";
import { assess } from "../conditions.js";
/** Geomagnetic status words, from Kp. */
export function kpStatus(kp) {
    if (kp >= 9)
        return { text: "G5 extreme storm", level: "poor" };
    if (kp >= 8)
        return { text: "G4 severe storm", level: "poor" };
    if (kp >= 7)
        return { text: "G3 strong storm", level: "poor" };
    if (kp >= 6)
        return { text: "G2 moderate storm", level: "poor" };
    if (kp >= 5)
        return { text: "G1 minor storm", level: "poor" };
    if (kp >= 4)
        return { text: "Active", level: "fair" };
    if (kp >= 3)
        return { text: "Unsettled", level: "fair" };
    return { text: "Quiet", level: "good" };
}
/** "now", "12m", "3h", "2d": how old a reading is. */
function ago(at, now) {
    if (!at)
        return "";
    const m = Math.max(0, Math.round((now - at) / 60000));
    return m < 2 ? "now" : m < 90 ? `${m}m ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/**
 * Space weather: a plain-language verdict on what space weather is doing to
 * HF right now (upper bands, geomagnetic storms, flare blackouts, polar
 * absorption, sporadic E, 3-day outlook), with the raw numbers tucked into
 * one small line and the aurora / Kp charts shown only when there's room.
 */
export class SpaceWeather {
    cfg;
    el;
    parts;
    last = {};
    auroraVersion = 0;
    constructor(cfg) {
        this.cfg = cfg;
        this.el = document.createElement("section");
        this.el.className = "panel space";
        // Built once; updates only touch the parts that changed, so the aurora
        // image is never torn down and redrawn.
        this.el.innerHTML = `
      <h2>Space weather <span class="reading"></span></h2>
      <div class="sw-verdict"></div>
      <div class="sw-rows"></div>
      <div class="sw-nums muted"></div>
      <details class="trends"><summary>Index trends &amp; guide</summary>
        <div class="trend-lines"></div><div class="sw-guide"></div>
      </details>
      <div class="sw-charts">
        <figure class="sw-aurora">
          <div class="muted hint sw-wait">Aurora forecast loading…</div>
          <img alt="NOAA aurora oval forecast" hidden>
          <figcaption class="sw-cap">Auroral oval forecast</figcaption>
        </figure>
        <figure class="sw-kp"><div class="sw-kpchart"></div><figcaption>Geomagnetic activity: last 24 h · forecast</figcaption></figure>
      </div>`;
        const q = (sel) => this.el.querySelector(sel);
        this.parts = {
            verdict: q(".sw-verdict"), rows: q(".sw-rows"), nums: q(".sw-nums"), kp: q(".sw-kpchart"),
            cap: q(".sw-cap"), img: q(".sw-aurora img"), wait: q(".sw-wait"),
        };
    }
    update(ctx) {
        const s = ctx.solar;
        if (!s || !s.updated) {
            this.set("verdict", `<div class="muted hint">Waiting for NOAA space weather data…</div>`);
            this.set("rows", "");
            this.set("nums", "");
            return;
        }
        const now = ctx.now;
        const f = (v, d = 0) => (v == null ? "—" : v.toFixed(d));
        const home = this.cfg?.lat != null && this.cfg?.lon != null ? { lat: this.cfg.lat, lon: this.cfg.lon } : undefined;
        const a = assess(s, home, now, { spots: ctx.spots, country: this.cfg?.country });
        this.set("verdict", `<div class="sw-head ${a.level}"><i></i><b>${a.level === "good" ? "Good" : a.level === "fair" ? "Fair" : "Poor"}</b><span>${esc(a.headline)}</span></div>`);
        // Band-by-band detail lives in the "Bands now" panel; only show the
        // band chips here when that panel isn't on screen.
        const bandsPanel = document.querySelector(".panel.openings");
        const bandsShown = !!bandsPanel && bandsPanel.offsetParent !== null;
        this.set("rows", a.rows.filter((r) => !(bandsShown && r.key === "bands")).map((r) => `<div class="sw-row ${r.level}" title="${esc(r.detail)}"><div class="t">${esc(r.title)}</div><div class="st">${esc(r.status)}</div>${r.chips ? `<div class="sw-chips">${r.chips.map((c) => `<span class="l${c.level}" title="${c.band}: ${c.level ? `${c.dx} DX station${c.dx === 1 ? "" : "s"} heard near you${c.level === 3 ? " (the busiest band)" : ""}` : "no DX heard"}">${c.band.replace("m", "")}</span>`).join("")}</div>${r.legend ? `<div class="sw-legend">${esc(r.legend)}</div>` : ""}` : ""}<div class="d">${esc(r.detail)}</div></div>`).join(""));
        // The numbers behind it, for those who want them (hover for meaning).
        const io = s.iono;
        const map = s.ionoMap;
        const ioText = map && (map.muf != null || map.fof2 != null)
            ? `<span title="KC2G's ionosphere map read at your grid: every ionosonde's latest reading blended into the IRI model (prop.kc2g.com)${io ? `. Nearest sounder: ${esc(io.station.split(",")[0])}, ${km(io.km)}` : ""}">${map.muf != null ? `MUF ${map.muf.toFixed(1)}` : ""}${map.muf != null && map.fof2 != null ? " · " : ""}${map.fof2 != null ? `foF2 ${map.fof2.toFixed(1)}` : ""} MHz (KC2G map)</span>`
            : io
                ? `<span title="Nearest ionosonde with a usable reading (KC2G / GIRO), confidence ${io.cs}%${io.cs < 60 ? ", lower than usual" : ""}">ionosonde ${esc(io.station.split(",")[0])} ${km(io.km)} · ${ago(io.at, now)}${io.cs < 60 ? " (low confidence)" : ""}</span>`
                : `<span title="${esc(s.ionoNote ?? "No ionosonde data yet")}; upper-band status is estimated from solar flux">no nearby ionosonde: estimated</span>`;
        const n = (label, v, tip) => `<span title="${tip}">${label} ${v}</span>`;
        this.set("nums", [
            n("SFI", f(s.sfi), "Solar flux: higher means the upper bands open more"),
            n("SSN", f(s.ssn), "Sunspot number"),
            n("Kp", f(s.kp, 1), "Geomagnetic activity 0–9: 5 or more is a storm"),
            n("A", f(s.a), "Daily geomagnetic activity: under 20 is quiet"),
            s.wind != null ? n("wind", `${f(s.wind)} km/s`, "Solar wind speed: over 500 can stir up storms") : "",
            s.bz != null ? n("Bz", f(s.bz), "Solar wind magnetic field: strongly negative (south) can trigger storms") : "",
            s.xray ? n("X-ray", s.xray, "Flare strength: M and X class flares fade out daytime HF") : "",
            ioText,
        ].filter(Boolean).join(" · "));
        const stamp = this.el.querySelector(".reading");
        stamp.textContent = (now - s.updated > 1800000 ? "Stale · " : "Updated ") + ago(s.updated, now);
        stamp.classList.toggle("stale", now - s.updated > 1800000);
        this.trends(s);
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
                if (this.auroraVersion !== version)
                    return; // a newer one is already on its way
                this.parts.img.src = next.src;
                this.parts.img.hidden = false;
                this.parts.wait.hidden = true;
            }).catch(() => {
                this.auroraVersion = 0; // try again on the next update
            });
        }
    }
    trendStamp = 0;
    trends(s) {
        if (s.updated === this.trendStamp)
            return;
        this.trendStamp = s.updated;
        const values = JSON.parse(localStorage.getItem("qth.flux") || "[]");
        const t = s.sfiAt || s.updated;
        if (s.sfi != null && (!values.length || t - values[values.length - 1][0] >= 3600000)) {
            values.push([t, s.sfi]);
            localStorage.setItem("qth.flux", JSON.stringify(values.slice(-72)));
        }
        const series = (label, v) => {
            if (v.length < 2)
                return label + " · Collecting readings";
            const low = Math.min(...v), range = Math.max(...v) - low || 1;
            const trend = v[v.length - 1] - v[v.length - 2];
            return label + " " + v.map(x => "▁▂▃▄▅▆▇█"[Math.round(7 * (x - low) / range)]).join("") + " " + (trend > 0 ? "↑" : trend < 0 ? "↓" : "→");
        };
        const lines = this.el.querySelector(".trend-lines");
        const forecast = (s.kpFc || []).filter(x => x.t > Date.now()).slice(0, 24);
        const peaks = [0, 8, 16].map(i => forecast.slice(i, i + 8).map(x => x.kp)).map(v => v.length ? Math.max(...v) : "—");
        lines.textContent = [series("SFI", values.slice(-24).map(x => x[1])), series("Kp", (s.kp24 || []).map(x => x.kp)),
            "Forecast peak Kp · next three days: " + peaks.join(" / ")].join("\n");
        const guide = this.el.querySelector(".sw-guide");
        guide.textContent = Array.from(this.parts.nums.querySelectorAll("[title]"), e => e.title).join("\n");
    }
    set(part, html) {
        if (this.last[part] === html)
            return;
        this.last[part] = html;
        morph(this.parts[part], html);
    }
}
/**
 * 3-hour Kp as an SVG bar chart: the last 24 h observed (solid) and NOAA's
 * forecast for the next 3 days (faded), with a "now" line between them.
 */
function kpChart(s, now) {
    const past = (s.kp24 ?? []).slice(-8);
    const fc = (s.kpFc ?? []).filter((p) => p.t > (past.at(-1)?.t ?? now - 3 * 3600e3)).slice(0, 24);
    const pts = [...past.map((p) => ({ ...p, fc: false })), ...fc.map((p) => ({ ...p, fc: true }))];
    if (!pts.length)
        return `<div class="muted hint">No Kp data yet</div>`;
    const W = 360, H = 200, L = 18, B = 18, T = 6, R = 4;
    const cw = (W - L - R) / pts.length;
    const y = (kp) => T + (H - T - B) * (1 - kp / 9);
    const color = (kp) => (kp >= 5 ? "var(--poor)" : kp >= 4 ? "var(--fair)" : "var(--good)");
    const grid = [0, 3, 6, 9].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${L - 5}" y="${y(v) + 3.5}" text-anchor="end">${v}</text>`).join("");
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
//# sourceMappingURL=space.js.map