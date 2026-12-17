import { morph } from "../dom.js";
import { bandColor } from "../bands.js";
import { HINT_RADIUS_KM, PATH_BANDS as BANDS, pathEvidence } from "../paths.js";
import { km } from "../astro.js";
import { daylight, ionosphere, sunElevation, verdict } from "../bandmodel.js";
const CONTINENTS = ["NA", "SA", "EU", "AF", "AS", "OC"];
const REFRESH_MS = 60_000;
/**
 * "Bands now": the one place for band-by-band information (last 15 min).
 * Where YOU are being heard is shown on the map (the "station hearing me"
 * lines) and in "My signal", not here.
 *  - Each cell: how many DX stations on that continent were heard strongly
 *    (a signal a modest station could work) by skimmers and spotters near
 *    you. Brighter = more.
 *  - The busiest band is highlighted and named in the summary line.
 *  - The last column is each band's verdict: "Heard now" when DX is being
 *    heard on it, otherwise what the ionosphere over your grid (KC2G's
 *    map: MUF and foF2) says: open near & far, open for DX, marginal,
 *    closed.
 * Uses the same evidence as the "Space weather" verdict, so they agree.
 * Refreshes once a minute.
 */
function ionoText(iono) {
    if (!iono?.muf)
        return "";
    return `<span title="From ${iono.from}">MUF <b>${iono.muf.toFixed(1)}</b>${iono.fof2 != null ? ` · foF2 <b>${iono.fof2.toFixed(1)}</b>` : ""} MHz</span><span class="muted"> · </span>`;
}
export class Openings {
    cfg;
    el;
    sum;
    body;
    last = 0;
    lastActive = "";
    lastIono = "";
    constructor(cfg) {
        this.cfg = cfg;
        this.el = document.createElement("section");
        this.el.className = "panel openings";
        this.el.innerHTML = `
      <h2 title="Numbers: DX stations on each continent heard strongly within about 500 miles of you in the last 15 minutes (brighter = more). Last column: Heard now when DX is being heard on the band; otherwise what the ionosphere over your grid (KC2G map) says.">Bands now <span class="muted">last 15 min</span></h2>
      <div class="osum"></div>
      <div class="orows"></div>
      <div class="olegend muted"><span>Counts = DX heard nearby · Green = heard · Blue = predicted · Amber = marginal</span></div>`;
        this.sum = this.el.querySelector(".osum");
        this.body = this.el.querySelector(".orows");
    }
    update(ctx) {
        const active = ctx.onAir?.band ?? "";
        const ionoKey = JSON.stringify(ionosphere(ctx.solar) ?? null) +
            (this.cfg.lat != null && this.cfg.lon != null ? daylight(sunElevation(ctx.now, this.cfg.lat, this.cfg.lon)) : "");
        if (ctx.now - this.last < REFRESH_MS && this.last && active === this.lastActive && ionoKey === this.lastIono)
            return;
        this.last = ctx.now;
        this.lastActive = active;
        this.lastIono = ionoKey;
        const ev = pathEvidence(ctx.spots, ctx.now, this.cfg.country).bands;
        const iono = ionosphere(ctx.solar);
        // Night unless we know where we are: then by the Sun's height here.
        const when = this.cfg.lat != null && this.cfg.lon != null ? daylight(sunElevation(ctx.now, this.cfg.lat, this.cfg.lon)) : "night";
        const dxOn = (b) => ev.get(b)?.dx.size ?? 0;
        const most = Math.max(0, ...BANDS.map(dxOn));
        const cellMax = Math.max(1, ...BANDS.flatMap((b) => CONTINENTS.map((c) => ev.get(b)?.dxBy.get(c)?.size ?? 0)));
        const open = BANDS.filter((b) => ev.has(b));
        const busiest = BANDS.filter((b) => most && dxOn(b) === most);
        const top = [...open].reverse().find((b) => b !== "6m") ?? open[open.length - 1];
        const label = (b) => b.replace("m", " m");
        morph(this.sum, ionoText(iono) + (!open.length
            ? `<span class="muted">Nothing heard nearby yet.</span>`
            : `${busiest.length ? `Most DX on <b>${busiest.map(label).join(", ")}</b>` : "No strong DX near you"}` +
                `<span class="muted"> · open up to ${label(top)}</span>`));
        // Bands that are closed (by the ionosphere over your grid) with nothing
        // heard are folded into one line, so the bands that matter get the room.
        const isClosed = (b) => !ev.has(b) && verdict(b, 0, iono, when)?.cls === "closed";
        const folded = BANDS.filter(isClosed);
        const shown = BANDS.filter((b) => !isClosed(b));
        morph(this.body, `
      <div class="orow head muted"><span></span>${CONTINENTS.map((c) => `<span>${c}</span>`).join("")}<span class="vh">outlook</span></div>
      ${shown.map((band) => {
            const e = ev.get(band);
            const cls = [!e ? "quiet" : "", active === band ? "cur" : "", busiest.includes(band) ? "best" : ""].filter(Boolean).join(" ");
            return `<div class="orow ${cls}" data-isolate="${band}" role="button" tabindex="0">
          <span class="chip" style="--c:${bandColor(band)}" title="${dxOn(band)} DX station${dxOn(band) === 1 ? "" : "s"} heard near you on ${band}">${band}</span>
          ${CONTINENTS.map((c) => {
                const n = e?.dxBy.get(c)?.size ?? 0;
                if (!n)
                    return `<span class="cell"></span>`;
                const tip = `${n} DX station${n === 1 ? "" : "s"} in ${c} heard strongly within ${km(HINT_RADIUS_KM)} of you`;
                // Brightness 25–100% with the count, relative to the busiest cell.
                const pct = Math.round(25 + 75 * Math.min(1, n / cellMax));
                return `<span class="cell dx${pct < 60 ? " lo" : ""}" style="--c:${bandColor(band)};--p:${pct}%" title="${tip} on ${band}">${n || ""}</span>`;
            }).join("")}
          ${(() => {
                const v = verdict(band, dxOn(band), iono, when);
                return v ? `<span class="verdict ${v.cls}" title="${v.tip}">${v.short === "Open for DX" ? "Predicted DX" : v.short}</span>` : `<span class="verdict"></span>`;
            })()}
        </div>`;
        }).join("")}
      ${folded.length ? `<div class="orow folded" title="Above the MUF over your grid and nothing heard: ground wave and line of sight only"><span class="muted">Closed:</span><span>${folded.map((b) => b.replace("m", "")).join(" ")} m</span></div>` : ""}`);
    }
}
//# sourceMappingURL=openings.js.map