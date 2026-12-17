import { bandColor } from "../bands.js";
import { greatCircle, moonPosition, nightImage, sunPosition, twilightImage } from "../geo.js";
import { loadCountries, loadWorld } from "../world.js";
/**
 * Classic wall-map look: QTHClock's own pastel palette (not copied from any
 * commercial map). Index = Natural Earth's MAPCOLOR7, chosen so neighbouring
 * countries differ; 0 = unknown.
 */
const CLASSIC = {
    countries: ["#e8dcc0", "#f2d48a", "#e9a77f", "#b5d18c", "#eeb0c4", "#c2b0e3", "#f5e9a6", "#9fd0c2"],
    land: "#e8dcc0",
    sea: "#8fc3e3",
    stripe: "rgba(255,255,255,0.13)",
    grid: "rgba(20,60,100,0.16)",
    coast: "rgba(25,65,105,0.65)",
    border: "rgba(70,50,30,0.6)",
    state: "rgba(70,50,30,0.25)",
    night: [6, 18, 52],
    twilight: [0.1, 0.19, 0.28, 0.36],
};
/** Height of the Classic map's hour ruler (two rows). */
function rulerHeight(f) {
    return Math.round(14 * f) * 2 + 2;
}
/** Military time-zone letters for nominal zones −12…+12 (J is skipped). */
const ZONE_LETTERS = "YXWVUTSRQPON" + "Z" + "ABCDEFGHIKLM";
const MAX_ARCS = 1200;
export const MAX_ZOOM_STEPS = 4;
/**
 * The map always spans all 360° of longitude across the panel. How much
 * latitude shows depends on the panel's shape: a wide, short panel shows
 * about 70°N to 40°S (everywhere you'll realistically spot), a taller one
 * shows more, up to pole to pole. Only if the panel is extremely wide does
 * the map stop filling the width, rather than cropping more than that.
 */
/**
 * The part of the world that must always be on screen at zoom 0: from the
 * north of Greenland and Svalbard (84°N) all the way to the South Pole
 * (Antarctic bases, including the Pole station itself).
 */
const NORTH = 84, SOUTH = -90, MIN_LAT_SPAN = NORTH - SOUTH;
/**
 * Degrees of the Pacific repeated at each side of the map, so Fiji, Tonga,
 * Kiribati, the Aleutians and Chukotka, which straddle the 180° line at the
 * map's edge, always appear whole on at least one side. Wide panels repeat
 * more (the map is sized to fit pole to pole).
 */
const OVERLAP = 12;
/** Never repeat more than this much (very wide, short panels crop the far south instead). */
const MAX_OVERLAP = 90;
/** What the map draws: a line from my QTH to each station hearing me, and a dot where it is. */
// Great-circle lines are the same every redraw for a station that hasn't
// moved: work each out once (the trig adds up with thousands of spots).
const arcCache = new Map();
export function arcTo(home, lat, lon) {
    const key = `${home.lat},${home.lon}|${lat},${lon}`;
    let a = arcCache.get(key);
    if (!a) {
        // Evict only the oldest path so other stations stay warm.
        if (arcCache.size >= 5000)
            arcCache.delete(arcCache.keys().next().value);
        a = greatCircle(home.lat, home.lon, lat, lon, 32);
        arcCache.set(key, a);
    }
    return a;
}
// Group by colour and (rounded) brightness: one canvas call per group
// instead of one per line or dot, which is what made redraws slow.
export function groupByStyle(items) {
    const m = new Map();
    for (const it of items) {
        const op = Math.round(it.op * 10) / 10;
        const key = it.color + "|" + op;
        let g = m.get(key);
        if (!g)
            m.set(key, (g = { color: it.color, op, items: [] }));
        g.items.push(it);
    }
    return [...m.values()];
}
function buildGeometry(spots, now, maxAgeMin, arcs, home, activeBand) {
    const span = maxAgeMin * 60_000;
    const lines = new Map(); // one line per station and band
    const dots = new Map();
    for (const s of spots) {
        if (s.rel !== "me")
            continue;
        // Fade with age; bands you're not on fade into the background.
        const op = Math.max(0.25, 1 - (now - s.t) / span) * (activeBand && s.b !== activeBand ? 0.22 : 1);
        const color = bandColor(s.b);
        const far = { call: s.de, lat: s.dela, lon: s.delo, grid: s.deg };
        if (far.lat == null || far.lon == null)
            continue;
        if (!dots.has(far.call))
            dots.set(far.call, { lon: far.lon, lat: far.lat, color, op, call: far.call, grid: far.grid, spot: s });
        const key = far.call + "|" + s.b;
        const prev = lines.get(key);
        if (arcs && home && (prev || lines.size < MAX_ARCS) && (!prev || prev.op < op * 0.8)) {
            lines.set(key, { coords: arcTo(home, far.lat, far.lon), color, op: op * 0.8 });
        }
    }
    return { lines: [...lines.values()], dots: [...dots.values()] };
}
/**
 * The world map: a flat (equirectangular) projection like HamClock's, drawn
 * on a canvas. At zoom 0 the whole world always fits once, whatever the
 * screen shape. Coastlines/borders are drawn to an off-screen layer only when
 * the view changes; spots are drawn on top each second.
 */
export class WorldMap {
    cfg;
    settings;
    el;
    canvas;
    base = document.createElement("canvas");
    baseKey = "";
    world;
    hit = [];
    night;
    countries;
    countriesAsked = 0; // when we last asked the server for them
    select;
    constructor(el, cfg, settings) {
        this.cfg = cfg;
        this.settings = settings;
        this.el = el;
        this.canvas = document.createElement("canvas");
        el.append(this.canvas);
        // The server builds the outlines on first start (a few seconds to
        // download); keep asking until they're ready, then redraw.
        const note = document.createElement("div");
        note.className = "map-note muted";
        const tryLoad = (attempt) => {
            loadWorld().then((w) => {
                if (w) {
                    this.world = w;
                    this.baseKey = "";
                    note.remove();
                    return;
                }
                if (attempt === 1) {
                    note.textContent = "Map outlines are still downloading on the QTHClock server · showing grid";
                    el.append(note);
                }
                setTimeout(() => tryLoad(attempt + 1), Math.min(60_000, 5_000 * attempt));
            });
        };
        tryLoad(0);
        this.canvas.addEventListener("click", (e) => {
            const r = this.canvas.getBoundingClientRect();
            const x = e.clientX - r.left, y = e.clientY - r.top;
            let best, bd = 16 * 16;
            for (const h of this.hit) {
                const dd = (h.x - x) ** 2 + (h.y - y) ** 2;
                if (dd < bd) {
                    bd = dd;
                    best = h.d;
                }
            }
            if (best)
                this.select?.({ call: best.call, lat: best.lat, lon: best.lon, grid: best.grid, spot: best.spot, reason: "manual" });
        });
    }
    /** Projection for the current panel size and zoom setting. */
    /** `top`: pixels at the top kept clear (the Classic map's hour ruler). */
    projection(w, h, view, top = 0) {
        const mh = Math.max(1, h - top); // height the map itself gets
        // Pixels per degree at zoom 0: the whole world plus the repeated edges
        // across, and at least NORTH…SOUTH down.
        let fit = Math.min(w / (360 + 2 * OVERLAP), mh / MIN_LAT_SPAN);
        if (w / 2 / fit > 180 + MAX_OVERLAP)
            fit = w / (360 + 2 * MAX_OVERLAP);
        const k = fit * 2 ** view.zoom;
        const zoomed = view.zoom > 0 && view.center === "home" && this.cfg.lat != null && this.cfg.lon != null;
        const cLon = zoomed ? this.cfg.lon : 0;
        const halfH = mh / 2 / k;
        // Centre on the must-show band; spare room is shared above and below.
        // If the band doesn't fit (very wide, short panels), keep the north and
        // let the far south go.
        let cLat = zoomed ? this.cfg.lat : 2 * halfH >= MIN_LAT_SPAN ? (NORTH + SOUTH) / 2 : NORTH - halfH;
        cLat = Math.min(90 - halfH, Math.max(-90 + halfH, cLat)); // don't scroll past the poles
        if (halfH >= 90)
            cLat = 0;
        const lonHalf = Math.min(w / 2 / k, 180 + MAX_OVERLAP); // longitude from centre to edge
        const X = (lon) => w / 2 + (lon - cLon) * k; // no wrapping
        const rel = (lon) => ((((lon - cLon) % 360) + 540) % 360) - 180;
        const Xw = (lon) => w / 2 + rel(lon) * k; // wrapped around the centre
        const Y = (lat) => top + mh / 2 + (cLat - lat) * k;
        // For markers: kept at least `pad` px inside the map, so a station placed
        // at a pole (Antarctica's country position is the South Pole) or right
        // at the edge still shows its marker and call in full.
        const Ym = (lat, pad) => Math.min(Math.min(h, Y(-90)) - pad, Math.max(Math.max(top, Y(90)) + pad, Y(lat)));
        const wraps = cLon !== 0 || lonHalf > 180; // the world appears more than once across
        return {
            k, cLon, X, Xw, Y, Ym, rel, top,
            left: w / 2 - lonHalf * k, right: w / 2 + lonHalf * k,
            /** Whole-world copies to draw for base layers (degrees). */
            shifts: wraps ? [-360, 0, 360] : [0],
            /** Pixel offsets for repeated markers: only when the edges repeat at zoom 0. */
            copies: lonHalf > 180 ? [0, -360 * k, 360 * k] : [0],
            /** How far (degrees) the repeated edge reaches past ±180 from centre. */
            over: Math.max(0, lonHalf - 180),
        };
    }
    drawBase(w, h, dpr, s, P) {
        const classic = s.map.style === "classic" || s.theme === "classic";
        const key = `${w}x${h}@${dpr}|${s.map.zoom}|${s.map.center}|${s.theme}|${this.world ? 1 : 0}|${classic ? "c" + (this.countries ? 1 : 0) : ""}|${P.top}`;
        if (key === this.baseKey)
            return;
        this.baseKey = key;
        this.base.width = w * dpr;
        this.base.height = h * dpr;
        const c = this.base.getContext("2d");
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        const css = getComputedStyle(document.documentElement);
        const v0 = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
        // The Classic style swaps the theme's map colours for its own.
        const classicVar = {
            "--map-sea": CLASSIC.sea, "--map-grid": CLASSIC.grid, "--map-land": CLASSIC.land,
            "--map-state": CLASSIC.state, "--map-border": CLASSIC.border, "--map-coast": CLASSIC.coast,
        };
        const v = (name, fallback) => (classic && classicVar[name]) || v0(name, fallback);
        c.fillStyle = v("--map-sea", "#0b1622");
        c.fillRect(Math.max(0, P.left), Math.max(0, P.Y(90)), Math.min(w, P.right) - Math.max(0, P.left), Math.min(h, P.Y(-90)) - Math.max(0, P.Y(90)));
        if (classic) {
            // Nominal time zones as faint stripes on the oceans (land covers them).
            c.fillStyle = CLASSIC.stripe;
            for (let n = -11; n <= 11; n += 2) {
                for (const shift of P.shifts) {
                    const x0 = P.X(n * 15 - 7.5 + shift), x1 = P.X(n * 15 + 7.5 + shift);
                    if (x1 < 0 || x0 > w)
                        continue;
                    c.fillRect(x0, P.Y(90), x1 - x0, 180 * P.k);
                }
            }
        }
        // Graticule every 30°, under the land.
        c.strokeStyle = v("--map-grid", "rgba(255,255,255,0.05)");
        c.lineWidth = 1;
        c.beginPath();
        for (const shift of P.shifts)
            for (let lon = -180; lon < 180; lon += 30) {
                c.moveTo(P.X(lon + shift), P.Y(90));
                c.lineTo(P.X(lon + shift), P.Y(-90));
            }
        for (let lat = -60; lat <= 60; lat += 30) {
            c.moveTo(0, P.Y(lat));
            c.lineTo(w, P.Y(lat));
        }
        c.stroke();
        const world = this.world;
        if (!world)
            return;
        // Each shape is drawn shifted by ±360° too when the view is centred off
        // Greenwich or the edges repeat, so nothing is cut at the edge of the map.
        const shifts = P.shifts;
        const trace = (pts, shift, close) => {
            c.moveTo(P.X(pts[0] + shift), P.Y(pts[1]));
            for (let i = 2; i < pts.length; i += 2)
                c.lineTo(P.X(pts[i] + shift), P.Y(pts[i + 1]));
            if (close)
                c.closePath();
        };
        const fillPolys = (polys, color) => {
            c.fillStyle = color;
            for (const shift of shifts) {
                c.beginPath();
                for (const poly of polys)
                    for (const ring of poly)
                        trace(ring, shift, true);
                c.fill("evenodd");
            }
        };
        const strokePolys = (polys, color, width) => {
            c.strokeStyle = color;
            c.lineWidth = width;
            for (const shift of shifts) {
                c.beginPath();
                for (const poly of polys)
                    for (const ring of poly)
                        trace(ring, shift, true);
                c.stroke();
            }
        };
        const strokeLines = (lines, color, width) => {
            c.strokeStyle = color;
            c.lineWidth = width;
            for (const shift of shifts) {
                c.beginPath();
                for (const l of lines)
                    trace(l, shift, false);
                c.stroke();
            }
        };
        c.lineJoin = "round";
        c.lineCap = "round";
        // Line weights grow gently with zoom so detail stays crisp.
        const lw = Math.max(0.6, Math.min(1.6, 0.55 + P.k / 12));
        fillPolys(world.land, v("--map-land", "#1f3247"));
        if (classic && this.countries) {
            // One fill per colour: seven canvas calls for the whole world.
            const byColor = new Map();
            for (const k of this.countries) {
                const list = byColor.get(k.c) ?? [];
                list.push(...k.polys);
                byColor.set(k.c, list);
            }
            for (const [ci, polys] of byColor)
                fillPolys(polys, CLASSIC.countries[ci] ?? CLASSIC.land);
        }
        fillPolys(world.lakes, v("--map-sea", "#0b1826"));
        strokeLines(world.states, v("--map-state", "rgba(150,190,230,0.16)"), lw * 0.6);
        strokeLines(world.borders, v("--map-border", "rgba(150,190,230,0.32)"), lw * 0.85);
        strokePolys(world.lakes, v("--map-coast", "rgba(150,190,230,0.45)"), lw * 0.7);
        strokePolys(world.land, v("--map-coast", "rgba(150,190,230,0.45)"), lw);
    }
    update(ctx) {
        this.select = ctx.select;
        const s = this.settings();
        const dpr = window.devicePixelRatio || 1;
        const w = this.el.clientWidth, h = this.el.clientHeight;
        if (!w || !h)
            return;
        if (this.canvas.width !== w * dpr || this.canvas.height !== h * dpr) {
            this.canvas.width = w * dpr;
            this.canvas.height = h * dpr;
        }
        const classic = s.map.style === "classic" || s.theme === "classic";
        if (classic && !this.countries && this.world && ctx.now - this.countriesAsked > 60_000) {
            this.countriesAsked = ctx.now;
            loadCountries().then((k) => { if (k) {
                this.countries = k;
                this.baseKey = "";
            } });
        }
        this.el.parentElement?.classList.toggle("classic-map", classic);
        // Lines and dots grow with screen size, the text-size setting and zoom.
        const f = Math.min(2.2, Math.max(1, w / 1600)) * Math.max(0.8, s.scale) * (1 + 0.15 * s.map.zoom);
        // The Classic map's hour ruler gets its own strip; the map starts below it.
        const P = this.projection(w, h, s.map, classic ? rulerHeight(f) : 0);
        this.drawBase(w, h, dpr, s, P);
        const c = this.canvas.getContext("2d");
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.clearRect(0, 0, this.canvas.width, this.canvas.height);
        c.drawImage(this.base, 0, 0);
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        c.save();
        c.beginPath();
        c.rect(Math.max(0, P.left), 0, Math.min(w, P.right) - Math.max(0, P.left), h);
        c.clip();
        const css = getComputedStyle(document.documentElement);
        const accent = css.getPropertyValue("--accent").trim() || "#4dabf7";
        const text = css.getPropertyValue("--text").trim() || "#fff";
        let shiftX = 0; // pixel offset of the copy being drawn (see P.copies)
        const font = `600 ${Math.round(11 * f)}px system-ui, sans-serif`;
        const lh = 12 * f; // label height
        let taken = []; // labels and markers already on the map (this copy)
        const hits = (b) => taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]);
        /**
         * Where a label beside a marker at (x, y) can go without covering
         * another label or marker: right, left, then above/below on either side.
         * Undefined if nowhere is free (the marker still shows).
         */
        const spot = (t, x, y, gap) => {
            c.font = font;
            const tw = c.measureText(t).width;
            const tries = [
                [x + gap, y], [x - gap - tw, y],
                [x + gap * 0.6, y - lh], [x + gap * 0.6, y + lh],
                [x - gap * 0.6 - tw, y - lh], [x - gap * 0.6 - tw, y + lh],
                // Further out, for crowded spots.
                [x + gap * 0.4, y - 2 * lh], [x + gap * 0.4, y + 2 * lh],
                [x - gap * 0.4 - tw, y - 2 * lh], [x - gap * 0.4 - tw, y + 2 * lh],
            ];
            for (const [lx, ly] of tries) {
                if (lx + shiftX < 2 || lx + shiftX + tw > w - 3 || ly - lh / 2 < P.top || ly + lh / 2 > h)
                    continue;
                const b = [lx - 1, ly - lh / 2, lx + tw + 1, ly + lh / 2];
                if (!hits(b)) {
                    taken.push(b);
                    return [lx, ly];
                }
            }
            return undefined;
        };
        const write = (t, lx, ly) => {
            c.font = font;
            c.textBaseline = "middle";
            c.lineWidth = 3;
            c.strokeStyle = "rgba(0,0,0,0.65)";
            c.strokeText(t, lx, ly);
            c.fillStyle = text;
            c.fillText(t, lx, ly);
        };
        // A label beside a marker, placed clear of the others; skipped if crowded.
        const label = (t, x, y, gap) => {
            const at = spot(t, x, y, gap);
            if (at)
                write(t, at[0], at[1]);
        };
        if (s.show.grayline) {
            // Smooth gray line: recomputed once a minute, scaled onto the map.
            const nightKey = s.theme + (classic ? "|classic" : "");
            if (!this.night || ctx.now - this.night.at > 60_000 || this.night.theme !== nightKey) {
                const css = getComputedStyle(document.documentElement);
                const alpha = Number(css.getPropertyValue("--map-night-alpha")) || 0.5;
                const img = classic ? twilightImage(new Date(ctx.now), CLASSIC.night, CLASSIC.twilight) : nightImage(new Date(ctx.now), alpha);
                this.night = { img, at: ctx.now, theme: nightKey };
            }
            c.imageSmoothingEnabled = true;
            c.imageSmoothingQuality = "high";
            for (const shift of P.shifts) {
                c.drawImage(this.night.img, P.X(-180 + shift), P.Y(90), 360 * P.k, 180 * P.k);
            }
        }
        const home = this.cfg.lat != null && this.cfg.lon != null ? { lat: this.cfg.lat, lon: this.cfg.lon } : undefined;
        const g = buildGeometry(ctx.spots, ctx.now, s.maxAgeMin, s.show.arcs, home, ctx.active?.band);
        this.hit = [];
        const lineGroups = groupByStyle(g.lines);
        const dotGroups = groupByStyle(g.dots);
        // The map is drawn once, then again shifted a world-width left and right
        // when its edges repeat (see OVERLAP). The extra copies only draw what
        // lands in the repeated strips, so they cost little.
        for (const off of P.copies) {
            // Markers: only those inside the repeated strip get a second copy.
            const keep = (lon) => off === 0 || Math.abs(P.rel(lon)) >= 180 - P.over - 1;
            // Lines: any that come near the strip, so they join up across the edge.
            const keepLine = (coords) => off === 0 || coords.some(([lo]) => Math.abs(P.rel(lo)) > 180 - P.over - 25);
            // No clipping to the repeated strip: a copy only reaches the screen
            // inside its strip anyway (everything else lands off the edge), and
            // its call-sign labels must be free to run past the strip, or a
            // station at the left edge shows its marker but not its call.
            c.save();
            c.translate(off, 0);
            shiftX = off;
            taken = [];
            // Adds a line to the current path (callers stroke many at once).
            const trace = (coords) => {
                if (!keepLine(coords))
                    return;
                coords.forEach(([lo, la], i) => {
                    const prev = i ? P.rel(coords[i - 1][0]) : P.rel(lo);
                    if (i === 0 || Math.abs(P.rel(lo) - prev) > 180)
                        c.moveTo(P.Xw(lo), P.Y(la));
                    else
                        c.lineTo(P.Xw(lo), P.Y(la));
                });
            };
            const path = (coords) => {
                c.beginPath();
                trace(coords);
                c.stroke();
            };
            c.lineCap = "round";
            if (classic && g.lines.length) {
                // A soft dark edge keeps band colours readable on the pale map.
                c.strokeStyle = "rgba(0,20,40,0.16)";
                c.lineWidth = 2.2 * f;
                c.globalAlpha = 1;
                c.beginPath();
                for (const l of g.lines)
                    trace(l.coords);
                c.stroke();
            }
            c.lineWidth = 1.05 * f;
            for (const grp of lineGroups) {
                c.strokeStyle = grp.color;
                c.globalAlpha = grp.op;
                c.beginPath();
                for (const l of grp.items)
                    trace(l.coords);
                c.stroke();
            }
            // A fine dashed line to a station you clicked.
            if (ctx.dx?.reason === "manual" && home && ctx.dx.lat != null && ctx.dx.lon != null) {
                c.globalAlpha = 0.85;
                c.strokeStyle = accent;
                c.lineWidth = 1.4 * f;
                c.setLineDash([5 * f, 4 * f]);
                path(greatCircle(home.lat, home.lon, ctx.dx.lat, ctx.dx.lon, 64));
                c.setLineDash([]);
            }
            const r = 3.5 * f;
            c.strokeStyle = "rgba(0,0,0,0.6)";
            c.lineWidth = 0.8;
            for (const grp of dotGroups) {
                c.globalAlpha = grp.op;
                c.fillStyle = grp.color;
                c.beginPath();
                for (const d of grp.items) {
                    if (!keep(d.lon))
                        continue;
                    const x = P.Xw(d.lon), y = P.Ym(d.lat, 5 * f);
                    if (x + off >= 0 && x + off <= w)
                        this.hit.push({ x: x + off, y, d });
                    c.moveTo(x + r, y);
                    c.arc(x, y, r, 0, Math.PI * 2);
                }
                c.fill();
                c.stroke();
            }
            c.globalAlpha = 1;
            // DXCC you still need (DX Hunter): a gold diamond with the call, so a
            // glance at the map shows where the new ones are.
            // The DX station's call gets first pick of where to go.
            let dxAt, dxText = "";
            if (ctx.dx && ctx.dx.lat != null && ctx.dx.lon != null && keep(ctx.dx.lon)) {
                const x = P.Xw(ctx.dx.lon), y = P.Ym(ctx.dx.lat, 12 * f), rr = 10 * f;
                taken.push([x - rr, y - rr, x + rr, y + rr]);
                dxText = (ctx.dx.approx ? "≈ " : "") + ctx.dx.call;
                dxAt = spot(dxText, x, y, 12 * f);
            }
            if (s.show.needed) {
                const gold = css.getPropertyValue("--fair").trim() || "#ffd43b";
                // Stations close together on screen share one marker, labelled
                // with the first call and how many more ("J73AB +2"), so a busy
                // corner of the map (the Caribbean, Europe) stays readable.
                const seen = new Set();
                const groups = [];
                const near = 11 * f;
                for (const n of ctx.dxhunter?.spots ?? []) {
                    if (n.lat == null || n.lon == null || seen.has(n.call) || !keep(n.lon))
                        continue;
                    seen.add(n.call);
                    const x = P.Xw(n.lon), y = P.Ym(n.lat, 9 * f);
                    const g = groups.find((g) => Math.abs(g.x - x) < near && Math.abs(g.y - y) < near);
                    if (g)
                        g.calls.push(n.call);
                    else
                        groups.push({ x, y, calls: [n.call] });
                }
                const r = 5.5 * f;
                for (const g of groups) {
                    const { x, y } = g;
                    c.beginPath();
                    c.moveTo(x, y - r);
                    c.lineTo(x + r, y);
                    c.lineTo(x, y + r);
                    c.lineTo(x - r, y);
                    c.closePath();
                    c.fillStyle = gold;
                    c.globalAlpha = 0.9;
                    c.fill();
                    c.strokeStyle = "rgba(0,0,0,0.7)";
                    c.lineWidth = 1 * f;
                    c.stroke();
                    c.globalAlpha = 1;
                    taken.push([x - r, y - r, x + r, y + r]);
                }
                // Labels after all the markers, so none covers a diamond.
                for (const g of groups) {
                    // The DX station's call is already on its reticle: name the others.
                    const calls = g.calls.filter((c) => c !== ctx.dx?.call);
                    if (calls.length)
                        label(calls[0] + (calls.length > 1 ? ` +${calls.length - 1}` : ""), g.x, g.y, r + 4 * f);
                }
            }
            // The DX station (last QSO or clicked): a small reticle with its call,
            // in the theme's accent colour.
            if (ctx.dx && ctx.dx.lat != null && ctx.dx.lon != null && keep(ctx.dx.lon)) { // unknown location: not on the map
                const x = P.Xw(ctx.dx.lon), y = P.Ym(ctx.dx.lat, 12 * f);
                const r = 5 * f;
                c.strokeStyle = accent;
                c.lineWidth = 1.3 * f;
                c.beginPath();
                c.arc(x, y, r, 0, Math.PI * 2);
                c.stroke();
                c.beginPath();
                for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                    c.moveTo(x + dx * (r + 2 * f), y + dy * (r + 2 * f));
                    c.lineTo(x + dx * (r + 5 * f), y + dy * (r + 5 * f));
                }
                c.stroke();
                if (ctx.dx.approx) {
                    // Only a state / country centre: a dashed ring says "somewhere around here".
                    c.setLineDash([3 * f, 3 * f]);
                    c.beginPath();
                    c.arc(x, y, r * 4.5, 0, Math.PI * 2);
                    c.stroke();
                    c.setLineDash([]);
                }
                if (dxAt)
                    write(dxText, dxAt[0], dxAt[1]);
            }
            if (classic)
                this.drawSky(c, P, ctx.now, f, label, keep);
            // Home: a small dot with a soft halo.
            if (home && keep(home.lon)) {
                const x = P.Xw(home.lon), y = P.Ym(home.lat, 8 * f);
                c.fillStyle = accent;
                c.globalAlpha = 0.25;
                c.beginPath();
                c.arc(x, y, 7 * f, 0, Math.PI * 2);
                c.fill();
                c.globalAlpha = 1;
                c.fillStyle = text;
                c.beginPath();
                c.arc(x, y, 3 * f, 0, Math.PI * 2);
                c.fill();
            }
            c.restore();
        }
        c.restore();
        if (classic)
            this.drawRuler(c, P, w, ctx.now, f);
        else
            this.el.parentElement?.style.removeProperty("--ruler-h");
    }
    /** Sun and Moon where each is overhead; the Moon drawn in its current phase. */
    drawSky(c, P, now, f, label, keep) {
        const date = new Date(now);
        const sun = sunPosition(date);
        const moon = moonPosition(date);
        let x = P.Xw(sun.lon), y = P.Y(sun.lat), r = 7 * f;
        if (keep(sun.lon)) {
            c.strokeStyle = "#b07800";
            c.lineWidth = 1.4 * f;
            c.beginPath();
            for (let i = 0; i < 12; i++) {
                const a = (i * Math.PI) / 6;
                c.moveTo(x + Math.cos(a) * r * 1.35, y + Math.sin(a) * r * 1.35);
                c.lineTo(x + Math.cos(a) * r * 1.85, y + Math.sin(a) * r * 1.85);
            }
            c.stroke();
            c.fillStyle = "#ffd23f";
            c.beginPath();
            c.arc(x, y, r, 0, Math.PI * 2);
            c.fill();
            c.stroke();
        }
        if (!keep(moon.lon))
            return;
        x = P.Xw(moon.lon);
        y = P.Y(moon.lat);
        r = 7 * f;
        c.fillStyle = "#3a4256";
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
        // Lit part: the half facing the Sun, plus or minus the terminator ellipse.
        const waxing = moon.phase < 180, p = (waxing ? moon.phase : 360 - moon.phase) * Math.PI / 180;
        c.save();
        c.translate(x, y);
        if (!waxing)
            c.scale(-1, 1); // waning: lit on the left (as seen from the north)
        c.fillStyle = "#f6f2e2";
        c.beginPath();
        c.arc(0, 0, r, -Math.PI / 2, Math.PI / 2);
        const rx = Math.abs(Math.cos(p)) * r;
        if (Math.cos(p) > 0)
            c.ellipse(0, 0, rx, r, 0, Math.PI / 2, -Math.PI / 2, true);
        else
            c.ellipse(0, 0, rx, r, 0, Math.PI / 2, (3 * Math.PI) / 2, false);
        c.fill();
        c.restore();
        c.strokeStyle = "rgba(0,0,0,0.55)";
        c.lineWidth = 0.8 * f;
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.stroke();
        label(`${moon.name} · ${Math.round(moon.lit * 100)}%`, x, y, r + 5 * f);
    }
    /**
     * Across the top: the local hour in each nominal time zone (one per 15° of
     * longitude) and its letter (Z at Greenwich). The zone where it's noon is
     * gold, midnight is pale blue.
     */
    drawRuler(c, P, w, now, f) {
        const rh = rulerHeight(f), rowH = (rh - 2) / 2;
        this.el.parentElement?.style.setProperty("--ruler-h", `${rh}px`);
        const left = Math.max(0, P.left), right = Math.min(w, P.right);
        c.fillStyle = "rgba(8,26,52,0.82)";
        c.fillRect(left, 0, right - left, rh);
        const utc = new Date(now).getUTCHours();
        c.textAlign = "center";
        c.textBaseline = "middle";
        for (const off of P.copies)
            for (let n = -12; n <= 12; n++) {
                // Zones ±12 are half zones either side of the date line.
                const lo = n === -12 ? -180 : n * 15 - 7.5, hi = n === 12 ? 180 : n * 15 + 7.5;
                const x0 = P.Xw(lo) + off, x1 = x0 + (hi - lo) * P.k, xc = (x0 + x1) / 2;
                if (x1 < left - 40 || x0 > right + 40)
                    continue;
                const hour = (utc + n + 48) % 24;
                if (hour === 12 || hour === 0) {
                    c.fillStyle = hour === 12 ? "rgba(255,210,63,0.9)" : "rgba(170,210,255,0.55)";
                    c.fillRect(x0, 0, x1 - x0, rowH);
                }
                c.fillStyle = hour === 12 ? "#2a1d00" : hour === 0 ? "#06182f" : "#e9f2ff";
                c.font = `700 ${Math.round(11 * f)}px system-ui, sans-serif`;
                if (x1 - x0 > 12 * f)
                    c.fillText(String(hour), xc, rowH / 2 + 1);
                c.fillStyle = "rgba(233,242,255,0.7)";
                c.font = `600 ${Math.round(9.5 * f)}px system-ui, sans-serif`;
                if (x1 - x0 > 9 * f)
                    c.fillText(ZONE_LETTERS[n + 12], xc, rowH * 1.5 + 2);
                c.fillStyle = "rgba(233,242,255,0.22)";
                c.fillRect(Math.round(x0), 0, 1, rh);
            }
        c.textAlign = "start";
    }
}
//# sourceMappingURL=map.js.map