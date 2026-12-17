import type { MapView } from "../settings.js";
import type { ServerConfig } from "../types.js";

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

/** Projection for the current panel size and zoom setting. */
/** `top`: pixels at the top kept clear (the Classic map's hour ruler). */
export function projection(cfg: ServerConfig, w: number, h: number, view: MapView, top = 0) {
  const mh = Math.max(1, h - top); // height the map itself gets
  // Pixels per degree at zoom 0: the whole world plus the repeated edges
  // across, and at least NORTH…SOUTH down.
  let fit = Math.min(w / (360 + 2 * OVERLAP), mh / MIN_LAT_SPAN);
  if (w / 2 / fit > 180 + MAX_OVERLAP) fit = w / (360 + 2 * MAX_OVERLAP);
  const k = fit * 2 ** view.zoom;
  const zoomed = view.zoom > 0 && view.center === "home" && cfg.lat != null && cfg.lon != null;
  const cLon = zoomed ? cfg.lon! : 0;
  const halfH = mh / 2 / k;
  // Centre on the must-show band; spare room is shared above and below.
  // If the band doesn't fit (very wide, short panels), keep the north and
  // let the far south go.
  let cLat = zoomed ? cfg.lat! : 2 * halfH >= MIN_LAT_SPAN ? (NORTH + SOUTH) / 2 : NORTH - halfH;
  cLat = Math.min(90 - halfH, Math.max(-90 + halfH, cLat)); // don't scroll past the poles
  if (halfH >= 90) cLat = 0;
  const lonHalf = Math.min(w / 2 / k, 180 + MAX_OVERLAP); // longitude from centre to edge
  const X = (lon: number) => w / 2 + (lon - cLon) * k;              // no wrapping
  const rel = (lon: number) => ((((lon - cLon) % 360) + 540) % 360) - 180;
  const Xw = (lon: number) => w / 2 + rel(lon) * k;                  // wrapped around the centre
  const Y = (lat: number) => top + mh / 2 + (cLat - lat) * k;
  // For markers: kept at least `pad` px inside the map, so a station placed
  // at a pole (Antarctica's country position is the South Pole) or right
  // at the edge still shows its marker and call in full.
  const Ym = (lat: number, pad: number) => Math.min(Math.min(h, Y(-90)) - pad, Math.max(Math.max(top, Y(90)) + pad, Y(lat)));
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
