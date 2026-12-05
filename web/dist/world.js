// Loads the map outlines the server builds from Natural Earth 1:50m
// (public domain): land, lakes, country borders and state/province lines.
// Coordinates arrive as integer hundredths of a degree in flat lists.
/** Fetch the outlines; undefined if the server hasn't finished building them yet. */
export function loadWorld() {
    return fetch("api/world", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : undefined))
        .then((p) => (p && p.v ? unpack(p) : undefined))
        .catch(() => undefined);
}
export function unpack(p) {
    const line = (a) => Float32Array.from(a, (v) => v / 100);
    return {
        land: (p.land ?? []).map((poly) => poly.map(line)),
        lakes: (p.lakes ?? []).map((poly) => poly.map(line)),
        borders: (p.borders ?? []).map(line),
        states: (p.states ?? []).map(line),
    };
}
/** Country shapes for the Classic map; undefined if the server doesn't have them (yet). */
export function loadCountries() {
    return fetch("api/countries", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : undefined))
        .then((p) => {
        if (!p?.v || !p.countries)
            return undefined;
        const line = (a) => Float32Array.from(a, (v) => v / 100);
        return p.countries.map((k) => ({ c: k.c, polys: k.p.map((poly) => poly.map(line)) }));
    })
        .catch(() => undefined);
}
//# sourceMappingURL=world.js.map