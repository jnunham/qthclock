import { morph } from "../dom.js";
import { bandColor } from "../bands.js";
import { HINT_RADIUS_KM, PATH_BANDS as BANDS, pathEvidence } from "../paths.js";
import { km } from "../astro.js";
const CONTINENTS = ["NA", "SA", "EU", "AF", "AS", "OC"];
const REFRESH_MS = 60_000;
/**
 * "Band openings": for each band and continent, is there a path from YOUR
 * QTH right now?
 *  - solid cell with a number: stations on that continent heard YOU
 *    (PSK Reporter / RBN) in the last 15 minutes. Direct evidence.
 *  - outlined cell: skimmers or cluster spotters within ~500 miles of you
 *    heard stations there with a signal a modest station could work.
 *    A hint, not proof.
 * Refreshes once a minute.
 */
export class Openings {
    cfg;
    el;
    body;
    last = 0;
    lastActive = "";
    constructor(cfg) {
        this.cfg = cfg;
        this.el = document.createElement("section");
        this.el.className = "panel openings";
        this.el.innerHTML = `
      <h2>Band openings <span class="muted">last 15 min</span></h2>
      <div class="orows"></div>
      <div class="olegend muted"><span><i class="you"></i>heard you</span><span><i class="hint"></i>strong signals heard within ${km(HINT_RADIUS_KM)} of you</span></div>`;
        this.body = this.el.querySelector(".orows");
    }
    update(ctx) {
        const active = ctx.onAir?.band ?? "";
        if (ctx.now - this.last < REFRESH_MS && this.last && active === this.lastActive)
            return;
        this.last = ctx.now;
        this.lastActive = active;
        const ev = pathEvidence(ctx.spots, ctx.now, this.cfg.country).bands;
        morph(this.body, `
      <div class="orow head muted"><span></span>${CONTINENTS.map((c) => `<span>${c}</span>`).join("")}</div>
      ${BANDS.map((band) => {
            const e = ev.get(band), y = e?.you.size ? e.you : undefined, h = e?.hint.size ? e.hint : undefined;
            const cur = active === band ? " cur" : "";
            return `<div class="orow${y || h ? "" : " quiet"}${cur}">
          <span class="chip" style="--c:${bandColor(band)}">${band}</span>
          ${CONTINENTS.map((c) => {
                const n = y?.get(c)?.size ?? 0;
                if (n)
                    return `<span class="cell you" style="--c:${bandColor(band)}" title="${n} station${n > 1 ? "s" : ""} in ${c} heard you on ${band}">${n}</span>`;
                if (h?.has(c))
                    return `<span class="cell hint" style="--c:${bandColor(band)}" title="Stations within ${km(HINT_RADIUS_KM)} of you heard strong signals from ${c} on ${band}"></span>`;
                return `<span class="cell"></span>`;
            }).join("")}
        </div>`;
        }).join("")}`);
    }
}
//# sourceMappingURL=openings.js.map