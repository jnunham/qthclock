import { morph } from "../dom.js";
import { bandColor } from "../bands.js";
/** A needed station counts as "new" (highlighted) for this long after it's first seen. */
const NEW_MS = 3 * 60_000;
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
    pager;
    paused = matchMedia("(prefers-reduced-motion: reduce)").matches;
    resumeAt = 0;
    starts = [0];
    page = 0;
    lastRows = "";
    constructor(cfg) {
        this.cfg = cfg;
        this.el = document.createElement("section");
        this.el.className = "panel needed";
        this.el.innerHTML = `<h2>DXCC needed <span class="src"></span></h2><div class="dxstats"></div><div class="list"></div>
      <div class="dxpager" hidden>
        <button type="button" aria-label="Previous stations">‹</button>
        <span></span><button type="button" class="toggle"></button>
        <button type="button" aria-label="Next stations">›</button>
      </div>`;
        this.head = this.el.querySelector(".dxstats");
        this.body = this.el.querySelector(".list");
        this.pager = this.el.querySelector(".dxpager");
        const [back, toggle, next] = this.pager.querySelectorAll("button");
        const label = () => { toggle.textContent = this.paused ? "Play" : "Pause"; };
        label();
        toggle.onclick = () => { this.paused = !this.paused; label(); };
        back.onclick = () => this.advance(-1);
        next.onclick = () => this.advance(1);
        const hold = () => { this.resumeAt = Date.now() + 12000; };
        for (const event of ["pointermove", "pointerdown", "wheel", "keydown"]) {
            this.el.addEventListener(event, hold, { passive: true });
        }
        const observer = new ResizeObserver(() => this.fit());
        observer.observe(this.body);
        observer.observe(this.el);
        window.setInterval(() => {
            if (this.paused || this.pager.hidden || document.hidden || this.el.hidden ||
                this.body.matches(":focus-within") || Date.now() < this.resumeAt)
                return;
            this.advance(1);
        }, 8000);
    }
    fit() {
        const rows = Array.from(this.body.querySelectorAll("tr"));
        const wall = document.documentElement.dataset.layout === "wall" &&
            !this.el.classList.contains("expanded") && getComputedStyle(this.el).containerType === "size";
        this.starts = [0];
        for (const row of rows)
            row.hidden = false;
        if (wall && rows.length && this.body.clientHeight) {
            // Test the full list before reserving any room for controls.
            const available = this.body.clientHeight + this.pager.offsetHeight;
            if (this.body.scrollHeight > available + 1) {
                this.pager.hidden = false;
                const heights = rows.map(row => row.getBoundingClientRect().height);
                this.starts = pageStarts(heights, this.body.clientHeight - 1);
            }
        }
        this.pager.hidden = this.starts.length === 1;
        this.page = Math.min(this.page, this.starts.length - 1);
        this.showPage();
    }
    advance(direction) {
        this.page = (this.page + direction + this.starts.length) % this.starts.length;
        this.showPage();
    }
    showPage() {
        if (this.pager.hidden)
            return;
        const rows = this.body.querySelectorAll("tr");
        const start = this.starts[this.page];
        const end = this.starts[this.page + 1] ?? rows.length;
        rows.forEach((row, i) => { row.hidden = i < start || i >= end; });
        this.pager.querySelector("span").textContent = `${start + 1}–${end} / ${rows.length}`;
    }
    update(ctx) {
        const d = ctx.dxhunter;
        const src = this.el.querySelector("h2 .src");
        const n = d?.ok ? d.total ?? d.spots?.length ?? 0 : 0;
        const received = d?.spots?.length ?? 0;
        const count = received < n ? `${received} of ${n}` : String(n);
        src.textContent = [d?.profile, n ? `${count} on air` : ""].filter(Boolean).join(" · ");
        if (!received || !d?.ok || d.off) {
            this.pager.hidden = true;
            this.lastRows = "";
            this.page = 0;
        }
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
        const goal = Math.max(100, (Math.floor((st?.confirmed || 0) / 25) + 1) * 25);
        morph(this.head, st
            ? `<div class="dxbar" title="${st.confirmed} confirmed · next goal ${goal}">
           <div class="fill" style="width:${100 * st.confirmed / goal}%"></div>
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
        const rows = spots.map((s, i) => {
            const fresh = ctx.now - (this.firstSeen.get(s.call + "|" + s.b) ?? 0) < NEW_MS;
            const mine = s.src === "WSJT-X";
            const title = [
                `${s.f.toFixed(1)} kHz`,
                mine ? "decoded by your WSJT-X" : `heard by ${s.de} (${s.src})${s.km != null ? `, ${Math.round(s.km)} km from you` : ""}`,
                s.snr != null ? `${s.snr} dB` : "",
            ].filter(Boolean).join(" · ");
            return `<tr class="${fresh ? "new" : ""}" data-call="${esc(s.call)}" data-index="${i}" tabindex="0" title="${esc(title)}">
        <td class="call">${s.watched ? "★ " : ""}${esc(s.call)}${mine ? ' <span class="mine" title="Decoded by your own WSJT-X">●</span>' : ""}</td>
        <td class="ent"><span>${esc(s.entity)}</span></td>
        <td><span class="chip" style="--c:${bandColor(s.b)}">${esc(s.b)}</span></td>
        <td class="mode">${esc(s.m)}</td>
        <td class="num muted age">${age(ctx.now - s.t)}</td>
      </tr>`;
        }).join("");
        morph(this.body, `<table><tbody>${rows}</tbody></table>`);
        if (rows !== this.lastRows) {
            this.lastRows = rows;
            this.fit();
        }
        this.body.querySelectorAll("tr[data-call]").forEach((tr) => {
            const s = spots[Number(tr.dataset.index)];
            tr.onkeydown = e => { if (e.key === "Enter")
                tr.click(); };
            tr.classList.add("pick");
            tr.onclick = () => pick(ctx, s);
        });
    }
}
/** Pack whole rows without skipping an oversized row or repeating the last page. */
export function pageStarts(heights, capacity) {
    const starts = [0];
    let used = 0;
    heights.forEach((height, i) => {
        if (i && used + height > capacity) {
            starts.push(i);
            used = 0;
        }
        used += height;
    });
    return starts;
}
function pick(ctx, s) {
    ctx.select({ call: s.call, lat: s.lat, lon: s.lon, approx: "country", place: s.entity, needed: s });
}
function age(ms) {
    const m = Math.max(0, Math.floor(ms / 60000));
    return m < 1 ? "now" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h`;
}
function esc(s) {
    return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
//# sourceMappingURL=needed.js.map