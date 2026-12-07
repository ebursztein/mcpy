/** Plane geometry over a few kilometres: distances in metres, points in polygons. */

import type { Point } from "./realestate-fr-types.js";

/** A closed line of [lon, lat] positions. */
export type Ring = readonly (readonly [number, number])[];

const METERS_PER_DEGREE = 111_320;

/** Position of `[lon, lat]` in metres east and north of `from`. */
function local(from: Point, [lon, lat]: readonly [number, number]): [number, number] {
  return [(lon - from.lon) * METERS_PER_DEGREE * Math.cos((from.lat * Math.PI) / 180), (lat - from.lat) * METERS_PER_DEGREE];
}

export function distanceMeters(a: Point, b: Point): number {
  return Math.hypot(...local(a, [b.lon, b.lat]));
}

function inRing(point: Point, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i]!;
    const [x2, y2] = ring[j]!;
    if (y1 > point.lat !== y2 > point.lat && point.lon < ((x2 - x1) * (point.lat - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}

/** Inside a polygon: in its first ring and in none of its holes. */
export const inPolygon = (point: Point, rings: readonly Ring[]) => rings.length > 0 && inRing(point, rings[0]!) && !rings.slice(1).some((hole) => inRing(point, hole));

/** Metres from a point to a polygon's edge; 0 inside it. */
export function distanceToRings(point: Point, rings: readonly Ring[]): number {
  if (inPolygon(point, rings)) return 0;
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = local(point, ring[i - 1]!);
      const [bx, by] = local(point, ring[i]!);
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, dx || dy ? -(ax * dx + ay * dy) / (dx * dx + dy * dy) : 0));
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}
