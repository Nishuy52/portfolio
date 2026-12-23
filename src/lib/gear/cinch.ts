/**
 * A boulder with a waist, and whether a sling cinched round that waist can be
 * pulled off it.
 *
 * FRAME (metres), as for a horn: +Y up, origin in the middle of the boulder at
 * the SLING LINE, here the narrowest part of the waist.
 *
 * WHY IT HOLDS. A girth hitch closes the sling to one length and keeps it
 * there while it is loaded. To come off, the loop has to pass over the top,
 * and on the way it may tilt, going over one side before the other. So every
 * way off is a series of loops round the rock, from the waist to the top, and
 * the easiest is the one whose LONGEST loop is shortest. If the cinched sling
 * is shorter than that loop it cannot come off, whatever the friction and
 * whichever way it is pulled. A plain tapering boulder has an easiest way off
 * no longer than the sling itself, and fails.
 *
 * Loops are taken as flat, at any height and tilt, and bridge hollows, as
 * tight webbing does. The rock and its foot must themselves stay put.
 */

import { chipped, type Horn } from "./horn";
import { DEG, bisect, smoothstep, vNorm } from "./math";
import type { RockSection } from "./taut";
import type { Vec2, Vec3 } from "./types";
import { convexHull } from "./wrap";

export interface WaistedBoulderSize {
  /** Side to side and front to back at the waist. */
  width: number;
  depth: number;
  /** How far the rock stands out beyond the waist on every side, at the least, where it is widest above. */
  bulge: number;
  /** Waist up to that widest part, and on to the top. */
  above: number;
  height: number;
  /** Waist down to the ground, and how far the rock stands out there. */
  foot: number;
  footSpread?: number;
  /** Sideways metres per metre up. */
  lean?: number;
  /** Unevenness: corners stand out up to this much further than they must, as a share. 0 for the barest rock of these sizes. */
  rough?: number;
}

export const RIDGE_BOULDER: WaistedBoulderSize = { width: 0.33, depth: 0.27, bulge: 0.075, above: 0.17, height: 0.44, foot: 0.42, footSpread: 0.09, lean: 0.04 };

/**
 * A boulder pinched at the sling line: wider below, bulging out above, then
 * closing to a blunt top. Below, the front stays steep and the rock spreads to
 * the sides and back, so that what hangs from the hitch hangs clear.
 */
export function waistedBoulder({ width, depth, bulge, above, height, foot, footSpread = 0.08, lean = 0, rough = 0.7 }: WaistedBoulderSize): Horn {
  const outline = convexHull(chipped(width, depth, 3.4, [20, 58, 104, 150, 196, 238, 292, 340]));
  const slice = (y: number, out: number, close = 1, turn = 0): RockSection => ({
    y,
    outline: outline.map(([x, z], i): Vec2 => {
      const o = out * (1 + rough * UNEVEN[(i + turn) % UNEVEN.length]);
      return [(x * (width + 2 * o) * close) / width + lean * y, (z * (depth + 2 * o) * close) / depth - (y < 0 ? o : 0)];
    }),
  });
  const below = [1, 0.55, 0.2].map((t) => slice(-foot * t, footSpread * smoothstep(0, 1, t ** 0.8), 1, 3));
  // Level where the webbing lies, a little over its width.
  const neck = [slice(-SEAT, 0), slice(0, 0), slice(SEAT, 0), ...[0.5, 1].map((t) => slice(above * t, bulge * smoothstep(0, 1, t)))];
  const top = [[0.5, 0.98], [0.82, 0.86], [1, 0.62]].map(([t, close]) => slice(above + (height - above) * t, bulge, close));
  // Free all round: there is no wall behind it.
  return { outline, height, gap: 1, lean, sections: [...below, ...neck, ...top] };
}
const SEAT = 0.013;
const UNEVEN = [0.1, 0.9, 0.35, 0, 0.7, 0.2, 1, 0.45];

/** Length of webbing round a flat cut through the rock, or null where the cut runs into the ground. 0 above the top. */
function loopLength(corners: readonly Vec3[][], y: number, tiltX: number, tiltZ: number, lift: number): number | null {
  const n = vNorm([Math.tan(tiltX), 1, Math.tan(tiltZ)]);
  const u = vNorm([n[1], -n[0], 0]);
  const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const side = (p: Vec3) => n[0] * p[0] + n[1] * (p[1] - y) + n[2] * p[2];
  const sides = corners.map((ring) => ring.map(side));
  if (sides[0].some((s) => s >= 0)) return null;
  const cut: Vec2[] = [];
  const cross = (a: Vec3, b: Vec3, s: number, t: number) => {
    if (s * t > 0 || s === t) return;
    const k = s / (s - t);
    const x = a[0] + (b[0] - a[0]) * k, h = a[1] + (b[1] - a[1]) * k - y, z = a[2] + (b[2] - a[2]) * k;
    cut.push([x * u[0] + h * u[1] + z * u[2], x * v[0] + h * v[1] + z * v[2]]);
  };
  for (let i = 0; i < corners.length; i++)
    for (let k = 0; k < corners[i].length; k++) {
      const next = (k + 1) % corners[i].length;
      cross(corners[i][k], corners[i][next], sides[i][k], sides[i][next]);
      if (i + 1 < corners.length) cross(corners[i][k], corners[i + 1][k], sides[i][k], sides[i + 1][k]);
    }
  if (cut.length < 3) return 0;
  const hull = convexHull(cut);
  return hull.reduce((l, p, i) => l + Math.hypot(p[0] - hull[(i + 1) % hull.length][0], p[1] - hull[(i + 1) % hull.length][1]), 2 * Math.PI * lift);
}

/** Which ways the loop may tip: any; or only with the side facing `pull` going up, or down, as that pull would tip it. */
type Tipping = "any" | { pull: Vec3 };

const TILT = 65 * DEG;

/** The longest loop on the easiest way from the sling line over the top. */
function wayOff(sections: readonly RockSection[], lift: number, tipping: Tipping, fine: number): number {
  const corners = sections.map(({ y, outline }) => outline.map(([x, z]): Vec3 => [x, y, z]));
  const topY = sections[sections.length - 1].y;
  const span = Math.max(...corners.flat().map((p) => Math.hypot(p[0], p[2])));
  // Heights from below the waist, since tipping one side up lets the other down.
  const low = sections[0].y, high = topY + span * Math.tan(TILT) * 0.5 + 0.02;
  const ny = 18 * fine, nt = 5 * fine;
  const heights = Array.from({ length: ny + 1 }, (_, i) => low + ((high - low) * i) / ny);
  // Keep the sling line itself on the grid.
  const start = heights.reduce((m, h, i) => (Math.abs(h) < Math.abs(heights[m]) ? i : m), 0);
  heights[start] = 0;
  const tilts: Vec2[] = [];
  let level = 0;
  const across = tipping === "any" ? 0 : 1;
  const index = new Map<string, number>();
  const add = (i: number, j: number, t: Vec2) => {
    if (!i && !j) level = tilts.length;
    index.set(`${i},${j}`, tilts.length);
    tilts.push(t);
  };
  if (across) {
    const { pull } = tipping as { pull: Vec3 };
    const l = Math.hypot(pull[0], pull[2]) || 1;
    // A normal leaning back from the pull lifts the near side.
    const up = pull[1] >= 0 ? -1 : 1;
    for (let i = 0; i <= nt; i++) add(i, 0, [(up * TILT * i * pull[0]) / l / nt, (up * TILT * i * pull[2]) / l / nt]);
  } else for (let i = -nt; i <= nt; i++) for (let j = -nt; j <= nt; j++) if (Math.hypot(i, j) <= nt + 0.01) add(i, j, [(TILT * i) / nt, (TILT * j) / nt]);
  const near = tilts.map(() => [] as number[]);
  for (const [k, at] of index) {
    const [i, j] = k.split(",").map(Number);
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n = index.get(`${i + a},${j + b}`);
      if (n !== undefined) near[at].push(n);
    }
  }
  // Best first: always go on from the shortest loop reached so far.
  const m = tilts.length;
  const cost = new Map<number, number | null>();
  const at = (state: number) => {
    let c = cost.get(state);
    if (c === undefined) cost.set(state, (c = loopLength(corners, heights[Math.floor(state / m)], tilts[state % m][0], tilts[state % m][1], lift)));
    return c;
  };
  const first = start * m + level;
  const seen = new Set([first]);
  const open: [number, number][] = [[at(first)!, first]];
  let longest = 0;
  while (open.length) {
    let best = 0;
    for (let i = 1; i < open.length; i++) if (open[i][0] < open[best][0]) best = i;
    const [length, state] = open[best];
    open[best] = open[open.length - 1];
    open.pop();
    if (length === 0) return longest;
    longest = Math.max(longest, length);
    const h = Math.floor(state / m), t = state % m;
    const next = near[t].map((n) => h * m + n);
    if (h > 0) next.push(state - m);
    if (h < ny) next.push(state + m);
    for (const s of next) {
      if (seen.has(s)) continue;
      seen.add(s);
      const c = at(s);
      if (c !== null) open.push([c, s]);
    }
  }
  return Infinity;
}

/**
 * How much longer the easiest way off must be than the cinched sling. It has
 * to cover the sling stretching and the hitch easing before it bites again:
 * a judgement, not a published figure.
 */
export const CINCH_MARGIN = 0.08;
/** Middle of the webbing to rock. */
export const CINCH_LIFT = 0.0024;

/** The leader climbs on past the boulder, up along the ridge (away, −Z); the second falls back down behind (+Z). */
export const RIDGE_PULLS = { leader: [0, 0.6, -0.8], second: [0, -0.64, 0.77] } as const satisfies Record<string, Vec3>;

export interface CinchHold {
  holds: boolean;
  /** Once round the waist, cinched. */
  loop: number;
  /** Longest loop on the easiest way off, however it tips. */
  wayOff: number;
  /** wayOff / loop − 1. */
  margin: number;
  /** The same, tipping only as the leader's and the second's pulls would tip it. */
  leader: number;
  second: number;
  /** The rock widens below, so the sling cannot work down either. */
  seated: boolean;
}

const holds = new WeakMap<Horn, Map<string, CinchHold>>();

/** Can a sling cinched at the sling line come off this rock? Needs `sections`: the real shape. */
export function cinchHold(boulder: Horn, opts: { pulls?: { leader: Vec3; second: Vec3 }; margin?: number; fine?: number } = {}): CinchHold {
  const { pulls = RIDGE_PULLS, margin: least = CINCH_MARGIN, fine = 2 } = opts;
  const { sections } = boulder;
  if (!sections) throw new Error("cinchHold needs the boulder's sections");
  const key = JSON.stringify([pulls, least, fine]);
  let known = holds.get(boulder);
  if (!known) holds.set(boulder, (known = new Map()));
  const hit = known.get(key);
  if (hit) return hit;
  const corners = sections.map(({ y, outline }) => outline.map(([x, z]): Vec3 => [x, y, z]));
  const loop = loopLength(corners, 0, 0, 0, CINCH_LIFT)!;
  const over = (tipping: Tipping) => wayOff(sections, CINCH_LIFT, tipping, fine) / loop - 1;
  const margin = over("any");
  const under = loopLength(corners, sections[0].y * 0.5, 0, 0, CINCH_LIFT);
  const result: CinchHold = {
    loop,
    wayOff: loop * (1 + margin),
    margin,
    leader: over({ pull: pulls.leader }),
    second: over({ pull: pulls.second }),
    seated: under !== null && under > loop,
    holds: false,
  };
  result.holds = margin >= least && result.seated;
  known.set(key, result);
  return result;
}

/** The least bulge, in metres on every side and with no unevenness to help, that holds a sling at this waist: null if none up to half its width does. */
export function minimumBulge(size: Omit<WaistedBoulderSize, "bulge">, margin = CINCH_MARGIN): number | null {
  const over = (bulge: number) => cinchHold(waistedBoulder({ ...size, bulge, rough: 0 }), { margin }).margin - margin;
  const most = size.width / 2;
  if (over(most) < 0) return null;
  return bisect(over, 0, most, 12);
}
