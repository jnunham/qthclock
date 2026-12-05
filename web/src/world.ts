// Loads the map outlines the server builds from Natural Earth 1:50m
// (public domain): land, lakes, country borders and state/province lines.
// Coordinates arrive as integer hundredths of a degree in flat lists.

export type Line = Float32Array; // lon,lat,lon,lat,...

export interface World {
  land: Line[][];   // polygons (outer ring, then holes)
  lakes: Line[][];
  borders: Line[];  // land borders between countries
  states: Line[];   // state/province lines (US, Canada, Australia, Brazil)
}

interface Packed { v: number; land: number[][][]; lakes: number[][][]; borders: number[][]; states: number[][] }

/** Fetch the outlines; undefined if the server hasn't finished building them yet. */
export function loadWorld(): Promise<World | undefined> {
  return fetch("api/world", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : undefined))
    .then((p) => (p && (p as Packed).v ? unpack(p as Packed) : undefined))
    .catch(() => undefined);
}

export function unpack(p: Packed): World {
  const line = (a: number[]) => Float32Array.from(a, (v) => v / 100);
  return {
    land: (p.land ?? []).map((poly) => poly.map(line)),
    lakes: (p.lakes ?? []).map((poly) => poly.map(line)),
    borders: (p.borders ?? []).map(line),
    states: (p.states ?? []).map(line),
  };
}

/** A country's polygons and its colour index (1–7, neighbours differ; 0 unknown). */
export interface Country { c: number; polys: Line[][] }

/** Country shapes for the Classic map; undefined if the server doesn't have them (yet). */
export function loadCountries(): Promise<Country[] | undefined> {
  return fetch("api/countries", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : undefined))
    .then((p: { v?: number; countries?: { c: number; p: number[][][] }[] } | undefined) => {
      if (!p?.v || !p.countries) return undefined;
      const line = (a: number[]) => Float32Array.from(a, (v) => v / 100);
      return p.countries.map((k) => ({ c: k.c, polys: k.p.map((poly) => poly.map(line)) }));
    })
    .catch(() => undefined);
}
