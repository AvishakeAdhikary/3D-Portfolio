import { CELL, GRID, WORLD_EDGE } from '../data/districts.js';
import { BRIDGE_X, BRIDGE_HALF_W } from '../world/islands.js';
import { DOCK_X, DOCK_HALF_W, DOCK_Z0, DOCK_Z1 } from '../world/airfield.js';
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

/**
 * How far past the sea wall each kind of thing is allowed to be.
 *
 * They are not the same, because "out of bounds" means different things: a
 * pedestrian or a car past the wall has glitched through it, but a boat belongs
 * on the water and an aircraft belongs over it. Giving the boat the pedestrian
 * envelope meant its own berth at the dock was illegal, so it was being
 * recovered on every single physics step.
 */
export const ENVELOPE = {
  land: 6,        // player, car — the wall is right there
  sea: 130,       // boat — the harbour, the island approaches, open water
  air: 260,       // aircraft — room for a circuit out over the sea
};

/**
 * True when (x, y, z) is somewhere the given kind of thing should not be.
 * Deliberately generous: a false positive teleports someone who was having fun,
 * which is worse than letting them stand on the promenade lip for a moment.
 */
export function outOfBounds(x, y, z, kind = 'land') {
  if (y < FLOOR_Y || y > CEILING_Y) return true;

  const margin = ENVELOPE[kind] ?? ENVELOPE.land;
  const onIsland = Math.hypot(x, z - ISLAND_Z) < ISLAND_RADIUS + margin;
  const onBridge = Math.abs(x - BRIDGE_X) < BRIDGE_HALF_W + margin
    && z > BRIDGE_Z0 && z < BRIDGE_Z1;
  const onPier = Math.abs(x - DOCK_X) < DOCK_HALF_W + margin
    && z > DOCK_Z0 && z < DOCK_Z1;
  if (onIsland || onBridge || onPier) return false;

  const lim = WORLD_EDGE + margin;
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
