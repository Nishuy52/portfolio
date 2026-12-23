/**
 * The ridge above the ice (SPEC §16b, §18): a winding, broken crest scrambled
 * in first person, past boulders that take the protection, ending at the last
 * belay on one large flake. Its line, and the summit it leads to, are in
 * massif.ts.
 *
 * Shapes are made in the ridge's own axes: x to the right of the way along
 * it, y up, z = -s with `s` the distance along it. Everything that is
 * exported is in stage metres.
 */

import { addBlockInk } from "./blockInk";
import { type CrackFeature, type HornFeature, WALL_BREAK } from "./face";
import type { HornShape } from "./horn";
import { BELAY_AT, CREST_Y, SUMMIT, crestRise, crestX, fromRidge, toRidge, turnFromRidge } from "./massif";
import { type Vec3, clamp01, lerp, normalize3, smoothstep } from "./math";
import { fbm, hash01, makeNoise2D, ridged } from "./noise";
import type { Drawing } from "./scenery";
import { addGrid, addSolid, emptyMesh, middleOf, spreadAxis, toSurface } from "./solids";
import { type Stone, boulder, inkSolid } from "./stones";
import { addSheet, indexIn } from "./sheet";
import { StrokeBuilder } from "./strokes";

const SEED = 9393;
const n1 = makeNoise2D(SEED);
const n2 = makeNoise2D(SEED + 1);

/** The part of the ridge that is drawn, along it. */
const ALONG = { from: -46, to: 104 } as const;

/** Half the width of the crest, which is hardly broader than a boot: more
 *  only where a boulder or the climber has to stand. */
function ledgeAt(s: number, side: 1 | -1, flat: number): number {
  let out = flat;
  for (const { x, s: at, half } of LEDGES) {
    if (x * side > 0) out = Math.max(out, lerp(flat, Math.abs(x) + half, smoothstep(1.35, 0.55, Math.abs(s - at))));
  }
  return out;
}

/** Ground height at (x, s), ridge axes. */
export function ridgeHeight(x: number, s: number): number {
  const off = x - crestX(s);
  const d = Math.abs(off);
  // Where it is gained, a shoulder leans down to the top of the wall.
  const shoulder = off < 0 ? 2.6 * smoothstep(3.6, 1.6, Math.abs(s)) : 0;
  const flat = ledgeAt(s, off > 0 ? 1 : -1, 0.27 + 0.13 * n2(s * 1.3, x > 0 ? 1 : 5) + 0.22 * smoothstep(1.2, 0.5, Math.abs(s - BELAY_AT)));
  const away = Math.max(0, d - flat);
  const drop = Math.max(0, away - shoulder);
  const ribs = (ridged(n2, s * 0.21, d * 0.05, 3) - 0.5) * Math.min(5, drop * 0.7) + (ridged(n1, s * 0.05 + (x > 0 ? 4 : 0), d * 0.018, 2) - 0.45) * Math.min(11, drop * 0.75) * smoothstep(8, 22, s);
  // Broken into angular blocks, more so off the line that is walked.
  const blocks = (0.05 + 0.3 * smoothstep(0.15, 0.5, away)) * n2(Math.round(x * 1.9 + s * 0.6) * 1.7, Math.round(s * 1.5 - x) * 2.3) * smoothstep(0.2, 0.6, d);
  return CREST_Y + crestRise(s) - 0.28 * Math.min(away, shoulder) - 2.35 * drop + 1.05 * drop * smoothstep(5, 40, drop) + ribs + blocks + 0.04 * fbm(n1, x * 2, s * 2, 2);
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
    return ([[r, k + c], [r - c, k], [l + c, k], [l, k + c], [l, f + fl + 0.004], [l + c * 0.3 + fl * 0.6, f + fl * 0.3], [r - c * 0.3 - fr * 0.6, f + fr * 0.3], [r, f + fr + 0.004]] as const).map(([x, s]) => [x, y + slope(x, s), -s] as Vec3);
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
  /** Where a sling seats, as a share of the height. */
  waist?: number;
  /** How much further round it is above the waist, as a share. */
  bulge?: number;
}
/** Where a sling seats: a waist this far up. */
const WAIST = 0.34;

/** 0 at the waist, out to 1 soon above it and back to 0 at the top. */
const swell = (t: number) => smoothstep(0, 0.38, t) * smoothstep(1.15, 0.62, t);

/** A spike standing in the crest: thinner at its waist than just above it,
 *  so a sling stays down. */
function spike(h: SpikeSpec, i: number): Solid & { clearance: number } {
  const { waist = WAIST, bulge = 0.14 } = h;
  const sides = h.shape === "block" ? 8 : 7;
  const square = { spike: 2, flake: 2.6, block: 4.5 }[h.shape];
  const taper = { spike: 0.9, flake: 0.6, block: 0.28 }[h.shape];
  // Its outer side stands on the steep flank and goes down to it.
  const inner = h.x > crestX(h.s) ? -1 : 1;
  const ground = Math.min(...[0, 0.5].flatMap((a) => [-0.5, 0, 0.5].map((b) => ridgeHeight(h.x + inner * a * h.width, h.s + b * h.depth))));
  const base = ground - 0.12;
  const total = h.height + 0.12;
  const corners = Array.from({ length: sides }, (_, k) => {
    const a = ((k + 0.5 + 0.5 * (hash01(k, 31 + i, SEED) - 0.5)) / sides) * Math.PI * 2;
    const round = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / square);
    return [round(Math.cos(a)), -round(Math.sin(a))] as const;
  });
  const size = (k: 0 | 1) => Math.max(...corners.map((c) => c[k])) - Math.min(...corners.map((c) => c[k]));
  const mid = (k: 0 | 1) => (Math.max(...corners.map((c) => c[k])) + Math.min(...corners.map((c) => c[k]))) / 2;
  const girth = (t: number) => 1 + 0.7 * clamp01(1 - t / waist) ** 1.5 + bulge * swell((t - waist) / (1 - waist)) - taper * Math.max(0, (t - waist) / (1 - waist)) ** 1.7;
  const ring = (t: number): Vec3[] =>
    corners.map(([cx, cz]) => [
      h.x + h.lean * total * (t - waist) + ((cx - mid(0)) / size(0)) * h.width * girth(t),
      base + total * t,
      -h.s + ((cz - mid(1)) / size(1)) * h.depth * girth(t),
    ]);
  const top = middleOf(ring(1));
  const seat = ring(waist);
  const clearance = Math.min(...seat.map((p) => p[1] - ridgeHeight(p[0], -p[2])));
  return { id: `ridge-horn-${i}`, ring, tip: [top[0], top[1] + 0.02, top[2]], levels: [-1.6 / total, 0, 0.35, 0.7, 1].map((q, i) => (i ? q * waist : q)).concat([0.18, 0.4, 0.64, 0.85, 1].map((q) => lerp(waist, 1, q))), clearance };
}

/** The boulders the way winds round, and lesser horns. x is from the crest.
 *  The first carries the progress capture where the ridge is gained: a
 *  mushroom, so that a sling cinched round its waist cannot come off. */
const SPIKES: readonly SpikeSpec[] = [
  { shape: "block", x: 0.98, s: 2.75, width: 0.62, depth: 0.46, height: 1.4, lean: 0.02, waist: 0.62, bulge: 0.36 },
  { shape: "block", x: -0.98, s: 6.3, width: 0.5, depth: 0.4, height: 1.3, lean: -0.05, waist: 0.6 },
  { shape: "spike", x: 0.8, s: 8.3, width: 0.3, depth: 0.24, height: 0.8, lean: 0.1, waist: 0.5 },
  { shape: "flake", x: -0.92, s: 11.6, width: 0.6, depth: 0.22, height: 1.0, lean: -0.08, waist: 0.5 },
  { shape: "block", x: -1.15, s: 13.2, width: 0.9, depth: 0.8, height: 1.35, lean: 0.04, waist: 0.5 },
  { shape: "spike", x: 0.88, s: 17.3, width: 0.3, depth: 0.24, height: 0.85, lean: 0.1, waist: 0.5 },
  { shape: "flake", x: -0.85, s: 21.1, width: 0.5, depth: 0.2, height: 0.9, lean: 0.12, waist: 0.5 },
];

/** Boulders split by a crack: [middle x, s, crack width at the top,
 *  narrowing per metre down, block widths, height]. */
const CRACKED: readonly { x: number; s: number; width: number; taper: number; left: number; right: number; height: number }[] = [
  { x: 1.15, s: 9.6, width: 0.05, taper: 0.008, left: 0.6, right: 0.7, height: 1.3 },
  { x: 1.2, s: 15.0, width: 0.046, taper: 0.006, left: 0.66, right: 0.75, height: 1.55 },
  { x: -1.12, s: 18.7, width: 0.034, taper: 0.01, left: 0.6, right: 0.5, height: 1.2 },
];

/** Where the crest has to be broad enough for them, `half` past their
 *  middle. */
const LEDGES = [...SPIKES.map((b) => ({ x: b.x, s: b.s, half: 0.05 })), ...CRACKED.map((b) => ({ x: b.x, s: b.s + 0.45, half: 0.05 })), { x: 1.3, s: BELAY_AT, half: 0.2 }];

/* ---------- features ---------- */

/** The last belay: one large flake standing clear of everything, with a
 *  sling dropped over it. */
export interface FlakeFeature {
  kind: "flake";
  id: "last-belay-flake";
  /** Front of the flake at the sling, towards the climber. */
  position: Vec3;
  normal: Vec3;
  /** At the sling: across, and through it; and its height above that,
   *  metres. */
  width: number;
  depth: number;
  height: number;
  tip: Vec3;
  sling: {
    /** Stage height of the sling: the flake is wider just above. */
    v: number;
    centre: Vec3;
    /** Clear space behind it. */
    gap: number;
    /** The flake's section there: the path of the sling. Closed, convex,
     *  level, anticlockwise from above. */
    outline: readonly Vec3[];
    /** Length once round it, metres. */
    length: number;
  };
  /** Unit direction it holds: down and back towards the climber. */
  load: Vec3;
}
export interface RidgeHornFeature extends HornFeature {
  id: `ridge-horn-${number}`;
}
export type RidgeFeature = CrackFeature | RidgeHornFeature | FlakeFeature;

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

export interface HornShapeData {
  outline: [number, number][];
  height: number;
  gap: number;
  lean: number;
  sections: { y: number; outline: [number, number][] }[];
}

export interface Ridge {
  /** Ground height at (x, z), stage metres. */
  heightAt(x: number, z: number): number;
  readonly horns: readonly RidgeHornFeature[];
  readonly cracks: readonly CrackFeature[];
  readonly flake: FlakeFeature;
  readonly stance: BelayStance;
  /** Everything within `radius` metres of a point, nearest first. */
  featuresNear(p: Vec3, radius: number, kinds?: readonly RidgeFeature["kind"][]): RidgeFeature[];
  /** The real shape of a horn or the flake, as gear's `Horn` has it: from the
   *  middle of its section at the sling line, z out along `normal`. */
  hornShapeOf(id: RidgeHornFeature["id"] | FlakeFeature["id"]): HornShapeData;
  /** The rock itself, in ridge axes. */
  readonly solids: readonly Solid[];
}

/** The last belay: a flake standing off the front of a buttress, beside the
 *  way. Sizes at the sling line, metres, as gear's flakeHorn has them: the
 *  cord fits, and its master point then hangs `drop` below that line. `up`:
 *  the sling line over the feet; `off`: from the climber to the flake; and
 *  it stands `aside` of the way on, radians left +: on the right, on the
 *  far side of the crest, clear of the view as it pulls out. */
export const BELAY_FLAKE = { width: 0.8, depth: 0.22, height: 0.7, gap: 0.09, lean: 0.12, root: 0.6, drop: 1.12, up: 2.1, off: 1.3, aside: -1.55 } as const;

/** They are made straight ahead of the climber (x right, y up, z back
 *  towards them, from the feet), then turned to where they stand. */
const [BC, BS] = [Math.cos(BELAY_FLAKE.aside), Math.sin(BELAY_FLAKE.aside)];
const besideBelay = ([x, y, z]: Vec3): Vec3 => [x * BC + z * BS + crestX(BELAY_AT), y + ridgeHeight(crestX(BELAY_AT), BELAY_AT), z * BC - x * BS - BELAY_AT];
const turnBeside = ([x, y, z]: Vec3): Vec3 => [x * BC + z * BS, y, z * BC - x * BS];

function lastFlake(): Solid {
  const { width, depth, height, gap, lean, root, up, off } = BELAY_FLAKE;
  const total = root + height;
  const sling = root / total;
  const N = 11;
  const corners = Array.from({ length: N }, (_, k) => {
    const a = ((k + 0.5 + 0.6 * (hash01(k, 91, SEED) - 0.5)) / N) * Math.PI * 2;
    const round = (v: number, p: number) => Math.sign(v) * Math.abs(v) ** p;
    return [round(Math.cos(a), 0.85), -round(Math.sin(a), 0.7)] as const;
  });
  const range = (k: 0 | 1) => [Math.min(...corners.map((c) => c[k])), Math.max(...corners.map((c) => c[k]))];
  const [[x0, x1], [z0, z1]] = [range(0), range(1)];
  const ring = (t: number): Vec3[] => {
    const above = Math.max(0, (t - sling) / (1 - sling));
    const below = Math.max(0, 1 - t / sling);
    return corners.map(([cx, cz], k) => {
      const [a, c] = [(cx - x0) / (x1 - x0) - 0.5, (cz - z0) / (z1 - z0) - 0.5];
      const chip = above > 0.1 ? 0.9 + 0.14 * hash01(k, 92 + Math.round(t * 11), SEED) : 1;
      const side = a < 0 ? 1 - 0.95 * smoothstep(0.35, 1, above) : 1 - 0.35 * above ** 2;
      const x = a * width * (1 + 0.1 * Math.sin(Math.PI * Math.min(1, above * 1.6)) * (above < 0.625 ? 1 : 0) - 0.15 * below) * side * chip + lean * total * (t - sling);
      // Thinner to the top; its foot runs back into the buttress.
      const thick = depth * (1 - 0.55 * above ** 1.4);
      return [x, up + total * (t - sling) + 0.3 * a * width * smoothstep(0.5, 1, above), -off + c * thick - (gap + depth * 1.05) * smoothstep(0.1, 1, below)];
    });
  };
  const top = middleOf(ring(1));
  return {
    id: "last-belay-flake",
    levels: [0, 0.25, 0.5, 0.75, 1].map((q) => q * sling).concat([0.12, 0.3, 0.45, 0.6, 0.75, 0.9, 1].map((q) => lerp(sling, 1, q))),
    ring: (t) => ring(t).map(besideBelay),
    tip: besideBelay([top[0], top[1] + 0.05, top[2]]),
  };
}

/** The rock it leans on: clear below the flake, for the anchor and hands. */
function buttress(): Solid {
  const { depth, gap, up, off } = BELAY_FLAKE;
  const front = off + depth / 2 + gap;
  const made = box({ id: "last-belay-buttress", left: [-0.95, -0.7], right: [1.0, 0.72], front, back: front + 1.3, bottom: -3.4, top: up + 0.42, seed: 77, broken: "right" });
  return { ...made, ring: (t) => made.ring(t).map(besideBelay), tip: besideBelay(made.tip) };
}

export function createRidge(): Ridge {
  const solids: Solid[] = [];
  const cracks: CrackFeature[] = [];
  const zOf = (s: number) => -s;

  /** Two blocks either side of a crack. Listed every 0.2 m up it. */
  const crackPair = (id: string, x: number, s: number, bottom: number, height: number, width: number, taper: number, depth: number, l: number, r: number, seed: number) => {
    const half = (t: number) => (width - taper * height * (1 - t)) / 2;
    const sink = 1.6;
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
  CRACKED.forEach((c, i) => crackPair(`ridge-crack-${i}`, c.x + crestX(c.s), c.s, Math.min(...[0, 0.3, 0.6].map((o) => ridgeHeight(crestX(c.s) + c.x - Math.sign(c.x) * o, c.s + 0.1))) - 0.05, c.height, c.width, c.taper, 1.1, c.left, c.right, 40 + i * 2));

  const spikes = SPIKES.map((h, i) => {
    const made = spike({ ...h, x: h.x + crestX(h.s) }, i);
    return { ...made, spec: h, outline: made.ring(h.waist ?? WAIST) };
  });
  solids.push(...spikes);
  const horns = spikes.map((q): RidgeHornFeature => {
    const { outline } = q;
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
  const flat = lastFlake();
  solids.push(flat, buttress());
  const { up, off, root, height: over, depth, drop, gap } = BELAY_FLAKE;
  const outline = flat.ring(root / (root + over));
  const flake: FlakeFeature = {
    kind: "flake",
    id: "last-belay-flake",
    position: besideBelay([0, up, -off + depth / 2]),
    normal: turnBeside([0, 0, 1]),
    width: BELAY_FLAKE.width,
    depth,
    height: over,
    tip: flat.tip,
    sling: {
      v: outline[0][1],
      centre: besideBelay([0, up, -off]),
      gap,
      outline,
      length: outline.reduce((sum, p, i) => sum + Math.hypot(p[0] - outline[(i + 1) % outline.length][0], p[2] - outline[(i + 1) % outline.length][2]), 0),
    },
    load: turnBeside(normalize3([0, -1, 0.12])),
  };
  const feet = besideBelay([0, 0, 0]);
  const stance: BelayStance = {
    id: "last-belay",
    feet: fromRidge(feet),
    eye: fromRidge([feet[0], feet[1] + 1.5, feet[2]]),
    facing: turnFromRidge(turnBeside([0, 0, -1])),
    masterPoint: fromRidge(besideBelay([0, up - drop, -off + depth / 2 + 0.03])),
  };

  const placed = { horns: horns.map(ontoStage), cracks: cracks.map(ontoStage), flake: ontoStage(flake) };
  const all: RidgeFeature[] = [...placed.horns, ...placed.cracks, placed.flake];
  return {
    heightAt: (x, z) => {
      const [rx, , rz] = toRidge([x, 0, z]);
      return ridgeHeight(rx, -rz);
    },
    ...placed,
    stance,
    featuresNear: (p, radius, kinds) =>
      all
        .filter((f) => !kinds || kinds.includes(f.kind))
        .map((f) => ({ f, d: Math.hypot(f.position[0] - p[0], f.position[1] - p[1], f.position[2] - p[2]) }))
        .filter((q) => q.d <= radius)
        .sort((a, b) => a.d - b.d)
        .map((q) => q.f),
    hornShapeOf: (id) => {
      const f = all.find((q) => q.id === id) as RidgeHornFeature | FlakeFeature;
      const solid = solids.find((q) => q.id === id)!;
      const [nx, , nz] = f.normal;
      const [ox, oy, oz] = f.sling.centre;
      const section = (t: number) => {
        const ring = solid.ring(t).map(fromRidge);
        return { y: middleOf(ring)[1] - oy, outline: ring.map(([x, , z]): [number, number] => [(x - ox) * nz - (z - oz) * nx, (x - ox) * nx + (z - oz) * nz]) };
      };
      const sections = solid.levels.map(section);
      const height = f.tip[1] - oy;
      const { outline } = sections.reduce((a, q) => (Math.abs(q.y) < Math.abs(a.y) ? q : a));
      return { outline, height, gap: f.sling.gap, lean: ((f.tip[0] - ox) * nz - (f.tip[2] - oz) * nx) / height, sections };
    },
    solids,
  };
}

/** A feature made in ridge axes, in stage metres. */
function ontoStage<F extends RidgeFeature>(f: F): F {
  const out = { ...f, position: fromRidge(f.position), normal: turnFromRidge(f.normal) } as F;
  if ("tip" in out) out.tip = fromRidge(out.tip);
  if ("load" in out) out.load = turnFromRidge(out.load);
  if ("sling" in out) out.sling = { ...out.sling, centre: fromRidge(out.sling.centre), outline: out.sling.outline.map(fromRidge) };
  return out;
}

/* ---------- drawing ---------- */

/** Loose stones that only dress the crest. */
function dressing(): Stone[] {
  const out: Stone[] = [];
  const add = (x: number, s: number, w: number, h: number, i: number) => {
    // Bedded in: its foot is below the ground all round.
    const low = Math.min(...[-0.4, 0, 0.4].flatMap((a) => [-0.4, 0, 0.4].map((c) => ridgeHeight(x + a * w, s + c * w))));
    const root = ridgeHeight(x, s) - low;
    out.push(boulder([x, low - 0.1, -s], [w, h + 0.1 + root, w * (0.6 + 0.4 * hash01(i, 5, SEED))], 100 + i));
  };
  // Broken blocks where the shoulder meets the top of the wall, with a gap
  // for the way up.
  for (let i = 0; i < 22; i++) {
    const [x, , z] = toRidge([-5.2 + 0.5 * i + 0.3 * hash01(i, 1, SEED), 0, -WALL_BREAK.setback - 0.75 - 0.5 * hash01(i, 4, SEED)]);
    const w = 0.4 + 0.65 * hash01(i, 2, SEED);
    const wide = fromRidge([x, 0, z])[0];
    if (wide + w / 2 > -0.45 && wide - w / 2 < 0.95) continue;
    add(x, -z, w, 0.25 + 0.5 * hash01(i, 3, SEED), i);
  }
  // Gendarmes and tilted blocks standing on the edge itself: beside the
  // boots as far as the belay, anywhere on it further on.
  for (let i = 0; i < 190; i++) {
    const s = -30 + 0.62 * i + 0.5 * hash01(i, 11, SEED);
    if (s > SUMMIT.s - 2) break;
    const side = hash01(i, 12, SEED) > 0.5 ? 1 : -1;
    const walked = s > -2.4 && s < BELAY_AT + 2.5;
    const far = walked ? 1 : 1 + 0.03 * Math.abs(s - (s < 0 ? 0 : BELAY_AT));
    const w = (0.22 + 0.5 * hash01(i, 14, SEED) ** 1.6) * far;
    const off = walked ? 0.36 + w / 2 + 0.25 * hash01(i, 13, SEED) : 0.4 * hash01(i, 13, SEED);
    if (Math.abs(s) < 2.6 && side < 0) continue;
    // The belay stands on the right.
    if (Math.abs(s - BELAY_AT) < 2.2 && side > 0) continue;
    if ([...SPIKES, ...CRACKED].some((q) => Math.abs(q.s - s) < 1.25 && q.x * side > 0)) continue;
    add(crestX(s) + side * off, s, w, w * (0.7 + 1.3 * hash01(i, 15, SEED)), 30 + i);
  }
  return out;
}

/** The ground beside the ridge stops behind the climbed wall. */
function leftLimit(s: number): number {
  return -(2.45 + 0.4226 * s) / 0.9063;
}

/** The dark in a crack starts this deep, behind what is placed in it. */
const DARK = 0.15;
/** Half the width of the broken rock along the top. */
const CREST = 0.95;

export function drawRidge(ridge: Ridge, detail: number): Drawing {
  const mesh = emptyMesh();
  const b = new StrokeBuilder();
  const xs = spreadAxis(0.16 * detail, 3.2, 90, 1.13);
  const ss: number[] = [ALONG.from];
  while (ss[ss.length - 1] < ALONG.to) {
    const s = ss[ss.length - 1];
    const off = Math.max(0, -3 - s, s - BELAY_AT - 5);
    ss.push(s + (0.18 + off * 0.03) * detail);
  }
  const normalAt = (x: number, s: number): Vec3 => {
    const e = 0.12 + 0.01 * Math.max(0, s - 20);
    return normalize3([-(ridgeHeight(x + e, s) - ridgeHeight(x - e, s)) / (2 * e), 1, (ridgeHeight(x, s + e) - ridgeHeight(x, s - e)) / (2 * e)]);
  };
  // The wind keeps the crest itself nearly bare.
  const snowAt = (x: number, s: number, n: Vec3) =>
    -0.52 - 0.7 * smoothstep(0.62, 0.34, n[1]) - 0.42 * smoothstep(2.4, 0.9, Math.abs(x - crestX(s))) + 0.75 * smoothstep(0.55, 0.95, n[1]) * (0.5 + 0.5 * n1(x * 0.7, s * 0.45)) + 0.75 * fbm(n2, x * 0.35, s * 0.3, 3) + 0.3 * smoothstep(3, 12, Math.abs(x)) * n1(x * 0.1, s * 0.12);
  const sheet = addSheet(
    xs.length,
    ss.length,
    (i, j) => {
      const s = ss[j];
      const x = Math.max(crestX(s) + xs[i], leftLimit(s));
      return { p: [x, ridgeHeight(x, s), -s], cover: [snowAt(x, s, normalAt(x, s)), 0, 0] };
    },
    mesh,
  );

  const lift = (x: number, s: number): Vec3 => {
    const [px, y, z] = sheet.at(indexIn(xs, x - crestX(s)), indexIn(ss, s));
    return [px, y + 0.012 + 0.0015 * Math.max(0, s), z];
  };
  for (let i = 0; i < 7500 / detail; i++) {
    const far = hash01(i, 21, SEED) ** 1.9;
    const s = hash01(i, 27, SEED) < 0.14 ? -2 - 40 * far : 0.3 + (ALONG.to - 14) * far;
    const side = hash01(i, 22, SEED) > 0.5 ? 1 : -1;
    const off = (0.3 + (6 + 0.5 * s) * hash01(i, 23, SEED) ** 1.4) * side;
    const x = crestX(s) + off;
    const n = normalAt(x, s);
    if (x < leftLimit(s) || snowAt(x, s, n) > -0.04 || (Math.abs(off) < CREST && s > -3 && s < BELAY_AT + 5)) continue;
    const size = 0.09 + 0.028 * (Math.abs(s) + Math.abs(off));
    const len = size * (0.8 + 1.8 * hash01(i, 24, SEED));
    const l = Math.hypot(n[0], n[2]) || 1;
    const pts = [0, 1, 2, 3].map((k) => lift(x + (n[0] / l) * len * n[1] * (k / 3), s - (n[2] / l) * len * n[1] * (k / 3)));
    b.add(pts, n, { width: 0.0035 + 0.0013 * (Math.abs(s) + Math.abs(off)) * (0.6 + 0.8 * hash01(i, 25, SEED)), rank: 1.1 * hash01(i, 26, SEED) - 0.22, alpha: 0.9 });
  }

  // It is dark inside the cracks.
  const lines = new Map<string, CrackFeature[]>();
  for (const c of ridge.cracks) {
    const id = c.id.split("@")[0];
    lines.set(id, [...(lines.get(id) ?? []), c]);
  }
  for (const line of lines.values()) {
    addGrid(2, line.length, (i, j) => {
      const { position, width, taper } = line[j];
      const p = toRidge(position);
      // The first strip reaches down to the ground.
      const down = j === 0 ? 0.5 : 0;
      return { p: [p[0] + (i - 0.5) * (width + taper * down), p[1] - down, p[2] - DARK], cover: [-1, 0, 1] };
    }, mesh);
  }

  // The crest itself, underfoot: cracked blocks.
  addBlockInk(b, {
    cell: 0.4,
    tall: 0.55,
    shear: 0.15,
    wide: CREST,
    high: BELAY_AT + 7,
    width: 0.017,
    seed: SEED + 5,
    at: (off, q) => lift(crestX(q - 2) + off, q - 2),
    normal: (off, q) => normalAt(crestX(q - 2) + off, q - 2),
    keep: (off, q) => crestX(q - 2) + off > leftLimit(q - 2) && snowAt(crestX(q - 2) + off, q - 2, normalAt(crestX(q - 2) + off, q - 2)) < -0.04,
  });

  // Its two edges, hard and broken: where the flanks fall away.
  for (const side of [-1, 1] as const) {
    let run: Vec3[] = [];
    let widths: number[] = [];
    const flush = () => {
      if (run.length > 2) b.add(run, [0, 0.8, 0.6], { width: widths, alpha: 0.95 });
      [run, widths] = [[], []];
    };
    for (let k = 0, s = -30; s < SUMMIT.s; k++, s += 0.28 + 0.012 * Math.max(0, s - BELAY_AT)) {
      const x = crestX(s) + side * (ledgeAt(s, side, 0.3) + 0.06 * (hash01(k, 51 + side, SEED) - 0.5));
      if (hash01(k, 53 + side, SEED) < 0.16 || x < leftLimit(s) || snowAt(x, s, normalAt(x, s)) > -0.03) {
        flush();
        continue;
      }
      run.push(lift(x, s));
      widths.push((0.013 + 0.014 * hash01(k, 55, SEED)) * (1 + 0.03 * Math.max(0, Math.abs(s) - 8)));
    }
    flush();
  }

  const stones = [...ridge.solids.map((s) => ({ id: s.id, rings: s.levels.map((t) => s.ring(t)), tip: s.tip })), ...dressing().map((s, i) => ({ id: `stone-${i}`, ...s }))];
  for (const { id, rings, tip } of stones) {
    addSolid(rings, tip, mesh, id.startsWith("stone") && hash01(Math.round(tip[2] * 10), 3, SEED) > 0.5);
    inkSolid(b, rings, id, 1 + 0.05 * Math.max(0, -tip[2]));
  }
  const surface = toSurface(mesh);
  const strokes = b.build();
  for (const [list, move] of [[surface.position, fromRidge], [surface.normal, turnFromRidge], [strokes.position, fromRidge], [strokes.direction, turnFromRidge], [strokes.normal, turnFromRidge]] as const) {
    for (let i = 0; i < list.length; i += 3) list.set(move([list[i], list[i + 1], list[i + 2]]), i);
  }
  return { surface, strokes };
}
