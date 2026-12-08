import { morph } from "../dom.js";
import { bandColor } from "../bands.js";
import { HINT_RADIUS_KM, PATH_BANDS as BANDS, pathEvidence } from "../paths.js";
import { km } from "../astro.js";
const CONTINENTS = ["NA", "SA", "EU", "AF", "AS", "OC"];
const REFRESH_MS = 60_000;
/**
 * "Bands now": the one place for band-by-band information (last 15 min).
 *  - Each cell: how many DX stations on that continent were heard strongly
 *    (a signal a modest station could work) by skimmers and spotters near
 *    you. Brighter = more.
 *  - A dot in a cell: stations on that continent heard YOU on that band.
 *  - The busiest band is highlighted and named in the summary line.
 * Uses the same evidence as the "Space weather" verdict, so they agree.
 * Refreshes once a minute.
 */
export class Openings {
    cfg;
    el;
    sum;
    body;
    last = 0;
    lastActive = "";
    constructor(cfg) {
        this.cfg = cfg;
        this.el = document.createElement("section");
        this.el.className = "panel openings";
        this.el.innerHTML = `
      <h2>Bands now <span class="muted">last 15 min</span></h2>
      <div class="osum"></div>
      <div class="orows"></div>
      <div class="olegend muted"><span>number = DX stations heard near you · brighter = more</span><span><i class="you"></i>dot = they heard you</span></div>`;
        this.sum = this.el.querySelector(".osum");
        this.body = this.el.querySelector(".orows");
    }
    update(ctx) {
        const active = ctx.onAir?.band ?? "";
        if (ctx.now - this.last < REFRESH_MS && this.last && active === this.lastActive)
            return;
        this.last = ctx.now;
        this.lastActive = active;
        const ev = pathEvidence(ctx.spots, ctx.now, this.cfg.country).bands;
        const dxOn = (b) => ev.get(b)?.dx.size ?? 0;
        const most = Math.max(0, ...BANDS.map(dxOn));
        const cellMax = Math.max(1, ...BANDS.flatMap((b) => CONTINENTS.map((c) => ev.get(b)?.dxBy.get(c)?.size ?? 0)));
        const open = BANDS.filter((b) => ev.has(b));
        const busiest = BANDS.filter((b) => most && dxOn(b) === most);
        const youOn = BANDS.filter((b) => ev.get(b)?.you.size);
        const top = [...open].reverse().find((b) => b !== "6m") ?? open[open.length - 1];
        const label = (b) => b.replace("m", " m");
        morph(this.sum, !open.length
            ? `<span class="muted">Nothing heard from your area in the last 15 minutes.</span>`
            : `${busiest.length ? `Most DX on <b>${busiest.map(label).join(", ")}</b>` : "No strong DX near you"}` +
                `<span class="muted"> · open up to ${label(top)}${youOn.length ? ` · you were heard on ${youOn.map((b) => b.replace("m", "")).join(", ")} m` : ""}</span>`);
        morph(this.body, `
      <div class="orow head muted"><span></span>${CONTINENTS.map((c) => `<span>${c}</span>`).join("")}</div>
      ${BANDS.map((band) => {
            const e = ev.get(band);
            const cls = [!e ? "quiet" : "", active === band ? "cur" : "", busiest.includes(band) ? "best" : ""].filter(Boolean).join(" ");
            return `<div class="orow ${cls}">
          <span class="chip" style="--c:${bandColor(band)}" title="${dxOn(band)} DX station${dxOn(band) === 1 ? "" : "s"} heard near you on ${band}">${band}</span>
          ${CONTINENTS.map((c) => {
                const n = e?.dxBy.get(c)?.size ?? 0;
                const heard = e?.you.get(c)?.size ?? 0;
                if (!n && !heard)
                    return `<span class="cell"></span>`;
                const tip = [n ? `${n} DX station${n === 1 ? "" : "s"} in ${c} heard strongly within ${km(HINT_RADIUS_KM)} of you` : "",
                    heard ? `${heard} station${heard === 1 ? "" : "s"} in ${c} heard you` : ""].filter(Boolean).join("; ");
                // Brightness 25–100% with the count, relative to the busiest cell.
                const pct = n ? Math.round(25 + 75 * Math.min(1, n / cellMax)) : 0;
                return `<span class="cell${n ? " dx" : ""}${n && pct < 60 ? " lo" : ""}${heard ? " you" : ""}" style="--c:${bandColor(band)};--p:${pct}%" title="${tip} on ${band}">${n || ""}</span>`;
            }).join("")}
        </div>`;
        }).join("")}`);
    }
}
//# sourceMappingURL=openings.js.map