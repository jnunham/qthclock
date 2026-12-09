import { morph } from "../dom.js";
import { bandColor } from "../bands.js";
/** A needed station counts as "new" (highlighted) for this long after it's first seen. */
const NEW_MS = 3 * 60_000;
const ROWS = 8;
/**
 * DXCC you still need that are on the air right now, from DX Hunter. Built
 * for a glance across the shack: your progress toward DXCC on top, then the
 * needed stations, newest first, with stations your own WSJT-X decoded marked.
 */
export class NeededPanel {
    cfg;
    el;
    head;
    body;
    firstSeen = new Map();
    primed = false;
    constructor(cfg) {
        this.cfg = cfg;
        this.el = document.createElement("section");
        this.el.className = "panel needed";
        this.el.innerHTML = `<h2>DXCC needed <span class="src"></span></h2><div class="dxstats"></div><div class="list"></div>`;
        this.head = this.el.querySelector(".dxstats");
        this.body = this.el.querySelector(".list");
    }
    update(ctx) {
        const d = ctx.dxhunter;
        const src = this.el.querySelector("h2 .src");
        const n = d?.ok ? d.total ?? d.spots?.length ?? 0 : 0;
        src.textContent = [d?.profile, n ? `${n} on air` : ""].filter(Boolean).join(" · ");
        if (!d || d.off || (!d.ok && !d.error)) {
            morph(this.head, "");
            morph(this.body, `<div class="muted hint">${this.cfg.dxhunter
                ? "Connecting to DX Hunter…"
                : "Turn on the DX Hunter plugin in Settings (⚙ › Plugins) to see the DXCC you still need here."}</div>`);
            return;
        }
        if (!d.ok) {
            morph(this.head, "");
            morph(this.body, `<div class="wlerror" title="Settings › Plugins › DX Hunter › Test shows details">DX Hunter: ${esc(d.error ?? "")}</div>`);
            return;
        }
        const st = d.stats;
        morph(this.head, st
            ? `<div class="dxbar" title="${st.confirmed} confirmed of the first 100 DXCC entities">
           <div class="fill" style="width:${Math.min(100, st.confirmed)}%"></div>
         </div>
         <div class="dxnums">
           <span><b>${st.confirmed}</b> confirmed</span>
           <span><b>${st.worked}</b> worked</span>
           <span class="muted"><b>${st.atno}</b> never worked</span>
         </div>`
            : `<div class="muted hint">Waiting for DX Hunter's Wavelog sync${d.sync ? ` (${esc(d.sync)})` : ""}.</div>`);
        const spots = d.spots ?? [];
        // Remember when each needed call/band first appeared, to highlight new ones.
        const keep = new Set();
        for (const s of spots) {
            const k = s.call + "|" + s.b;
            keep.add(k);
            // Stations already on the air when the screen loads aren't "new".
            if (!this.firstSeen.has(k))
                this.firstSeen.set(k, this.primed ? ctx.now : 0);
        }
        this.primed = true;
        for (const k of this.firstSeen.keys())
            if (!keep.has(k))
                this.firstSeen.delete(k);
        if (!spots.length) {
            morph(this.body, `<div class="muted hint">${st
                ? "No needed DXCC on the air right now."
                : "Award hunting starts once Wavelog has synced."}</div>`);
            return;
        }
        const rows = spots.slice(0, ROWS).map((s) => {
            const fresh = ctx.now - (this.firstSeen.get(s.call + "|" + s.b) ?? 0) < NEW_MS;
            const mine = s.src === "WSJT-X";
            const title = [
                `${s.f.toFixed(1)} kHz`,
                mine ? "decoded by your WSJT-X" : `heard by ${s.de} (${s.src})${s.km != null ? `, ${Math.round(s.km)} km from you` : ""}`,
                s.snr != null ? `${s.snr} dB` : "",
            ].filter(Boolean).join(" · ");
            return `<tr class="${fresh ? "new" : ""}" data-call="${esc(s.call)}" title="${esc(title)}">
        <td class="call">${esc(s.call)}${mine ? ' <span class="mine" title="Decoded by your own WSJT-X">●</span>' : ""}</td>
        <td class="ent"><span>${esc(s.entity)}</span></td>
        <td><span class="chip" style="--c:${bandColor(s.b)}">${esc(s.b)}</span></td>
        <td class="mode">${esc(s.m)}</td>
        <td class="num muted age">${age(ctx.now - s.t)}</td>
      </tr>`;
        }).join("");
        morph(this.body, `<table><tbody>${rows}</tbody></table>`);
        this.fit();
        this.body.querySelectorAll("tr[data-call]").forEach((tr) => {
            const s = spots.find((x) => x.call === tr.dataset.call);
            if (s?.lat == null || s.lon == null)
                return;
            tr.classList.add("pick");
            tr.onclick = () => pick(ctx, s);
        });
    }
    /**
     * Hide stations that would be cut off at the bottom of the panel: whole
     * rows or none. Rows are hidden with visibility (they keep their place in
     * the layout), and only rows whose state changes are touched, so an
     * unchanged list causes no relayout or repaint (which tore on the Pi).
     */
    fit() {
        const box = this.el.getBoundingClientRect();
        if (!this.el.isConnected || box.height === 0)
            return; // not on screen yet
        const bottom = box.bottom - 4;
        this.body.querySelectorAll("tr").forEach((r, i) => {
            const want = i === 0 || r.getBoundingClientRect().bottom <= bottom ? "" : "hidden";
            if (r.style.visibility !== want)
                r.style.visibility = want;
        });
    }
}
function pick(ctx, s) {
    if (s.lat == null || s.lon == null)
        return;
    // DX Hunter spots are placed by country (cty.dat), not by grid.
    ctx.select({ call: s.call, lat: s.lat, lon: s.lon, approx: "country", place: s.entity });
}
function age(ms) {
    const m = Math.max(0, Math.floor(ms / 60000));
    return m < 1 ? "now" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h`;
}
function esc(s) {
    return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
//# sourceMappingURL=needed.js.map