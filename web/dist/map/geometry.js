import { bandColor } from "../bands.js";
import { greatCircle } from "../geo.js";
const MAX_ARCS = 1200;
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
export function buildGeometry(spots, now, maxAgeMin, arcs, home, activeBand) {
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
//# sourceMappingURL=geometry.js.map