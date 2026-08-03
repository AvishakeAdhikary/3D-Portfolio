import { CELL, GRID, WORLD_EDGE } from '../data/districts.js';
import { BRIDGE_X, BRIDGE_HALF_W } from '../world/islands.js';
import { clamp } from './math.js';

/**
 * Where the world ends, and how to get back inside it.
 *
 * The sea wall is closed, so in normal play nothing should ever leave — but a
 * hard enough shunt can pop a car over a kerb and onto the promenade, the bridge
 * leads out over open water, and a physics glitch can always drop something
 * through the floor. The player used to be caught only by a `y < -25` check with
 * no horizontal test at all, and the car had nothing.
 */

/** Road centre-lines, the same set the summon autopilot routes along. */
const ROAD_LINES = Array.from({ length: GRID + 1 }, (_, k) => (k - GRID / 2) * CELL);
const nearestLine = (v) => ROAD_LINES.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));

/** Anything below this has fallen out of the world regardless of where it is. */
export const FLOOR_Y = -24;
/** And anything above this has left the playable volume upward. */
export const CEILING_Y = 300;

/** The island and its bridge are legitimately outside the sea wall. */
const ISLAND_Z = 316;
const ISLAND_RADIUS = 46;
const BRIDGE_Z0 = 218;                 // promenade end of the up-ramp
const BRIDGE_Z1 = ISLAND_Z - ISLAND_RADIUS + 14;

const MARGIN = 6;                      // slack outside the wall before we act

/**
 * True when (x, y, z) is somewhere nothing should be. Deliberately generous:
 * a false positive teleports a player who was having fun, which is worse than
 * letting them stand on the promenade lip for a moment.
 */
export function outOfBounds(x, y, z) {
  if (y < FLOOR_Y || y > CEILING_Y) return true;

  const onIsland = Math.hypot(x, z - ISLAND_Z) < ISLAND_RADIUS + MARGIN;
  const onBridge = Math.abs(x - BRIDGE_X) < BRIDGE_HALF_W + MARGIN
    && z > BRIDGE_Z0 && z < BRIDGE_Z1;
  if (onIsland || onBridge) return false;

  const lim = WORLD_EDGE + MARGIN;
  return Math.abs(x) > lim || Math.abs(z) > lim;
}

/**
 * Nearest sane place to put something back. Snaps onto the carriageway of
 * whichever road runs closest, which is reachable on foot and drivable — the
 * same reasoning `dropOffFor` uses for the car summon.
 */
export function recoveryPoint(x, z, out = { x: 0, z: 0 }) {
  const cx = clamp(x, -WORLD_EDGE + 14, WORLD_EDGE - 14);
  const cz = clamp(z, -WORLD_EDGE + 14, WORLD_EDGE - 14);
  const lx = nearestLine(cx), lz = nearestLine(cz);
  if (Math.abs(cz - lz) <= Math.abs(cx - lx)) {
    out.x = cx;
    out.z = lz + clamp(cz - lz, -5, 5);
  } else {
    out.x = lx + clamp(cx - lx, -5, 5);
    out.z = cz;
  }
  return out;
}
