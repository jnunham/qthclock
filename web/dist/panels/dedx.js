import { morph } from "../dom.js";
import { approxLocal, bearing, distanceKm, hhmm, km, sunTimes } from "../astro.js";
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/**
 * HamClock's DE and DX boxes: where I am, where the selected station is, and
 * the path between us. Click any station on the map or in a list to set DX.
 */
export class DeDx {
    cfg;
    el;
    constructor(cfg) {
        this.cfg = cfg;
        this.el = document.createElement("section");
        this.el.className = "panel dedx";
    }
    update(ctx) {
        const cfg = this.cfg;
        const now = new Date(ctx.now);
        const de = cfg.lat != null && cfg.lon != null ? { lat: cfg.lat, lon: cfg.lon } : undefined;
        const sunLine = (lat, lon) => {
            const t = sunTimes(now, lat, lon);
            if (t.kind === "normal")
                return `☀ ${hhmm(t.rise)} – ${hhmm(t.set)}Z`;
            return t.kind === "day" ? "Sun up all day" : "Sun down all day";
        };
        const deHtml = de
            ? `<div class="kv"><span>${cfg.grid}</span><span class="muted">${sunLine(de.lat, de.lon)}</span></div>`
            : `<div class="muted">Set your grid in Settings (⚙ › Station)</div>`;
        let dxHtml = `<div class="muted hint">Shows your last QSO from Wavelog, or a station you click</div>`;
        const dx = ctx.dx;
        if (dx && (dx.lat == null || dx.lon == null)) {
            dxHtml = `
        <div class="kv"><span class="muted" title="No grid in the log, and this station hasn't spotted you in the last 24 hours (PSK Reporter / RBN), so it isn't placed on the map">location unknown</span></div>
        <div class="muted small">no grid in ${dx.reason === "last" ? "log" : "spot"}${dx.reason === "last" ? ", not spotting you" : ""}</div>`;
        }
        else if (dx && dx.lat != null && dx.lon != null) {
            const loc = approxLocal(ctx.now, dx.lon);
            let path = "";
            if (de) {
                const sp = bearing(de.lat, de.lon, dx.lat, dx.lon);
                const d = distanceKm(de.lat, de.lon, dx.lat, dx.lon);
                path = `
          <div class="path">
            <div><span class="muted">SP</span> <b>${Math.round(sp)}°</b> ${km(d)}</div>
            <div><span class="muted">LP</span> <b>${Math.round((sp + 180) % 360)}°</b> ${km(40030 - d)}</div>
          </div>`;
            }
            const s = dx.spot;
            const heard = s ? `<div class="muted small">${s.f.toFixed(1)} kHz ${s.m}${s.snr != null ? ` · ${s.snr} dB` : ""} · ${relText(s.rel)}</div>` : "";
            dxHtml = `
        <div class="kv"><span>${dx.grid ? esc(dx.grid)
                : `<span title="No grid for this station: placed at the centre of its country, so times and bearings are approximate">≈ ${esc(dx.place || "approx.")}</span>`}</span><span class="muted">${sunLine(dx.lat, dx.lon)}</span></div>
        ${dx.gridFrom === "spot" ? `<div class="muted small" title="The grid this station reported when it spotted you (PSK Reporter / RBN)">from their spot of you</div>`
                : dx.grid ? "" : `<div class="muted small">no grid in ${dx.reason === "last" ? "log" : "spot"}</div>`}
        <div class="kv"><span>~${loc.time} local</span><span class="muted">UTC${loc.offset >= 0 ? "+" : ""}${loc.offset}</span></div>
        ${path}${heard}`;
        }
        morph(this.el, `
      <div class="col">
        <h2>DE <button class="expand-de" aria-label="Expand or restore station details">⛶</button></h2>
        <div class="big">${cfg.callsign || "NOCALL"}</div>
        ${deHtml}
      </div>
      <div class="col">
        <h2>DX ${dx?.reason === "last" ? '<span class="autobadge">last QSO</span>' : ""} ${dx?.reason === "manual" ? '<button class="clear" title="Clear">✕</button>' : ""}</h2>
        <div class="big">${dx ? dx.call : "—"}</div>
        ${dxHtml}
      </div>`);
        // Assigned (not added) each update: morph() keeps the button, so adding
        // a listener every time would stack them up.
        const clear = this.el.querySelector(".clear");
        if (clear)
            clear.onclick = () => ctx.select(undefined);
    }
}
function relText(rel) {
    return rel === "me" ? "heard you" : "spotted near you";
}
//# sourceMappingURL=dedx.js.map