import { morph } from "../dom.js";
import { bandColor } from "../bands.js";
import { hhmm } from "../astro.js";
/** Your most recent QSOs, from Wavelog. */
export class QSOPanel {
    cfg;
    el;
    list;
    constructor(cfg) {
        this.cfg = cfg;
        this.el = document.createElement("section");
        this.el.className = "panel qsos";
        this.el.innerHTML = `<h2>QSOs</h2><div class="list"></div>`;
        this.list = this.el.querySelector(".list");
    }
    update(ctx) {
        const wl = ctx.wavelog;
        const wlError = wl && !wl.ok && wl.error ? `<div class="wlerror" title="Settings › Plugins › Wavelog › Test shows details">Wavelog: ${esc(wl.error)}</div>` : "";
        if (!ctx.qsos.length) {
            morph(this.list, wlError + `<div class="muted hint">${this.cfg.wavelog
                ? wl?.ok ? "No QSOs in Wavelog yet." : wlError ? "" : "Connecting to Wavelog…"
                : "Turn on the Wavelog plugin in Settings (⚙ › Plugins) to show your latest QSOs here."}</div>`);
            return;
        }
        // Each QSO has a second row holding the location. Wide panels show the
        // location in its own column instead; narrow ones (the Wall / TV strip)
        // show it on the second row, where it has the full width.
        morph(this.list, `<table><tbody>${ctx.qsos.slice(0, 6).map((q) => {
            const where = esc(q.name || q.country || "");
            return `
      <tr class="q" title="${esc([q.name, q.country, q.grid, `via ${q.src}`].filter(Boolean).join(" · "))}">
        <td class="muted">${hhmm(new Date(q.t))}</td>
        <td class="call">${q.call}</td>
        <td>${q.b ? `<span class="chip" style="--c:${bandColor(q.b)}">${q.b}</span>` : ""}</td>
        <td>${q.m ?? ""}</td>
        <td class="num muted rst">${q.sent ?? ""}</td>
        <td class="num rst">${q.rcvd ?? ""}</td>
        <td class="muted name"><span>${where}</span></td>
      </tr>${where ? `<tr class="where"><td></td><td colspan="5"><span>${where}</span></td></tr>` : ""}`;
        }).join("")}</tbody></table>` + wlError);
        this.fit();
    }
    /** Hide QSOs that would be cut off at the bottom of the panel: whole rows or none. */
    fit() {
        const rows = [...this.list.querySelectorAll("tr.q")];
        rows.forEach((r) => r.style.display = "");
        rows.forEach((r) => r.nextElementSibling?.classList.contains("where") && (r.nextElementSibling.style.display = ""));
        const box = this.el.getBoundingClientRect();
        if (!this.el.isConnected || box.height === 0)
            return; // not on screen yet: nothing to measure
        const bottom = box.bottom - 4;
        for (let i = rows.length - 1; i > 0; i--) {
            const r = rows[i], w = r.nextElementSibling?.classList.contains("where") ? r.nextElementSibling : undefined;
            const end = (w && getComputedStyle(w).display !== "none" ? w : r).getBoundingClientRect().bottom;
            if (end <= bottom)
                break;
            r.style.display = "none";
            if (w)
                w.style.display = "none";
        }
    }
}
function esc(s) {
    return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
//# sourceMappingURL=qsos.js.map