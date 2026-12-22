/**
 * The ridge above the ice (SPEC §16b): a broken crest scrambled in first
 * person, ending at the last belay, a chockstone wedged in a notch. Beyond
 * it the crest runs on up to the summit.
 *
 * Stage metres, like everything in first person: x right, y up, and the
 * climber moves towards -z. `s` is distance along the ridge from the top of
 * the wall. The crest is a heightfield; stones, spikes and the chockstone
 * are solids standing in it, and the cracks are the gaps between stones.
 */

import { type CrackFeature, FACE_V, type Face, type HornFeature, WALL_BREAK } from "./face";
import type { HornShape } from "./horn";
import { addBlockInk } from "./blockInk";
import { type Vec3, clamp, lerp, normalize3, smoothstep } from "./math";
import { fbm, hash01, makeNoise2D, ridged } from "./noise";
import type { Drawing } from "./scenery";
import { addGrid, addSolid, emptyMesh, facetNormal, middleOf, spreadAxis, toSurface } from "./solids";
import { StrokeBuilder } from "./strokes";

const SEED = 9393;
const n1 = makeNoise2D(SEED);
const n2 = makeNoise2D(SEED + 1);

/** Where the ridge starts: the top of the upper wall. */
export const RIDGE_START = { y: FACE_V.to, z: -WALL_BREAK.setback } as const;
/** Distance along the ridge to the front of the notch. */
export const NOTCH_AT = 19;
const LENGTH = 96;

/** Line of the crest: it wanders, and is straight at both ends. */
export function crestX(s: number): number {
  return 0.55 * n1(s * 0.11, 0.5) * smoothstep(1, 5, s) * smoothstep(NOTCH_AT - 1, NOTCH_AT - 6, s) + (s > NOTCH_AT + 4 ? 2.2 * n1(s * 0.05, 8.5) * smoothstep(NOTCH_AT + 4, NOTCH_AT + 14, s) : 0);
}
/** Height of the crest over its start: short steps, then up to the summit. */
export function crestRise(s: number): number {
  const steps = 0.24 * smoothstep(3.6, 4, s) + 0.3 * smoothstep(8, 8.4, s) + 0.26 * smoothstep(12.6, 13, s);
  return 0.05 * s + steps + 34 * smoothstep(NOTCH_AT + 6, LENGTH - 8, s) + (s > NOTCH_AT + 3 ? 1.6 * (ridged(n1, s * 0.13, 2.5, 2) - 0.4) * smoothstep(NOTCH_AT + 3, NOTCH_AT + 10, s) : 0);
}
/** Beside the pillar of the upper wall the mountain runs back: how far
 *  behind the wall its front is, `d` metres from the middle. */
export function flankAt(d: number): number {
  return 3.3 * clamp(d - 3.1, 0, 1.4) + 1.7 * clamp(d - 4.5, 0, 7);
}
/** Ground height at (x, s). */
export function ridgeHeight(x: number, s: number): number {
  const d = Math.abs(x - crestX(s));
  // A shoulder as broad as the wall below it, narrowing to the crest.
  const flat = 0.75 + 0.2 * n2(s * 0.5, x > 0 ? 1 : 5) + (2.2 + 0.5 * n1(x > 0 ? 3 : 7, 0.5)) * smoothstep(5.5, 0.4, s);
  const drop = Math.max(0, d - flat);
  const ribs = (ridged(n2, s * 0.21, d * 0.05, 3) - 0.5) * Math.min(5, drop * 0.7) + (ridged(n1, s * 0.05 + (x > 0 ? 4 : 0), d * 0.018, 2) - 0.45) * Math.min(11, drop * 0.75) * smoothstep(8, 22, s);
  const blocks = 0.1 * n2(Math.round(x * 2.2 + s * 0.6) * 1.7, Math.round(s * 1.7 - x) * 2.3) * smoothstep(0.35, 0.8, d);
  return RIDGE_START.y + crestRise(s) - 1.75 * drop + 0.55 * drop * smoothstep(6, 40, drop) + ribs + blocks + 0.03 * fbm(n1, x * 2, s * 2, 2);
}

/* ---------- stones ---------- */

export interface Solid {
  id: string;
  /** Convex horizontal section at height fraction t, anticlockwise from above. */
  ring(t: number): Vec3[];
  tip: Vec3;
  /** Height fractions to build the mesh from. */
  levels: readonly number[];
}

interface BoxSpec {
  id: string;
  /** Left, right at the bottom and at the top; front (towards the climber)
   *  and back as distance along the ridge; bottom and top. */
  left: readonly [number, number];
  right: readonly [number, number];
  front: number;
  back: number;
  bottom: number;
  top: number;
  seed: number;
  /** The side that is broken rock; the other is one wall of a crack. */
  broken: "left" | "right";
}

/** A broken block. The side towards the crack stays a true plane, so the gap
 *  between two of them is exactly the crack the features describe; the rest
 *  is stepped and leaning, and falls away on top. */
function box(b: BoxSpec): Solid {
  const h = (k: number) => hash01(k, b.seed, SEED) - 0.5;
  const chamfer = 0.05 + 0.05 * hash01(9, b.seed, SEED);
  const ring = (t: number): Vec3[] => {
    let [l, r] = [lerp(b.left[0], b.left[1], t), lerp(b.right[0], b.right[1], t)];
    // Steps in the outer side: each level stands further in than the last.
    const level = Math.round(t * 10);
    const inset = (r - l) * (0.34 * t ** 1.4 * (0.6 + h(3)) + 0.16 * (hash01(level, b.seed + 7, SEED) - 0.3) * Math.min(1, t * 3));
    if (b.broken === "left") l += inset;
    else r -= inset;
    const out = 0.16 * hash01(level, b.seed + 17, SEED) * Math.min(1, t * 3);
    const [fl, fr] = b.broken === "left" ? [out, 0] : [0, out];
    const lean = 0.1 * t;
    const [f, k] = [b.front + lean * 0.4 + 0.03 * h(1), b.back - lean];
    const y = lerp(b.bottom, b.top, t);
    const c = chamfer;
    const fall = (b.top - b.bottom) * (0.1 + 0.14 * hash01(12, b.seed, SEED));
    const slope = (x: number, s: number) => {
      const away = (b.broken === "left" ? r - x : x - l) / (r - l);
      return -fall * smoothstep(0.55, 1, t) * (away + 0.3 * h(2) * (1 - (s - f) / (k - f)));
    };
    // Anticlockwise from above: along the back towards -x, then the front.
    return ([[r, k + c], [r - c, k], [l + c, k], [l, k + c], [l, f + fl + 0.004], [l + c * 0.3 + fl * 0.6, f + fl * 0.3], [r - c * 0.3 - fr * 0.6, f + fr * 0.3], [r, f + fr + 0.004]] as const).map(([x, s]) => [x, y + slope(x, s), RIDGE_START.z - s] as Vec3);
  };
  const m = middleOf(ring(1));
  return { id: b.id, ring: (t) => orient(ring(t)), tip: [m[0], m[1] + 0.05, m[2]], levels: [0, 0.2, 0.42, 0.62, 0.8, 0.93, 1] };
}

/** Anticlockwise seen from above (x right, z towards the viewer = down). */
function orient(ring: Vec3[]): Vec3[] {
  let area = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    area += p[0] * -q[2] - q[0] * -p[2];
  });
  return area > 0 ? ring : ring.slice().reverse();
}

interface SpikeSpec {
  shape: HornShape;
  x: number;
  s: number;
  width: number;
  depth: number;
  /** Height above the ground there. */
  height: number;
  lean: number;
}
/** Where a sling seats: a waist this far up. */
const WAIST = 0.34;

/** A spike standing in the crest: thinner at its waist than just above it,
 *  so a sling stays down. */
function spike(h: SpikeSpec, i: number): Solid & { clearance: number } {
  const sides = h.shape === "block" ? 8 : 7;
  const square = { spike: 2, flake: 2.6, block: 4.5 }[h.shape];
  const taper = { spike: 0.9, flake: 0.6, block: 0.28 }[h.shape];
  const ground = Math.min(...[-0.5, 0, 0.5].flatMap((a) => [-0.5, 0, 0.5].map((b) => ridgeHeight(h.x + a * h.width, h.s + b * h.depth))));
  const base = ground - 0.12;
  const total = h.height + 0.12;
  const corners = Array.from({ length: sides }, (_, k) => {
    const a = ((k + 0.5 + 0.5 * (hash01(k, 31 + i, SEED) - 0.5)) / sides) * Math.PI * 2;
    const round = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / square);
    return [round(Math.cos(a)), -round(Math.sin(a))] as const;
  });
  const size = (k: 0 | 1) => Math.max(...corners.map((c) => c[k])) - Math.min(...corners.map((c) => c[k]));
  const mid = (k: 0 | 1) => (Math.max(...corners.map((c) => c[k])) + Math.min(...corners.map((c) => c[k]))) / 2;
  const girth = (t: number) => 1 + 0.7 * Math.max(0, 1 - t / WAIST) ** 1.5 + 0.12 * Math.sin(Math.PI * smoothstep(WAIST, 0.72, t)) - taper * Math.max(0, (t - WAIST) / (1 - WAIST)) ** 1.7;
  const ring = (t: number): Vec3[] =>
    corners.map(([cx, cz]) => [
      h.x + h.lean * total * (t - WAIST) + ((cx - mid(0)) / size(0)) * h.width * girth(t),
      base + total * t,
      RIDGE_START.z - h.s + ((cz - mid(1)) / size(1)) * h.depth * girth(t),
    ]);
  const top = middleOf(ring(1));
  const waist = ring(WAIST);
  const clearance = Math.min(...waist.map((p) => p[1] - ridgeHeight(p[0], RIDGE_START.z - p[2])));
  return { id: `ridge-horn-${i}`, ring, tip: [top[0], top[1] + 0.02, top[2]], levels: [0, 0.12, 0.24, WAIST, 0.46, 0.6, 0.76, 0.9, 1], clearance };
}

const SPIKES: readonly SpikeSpec[] = [
  { shape: "spike", x: 0.78, s: 1.9, width: 0.13, depth: 0.12, height: 0.34, lean: 0.12 },
  { shape: "flake", x: -0.82, s: 3.1, width: 0.34, depth: 0.12, height: 0.5, lean: -0.1 },
  { shape: "block", x: 0.95, s: 4.9, width: 0.52, depth: 0.4, height: 0.62, lean: 0.03 },
  { shape: "spike", x: 0.62, s: 6.6, width: 0.09, depth: 0.09, height: 0.26, lean: 0.2 },
  { shape: "flake", x: 0.86, s: 8.7, width: 0.42, depth: 0.16, height: 0.66, lean: 0.12 },
  { shape: "spike", x: -0.66, s: 9.6, width: 0.17, depth: 0.15, height: 0.42, lean: -0.15 },
  { shape: "block", x: -1.05, s: 11.8, width: 0.86, depth: 0.55, height: 0.8, lean: -0.02 },
  { shape: "spike", x: 0.7, s: 12.2, width: 0.12, depth: 0.1, height: 0.3, lean: 0.1 },
  { shape: "flake", x: 0.88, s: 14.6, width: 0.28, depth: 0.1, height: 0.48, lean: 0.14 },
  { shape: "spike", x: -0.7, s: 15.7, width: 0.2, depth: 0.17, height: 0.46, lean: -0.1 },
];

/** Pairs of blocks with a crack between: [middle x, s, crack width at the
 *  top, narrowing per metre down, block widths, height]. */
const CRACKED: readonly { x: number; s: number; width: number; taper: number; left: number; right: number; height: number }[] = [
  { x: 1.15, s: 3.2, width: 0.024, taper: 0.012, left: 0.42, right: 0.6, height: 0.7 },
  { x: -1.1, s: 5.9, width: 0.055, taper: 0.004, left: 0.7, right: 0.38, height: 0.85 },
  { x: 1.2, s: 10.4, width: 0.038, taper: 0.014, left: 0.5, right: 0.7, height: 0.9 },
  { x: -1.12, s: 13.7, width: 0.075, taper: 0.006, left: 0.75, right: 0.42, height: 0.8 },
];

/* ---------- features ---------- */

export interface ChockstoneFeature {
  kind: "chockstone";
  id: "last-belay-chockstone";
  /** Front of the stone, where the sling lies towards the climber. */
  position: Vec3;
  normal: Vec3;
  /** Across the notch, along the ridge, and up, metres. */
  width: number;
  depth: number;
  height: number;
  sling: {
    /** The sling goes round the middle: over the top, down behind, and back
     *  under. Closed convex loop in the plane x = centre[0]. */
    outline: readonly Vec3[];
    centre: Vec3;
    /** Least open space between that loop and any other rock, metres. */
    gap: number;
  };
  /** Unit direction it can hold: down and back towards the climber. */
  load: Vec3;
}
export interface RidgeHornFeature extends HornFeature {
  id: `ridge-horn-${number}`;
}
export type RidgeFeature = CrackFeature | RidgeHornFeature | ChockstoneFeature;

export interface BelayStance {
  id: "last-belay";
  /** Where the feet stand, and the eye. */
  feet: Vec3;
  eye: Vec3;
  /** Direction the climber faces (the anchor). */
  facing: Vec3;
  /** Good height for the master point of the anchor. */
  masterPoint: Vec3;
}

export interface Ridge {
  /** Ground height at (x, z), stage metres. */
  heightAt(x: number, z: number): number;
  readonly horns: readonly RidgeHornFeature[];
  readonly cracks: readonly CrackFeature[];
  readonly chockstone: ChockstoneFeature;
  readonly stance: BelayStance;
  /** Everything within `radius` metres of a point, nearest first. */
  featuresNear(p: Vec3, radius: number, kinds?: readonly RidgeFeature["kind"][]): RidgeFeature[];
  readonly solids: readonly Solid[];
}

/** The two walls of the notch lean apart: the stone cannot drop through. */
const NOTCH = { bottom: 0.44, top: 0.86, wall: 0.5, height: 1.75, depth: 1.15 } as const;
const STONE = { height: 0.62, depth: 0.66 } as const;

export function createRidge(): Ridge {
  const solids: Solid[] = [];
  const cracks: CrackFeature[] = [];
  const zOf = (s: number) => RIDGE_START.z - s;

  /** Two blocks either side of a crack. Listed every 0.2 m up it. */
  const crackPair = (id: string, x: number, s: number, bottom: number, height: number, width: number, taper: number, depth: number, l: number, r: number, seed: number) => {
    const half = (t: number) => (width - taper * height * (1 - t)) / 2;
    const sink = 0.3;
    // Extend the taper down into the ground.
    const below = Math.max(0.004, half(0) - (taper * sink) / 2);
    solids.push(
      box({ id: `${id}-l`, left: [x - l * 1.08, x - l], right: [x - below, x - half(1)], front: s, back: s + depth, bottom: bottom - sink, top: bottom + height, seed, broken: "left" }),
      box({ id: `${id}-r`, left: [x + below, x + half(1)], right: [x + r * 1.08, x + r], front: s, back: s + depth, bottom: bottom - sink, top: bottom + height * 0.93, seed: seed + 1, broken: "right" }),
    );
    for (let y = 0.2; y < height * 0.88; y += 0.2) {
      const t = (y + sink) / (height + sink);
      const w = lerp(2 * below, 2 * half(1), t);
      const front = zOf(s + 0.04 * t);
      cracks.push({ kind: "crack", id: `${id}@${y.toFixed(1)}`, position: [x, bottom + y, front], normal: [0, 0, 1], width: w, depth: depth * 0.8, orientation: [0, 1], taper: -(2 * half(1) - 2 * below) / (height + sink), flare: 0 });
    }
  };
  CRACKED.forEach((c, i) => crackPair(`ridge-crack-${i}`, c.x + crestX(c.s), c.s, Math.min(ridgeHeight(c.x, c.s), ridgeHeight(crestX(c.s), c.s)) - 0.05, c.height, c.width, c.taper, 0.6, c.left, c.right, 40 + i * 2));

  const spikes = SPIKES.map((h, i) => ({ ...spike({ ...h, x: h.x + crestX(h.s) }, i), spec: h }));
  solids.push(...spikes);
  const horns = spikes.map((q): RidgeHornFeature => {
    const outline = q.ring(WAIST);
    const range = (k: 0 | 2) => [Math.min(...outline.map((p) => p[k])), Math.max(...outline.map((p) => p[k]))];
    const [xr, zr] = [range(0), range(2)];
    return {
      kind: "horn",
      id: q.id as RidgeHornFeature["id"],
      shape: q.spec.shape,
      position: [(xr[0] + xr[1]) / 2, outline[0][1], zr[1]],
      normal: [0, 0, 1],
      width: xr[1] - xr[0],
      depth: zr[1] - zr[0],
      height: q.spec.height,
      tip: q.tip,
      // It stands free: open all round, down to the ground.
      sling: { v: outline[0][1], centre: [(xr[0] + xr[1]) / 2, outline[0][1], (zr[0] + zr[1]) / 2], gap: q.clearance, outline },
    };
  });

  /* The last belay. */
  const floor = ridgeHeight(0, NOTCH_AT) - 0.02;
  const wallAt = (side: 1 | -1, y: number) => side * lerp(NOTCH.bottom, NOTCH.top, clamp(y / NOTCH.height, 0, 1)) * 0.5;
  for (const side of [-1, 1] as const) {
    const inner: [number, number] = [wallAt(side, 0), wallAt(side, NOTCH.height)];
    const outer = side * (NOTCH.top / 2 + NOTCH.wall);
    // A crack splits each wall from the block outside it.
    const width = side < 0 ? 0.03 : 0.045;
    const spec = { front: NOTCH_AT, back: NOTCH_AT + NOTCH.depth, bottom: floor, top: floor + NOTCH.height };
    const crackEdge: [number, number] = [outer + side * width * 0.7, outer + side * width];
    const far: [number, number] = [outer + side * 0.85, outer + side * 0.75];
    const pairs = side < 0 ? [{ left: [outer, outer] as [number, number], right: inner }, { left: far, right: crackEdge }] : [{ left: inner, right: [outer, outer] as [number, number] }, { left: crackEdge, right: far }];
    pairs.forEach((p, k) => solids.push(box({ id: `notch-${side < 0 ? "left" : "right"}-${k}`, ...p, ...spec, top: spec.top - k * 0.35, front: spec.front + k * 0.02, seed: 60 + k + (side + 1) * 2, broken: side < 0 ? "left" : "right" })));
    for (let y = 0.4; y < NOTCH.height - 0.5; y += 0.2) {
      const w = lerp(width * 0.7, width, y / (NOTCH.height - 0.35));
      cracks.push({ kind: "crack", id: `last-belay-crack-${side < 0 ? "left" : "right"}@${y.toFixed(1)}`, position: [outer + (side * w) / 2, floor + y, zOf(NOTCH_AT + 0.02)], normal: [0, 0, 1], width: w, depth: 0.9, orientation: [0, 1], taper: -(width * 0.3) / (NOTCH.height - 0.35), flare: 0 });
    }
  }

  // The stone touches both walls at its widest, a little above its middle.
  const chockY = floor + 0.98;
  const chockS = NOTCH_AT + 0.46;
  const half = wallAt(1, 0.98 + 0.05);
  const profile = (t: number) => Math.max(0.05, 1 - Math.abs((t - 0.54) / 0.56) ** 2.6);
  const facets = 9;
  const chock: Solid = {
    id: "last-belay-chockstone",
    levels: [0, 0.08, 0.2, 0.38, 0.54, 0.7, 0.86, 0.95, 1],
    ring: (t) =>
      Array.from({ length: facets }, (_, k) => {
        const a = ((k + 0.5 + 0.75 * (hash01(k, 77, SEED) - 0.5)) / facets) * Math.PI * 2;
        const [c, s] = [Math.cos(a), Math.sin(a)];
        const y = chockY + (t - 0.5) * STONE.height;
        // Never into the walls: they are its limit at every height.
        const reach = Math.min(half * (0.55 + 0.45 * profile(t)) * 1.02, wallAt(1, y - floor) - 0.001);
        const round = (v: number) => Math.sign(v) * Math.abs(v) ** 0.72;
        return [round(c) * reach, y, zOf(chockS) - round(s) * (STONE.depth / 2) * profile(t) ** 0.6 * (0.8 + 0.22 * hash01(k, 78, SEED))];
      }),
    tip: [0.02, chockY + STONE.height / 2 + 0.015, zOf(chockS)],
  };
  solids.push(chock);
  // Its section in the plane x = 0: front edge up, back edge down.
  const slice = (t: number): [Vec3, Vec3] => {
    const ring = chock.ring(t);
    const hits = ring.flatMap((p, i) => {
      const q = ring[(i + 1) % ring.length];
      if (p[0] < 0 === q[0] < 0) return [];
      return [lerp(p[2], q[2], p[0] / (p[0] - q[0]))];
    });
    return [[0, ring[0][1], Math.max(...hits)], [0, ring[0][1], Math.min(...hits)]];
  };
  const levels = chock.levels.map(slice);
  const outline = convex([...levels.map((l) => l[0]), ...levels.map((l) => l[1]).reverse()]);
  const behind = Math.min(...outline.map((p) => p[1] - ridgeHeight(0, RIDGE_START.z - p[2])));
  const front = levels[4][0];
  const chockstone: ChockstoneFeature = {
    kind: "chockstone",
    id: "last-belay-chockstone",
    position: front,
    normal: [0, 0, 1],
    width: 2 * Math.max(...chock.ring(0.54).map((p) => p[0])),
    depth: levels[4][0][2] - levels[4][1][2],
    height: STONE.height,
    sling: { outline, centre: [0, chockY, zOf(chockS)], gap: behind },
    load: normalize3([0, -1, 0.45]),
  };

  const standAt = NOTCH_AT - 1.75;
  const feet: Vec3 = [0, ridgeHeight(0, standAt), zOf(standAt)];
  const stance: BelayStance = {
    id: "last-belay",
    feet,
    eye: [0, feet[1] + 1.5, feet[2]],
    facing: normalize3([0, -0.25, -1]),
    masterPoint: [0, chockY - 0.45, front[2] + 0.35],
  };

  const all: RidgeFeature[] = [...horns, ...cracks, chockstone];
  return {
    heightAt: (x, z) => ridgeHeight(x, RIDGE_START.z - z),
    horns,
    cracks,
    chockstone,
    stance,
    featuresNear: (p, radius, kinds) =>
      all
        .filter((f) => !kinds || kinds.includes(f.kind))
        .map((f) => ({ f, d: Math.hypot(f.position[0] - p[0], f.position[1] - p[1], f.position[2] - p[2]) }))
        .filter((q) => q.d <= radius)
        .sort((a, b) => a.d - b.d)
        .map((q) => q.f),
    solids,
  };
}

/** Convex hull of points that share x, in the (z, y) plane. */
function convex(points: Vec3[]): Vec3[] {
  const p = points.slice().sort((a, b) => a[2] - b[2] || a[1] - b[1]);
  const turn = (o: Vec3, a: Vec3, b: Vec3) => (a[2] - o[2]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[2] - o[2]);
  const chain = (list: Vec3[]) => {
    const out: Vec3[] = [];
    for (const q of list) {
      while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], q) <= 1e-9) out.pop();
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...chain(p), ...chain(p.reverse())];
}

/* ---------- drawing ---------- */

/** Loose stones that only dress the crest. */
function dressing(): Solid[] {
  const out: Solid[] = [];
  const add = (x: number, s: number, w: number, h: number, i: number) =>
    out.push(spike({ shape: i % 3 ? "block" : "flake", x, s, width: w, depth: w * (0.6 + 0.4 * hash01(i, 5, SEED)), height: h, lean: 0.2 * (hash01(i, 6, SEED) - 0.5) }, 100 + i));
  // Broken blocks along the top edge of the wall, with a gap for the way up.
  [-4.1, -3.3, -2.5, -1.75, -1.1, 1.75, 2.5, 3.4, 4.2].forEach((x, i) => add(x, 0.15 + 0.25 * hash01(i, 1, SEED), 0.55 + 0.5 * hash01(i, 2, SEED), Math.max(0.3, RIDGE_START.y - ridgeHeight(x, 0.3)) + 0.3 * hash01(i, 3, SEED), i));
  for (let i = 0; i < 90; i++) {
    const s = 1.2 + 44 * hash01(i, 11, SEED) ** 1.3;
    const side = hash01(i, 12, SEED) > 0.5 ? 1 : -1;
    const off = 1.25 + 2.6 * hash01(i, 13, SEED);
    if (s > NOTCH_AT - 1 && s < NOTCH_AT + 2.2) continue;
    // Clear of the numbered stones.
    if (off < 2 && [...SPIKES, ...CRACKED].some((q) => Math.abs(q.s - s) < 1.1 && q.x * side > 0)) continue;
    add(crestX(s) + side * off, s, 0.3 + 0.8 * hash01(i, 14, SEED) ** 2, 0.25 + 0.6 * hash01(i, 15, SEED), 20 + i);
  }
  return out;
}

/** Half the width of the broken rock along the top. */
const CREST = 1.7;

export function drawRidge(ridge: Ridge, face: Face, detail: number): Drawing {
  const mesh = emptyMesh();
  const b = new StrokeBuilder();
  const xs = spreadAxis(0.16 * detail, 3.2, 90, 1.13);
  const ss: number[] = [0];
  while (ss[ss.length - 1] < LENGTH + 30) {
    const s = ss[ss.length - 1];
    ss.push(s + (s < 24 ? 0.18 : 0.18 + (s - 24) * 0.03) * detail);
  }
  const normalAt = (x: number, s: number): Vec3 => {
    const e = 0.12 + 0.01 * Math.max(0, s - 20);
    return normalize3([-(ridgeHeight(x + e, s) - ridgeHeight(x - e, s)) / (2 * e), 1, (ridgeHeight(x, s + e) - ridgeHeight(x, s - e)) / (2 * e)]);
  };
  const snowAt = (x: number, s: number, n: Vec3) =>
    -0.52 + 0.75 * smoothstep(0.55, 0.95, n[1]) * (0.5 + 0.5 * n1(x * 0.7, s * 0.45)) + 0.75 * fbm(n2, x * 0.35, s * 0.3, 3) + 0.3 * smoothstep(3, 12, Math.abs(x)) * n1(x * 0.1, s * 0.12);
  addGrid(
    xs.length,
    ss.length,
    (i, j) => {
      const s = ss[j] + flankAt(Math.abs(xs[i]));
      const x = crestX(s) + xs[i];
      const lip = j === 0 && Math.abs(x) < 4.4 ? face.hullHeightAt(x, FACE_V.to) : 0;
      return { p: [x, ridgeHeight(x, s), RIDGE_START.z - s + lip], cover: [snowAt(x, s, normalAt(x, s)), 0, 0] };
    },
    mesh,
  );

  const lift = (x: number, s: number): Vec3 => [x, ridgeHeight(x, s) + 0.012 + 0.0015 * s, RIDGE_START.z - s];
  for (let i = 0; i < 6500 / detail; i++) {
    const s = 0.3 + (LENGTH - 8) * hash01(i, 21, SEED) ** 1.9;
    const side = hash01(i, 22, SEED) > 0.5 ? 1 : -1;
    const off = (0.3 + (6 + 0.5 * s) * hash01(i, 23, SEED) ** 1.4) * side;
    const x = crestX(s) + off;
    const n = normalAt(x, s);
    if (s < flankAt(Math.abs(off)) || snowAt(x, s, n) > -0.04 || (Math.abs(off) < CREST && s < 24)) continue;
    const size = 0.09 + 0.028 * (s + Math.abs(off));
    const len = size * (0.8 + 1.8 * hash01(i, 24, SEED));
    const l = Math.hypot(n[0], n[2]) || 1;
    const pts = [0, 1, 2, 3].map((k) => lift(x + (n[0] / l) * len * n[1] * (k / 3), s - (n[2] / l) * len * n[1] * (k / 3)));
    b.add(pts, n, { width: 0.0035 + 0.0013 * (s + Math.abs(off)) * (0.6 + 0.8 * hash01(i, 25, SEED)), rank: 1.1 * hash01(i, 26, SEED) - 0.22, alpha: 0.9 });
  }

  // It is dark inside the cracks.
  const lines = new Map<string, CrackFeature[]>();
  for (const c of ridge.cracks) {
    const id = c.id.split("@")[0];
    lines.set(id, [...(lines.get(id) ?? []), c]);
  }
  for (const line of lines.values()) {
    addGrid(2, line.length, (i, j) => {
      const { position: p, width, taper } = line[j];
      // The first strip reaches down to the ground.
      const down = j === 0 ? 0.5 : 0;
      return { p: [p[0] + (i - 0.5) * (width + taper * down), p[1] - down, p[2] - 0.05], cover: [-1, 0, 1] };
    }, mesh);
  }

  // The flanks: from the front edge of the ridge down past the glacier.
  for (const side of [-1, 1]) {
    const COLUMNS = Math.round(26 / detail);
    const LEVELS = Math.round(20 / detail);
    const edge = (a: number): Vec3 => {
      const d = 3.1 + 8.6 * a;
      return [side * d, ridgeHeight(side * d, flankAt(d)), RIDGE_START.z - flankAt(d)];
    };
    const at = (a: number, h: number): Vec3 => {
      const [x, top, z] = edge(clamp(a, 0, 1));
      const y = lerp(WALL_BREAK.v - 1.5, Math.max(top, WALL_BREAK.v - 1), h);
      const rough = smoothstep(0, 0.25, a) * smoothstep(1, 0.85, h);
      const out = rough * (2.6 * fbm(n1, a * 4 + side * 9, y * 0.13, 3) + 0.35 * n2(Math.round(a * 11 + y * 0.2) * 1.7, Math.round(y * 0.6 + side) * 2.3)) + 0.12 * (top - y) * rough;
      return [x + side * out * 0.75, y, z + out * 0.65];
    };
    const normal = (a: number, h: number): Vec3 => {
      const [p, q, r] = [at(a, h), at(a + 0.02, h), at(a, h + 0.02)];
      return side > 0 ? facetNormal(p, q, r) : facetNormal(p, r, q);
    };
    const snow = (a: number, h: number) => -0.6 + 1.2 * Math.max(0, normal(a, h)[1]) + 0.6 * fbm(n2, a * 6 + side * 3, h * 5, 2);
    addGrid(COLUMNS + 1, LEVELS + 1, (i, j) => {
      const [a, h] = [(side > 0 ? i : COLUMNS - i) / COLUMNS, j / LEVELS];
      return { p: at(a, h), cover: [snow(a, h), 0, 0] };
    }, mesh);
    for (const [cell, width] of [[2.4, 0.05], [0.9, 0.016]]) {
      addBlockInk(b, {
        cell,
        tall: cell * 1.3,
        shear: 0.2 * side,
        wide: 16,
        high: 16,
        width,
        seed: SEED + 11 + side + Math.round(cell * 10),
        at: (q, y) => at(q / 16, y / Math.max(1, edge(clamp(q / 16, 0, 1))[1] - WALL_BREAK.v + 1.5)).map((v, k) => v + (k === 2 ? 0.05 : k === 0 ? side * 0.03 : 0)) as Vec3,
        normal: (q, y) => normal(q / 16, y / 16),
        keep: (q, y) => {
          const a = q / 16;
          const h = y / Math.max(1, edge(clamp(a, 0, 1))[1] - WALL_BREAK.v + 1.5);
          return a > 0.01 && a < 1 && h > 0 && h < 0.98 && snow(a, h) < -0.04;
        },
      });
    }
  }

  // The crest itself, underfoot: cracked blocks.
  addBlockInk(b, {
    cell: 0.62,
    tall: 0.8,
    shear: 0.15,
    wide: CREST,
    high: 24,
    width: 0.012,
    seed: SEED + 5,
    at: (off, s) => lift(crestX(s) + off, s),
    normal: (off, s) => normalAt(crestX(s) + off, s),
    keep: (off, s) => s > 0.1 && snowAt(crestX(s) + off, s, normalAt(crestX(s) + off, s)) < -0.04,
  });

  for (const solid of [...ridge.solids, ...dressing()]) {
    const rings = solid.levels.map((t) => solid.ring(t));
    addSolid(rings, solid.tip, mesh, !solid.id.startsWith("ridge-horn") && hash01(Math.round(solid.tip[2] * 10), 3, SEED) > 0.72);
    inkSolid(b, rings, solid.id);
  }
  return { surface: toSurface(mesh), strokes: b.build() };
}

/** Corners, rim and shading strokes on a stone, on the sides that can be
 *  seen on the way up the ridge. */
function inkSolid(b: StrokeBuilder, rings: Vec3[][], id: string): void {
  const n = rings[0].length;
  const seed = [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7);
  const top = rings[rings.length - 1];
  const dist = 1 + 0.05 * (RIDGE_START.z - top[0][2]);
  const w = (v: number) => v * Math.min(4, dist);
  for (let k = 0; k < n; k++) {
    const [p, q] = [rings[1][k], rings[1][(k + 1) % n]];
    const r = rings[1][(k + n - 1) % n];
    const outward = facetNormal(p, q, rings[2][(k + 1) % n]);
    const before = facetNormal(r, p, rings[2][k]);
    const seam = !id.includes("chockstone") || hash01(k, 79, SEED) > 0.45;
    if (seam && outward[2] + before[2] > 0.1 || (seam && Math.abs(outward[0] - before[0]) > 1)) {
      b.add(rings.slice(1).map((ring) => ring[k]).reverse(), normalize3([outward[0] + before[0], 0.1, outward[2] + before[2]]), { width: w(0.0065), alpha: 0.9 });
    }
    b.add([top[k], [lerp(top[k][0], top[(k + 1) % n][0], 0.5), top[k][1], lerp(top[k][2], top[(k + 1) % n][2], 0.5)], top[(k + 1) % n]], [0, 0.8, 0.6], { width: w(0.0068), alpha: 0.95 });
    if (outward[2] < 0.05 && Math.abs(outward[0]) < 0.5) continue;
    const size = Math.hypot(q[0] - p[0], q[2] - p[2]);
    const tall = top[k][1] - rings[0][k][1];
    const lines = Math.min(46, Math.round(tall / (0.03 * dist)));
    for (let i = 0; i < lines; i++) {
      const h = hash01(seed + k, i, SEED);
      const at = (t: number, across: number): Vec3 => {
        const f = clamp(t, 0, 1) * (rings.length - 1);
        const j = Math.min(rings.length - 2, Math.floor(f));
        const edge = (ring: Vec3[]) => [0, 1, 2].map((c) => lerp(ring[k][c], ring[(k + 1) % n][c], across)) as Vec3;
        const [e0, e1] = [edge(rings[j]), edge(rings[j + 1])];
        return [0, 1, 2].map((c) => lerp(e0[c], e1[c], f - j)) as Vec3;
      };
      const t = 0.12 + (0.85 * (i + h)) / lines;
      const reach = 0.35 + 0.6 * hash01(seed + k, i + 60, SEED);
      const fall = Math.min(0.3, (size / tall) * 0.7);
      b.add([at(t, 0.04), at(t - fall * reach * 0.5, 0.04 + reach * 0.45), at(t - fall * reach, 0.04 + reach * 0.9)], outward, { width: w(0.004), rank: 1.05 * h - 0.12, alpha: 0.9 });
    }
  }
}
