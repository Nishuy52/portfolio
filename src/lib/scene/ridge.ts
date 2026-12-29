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
import { type CrackFeature, FACE_V, type Face, type HornFeature, WALL_BREAK, WALL_TOP, createFace } from "./face";
import type { HornShape } from "./horn";
import { BELAY_AT, CREST_Y, SCRAMBLE, SUMMIT, crestRise, crestX, fromRidge, recede, ridgeFront, skylineAt, snowHeightAt, toRidge, turnFromRidge } from "./massif";
import { type Vec3, clamp01, lerp, lerp3, normalize3, smoothstep } from "./math";
import { fbm, hash01, makeNoise2D, ridged } from "./noise";
import type { Drawing } from "./scenery";
import { addGrid, addSolid, emptyMesh, facetNormal, middleOf, spreadAxis, toSurface } from "./solids";
import { type Stone, boulder, inkFacets, inkSolid } from "./stones";
import { addSheet, indexIn } from "./sheet";
import { StrokeBuilder } from "./strokes";

const SEED = 9393;
const n1 = makeNoise2D(SEED);
const n2 = makeNoise2D(SEED + 1);

/** The part of the ridge that is drawn, along it. */
const ALONG = { from: -46, to: 104 } as const;

/** Half the width of the crest, which is hardly broader than a boot. The
 *  boulders stand astride the flank, so it reaches only as far as their near
 *  side; the climber's stand at the last belay is a little wider. */
function ledgeAt(s: number, side: 1 | -1, flat: number): number {
  let out = flat;
  for (const { x, s: at, half } of LEDGES) {
    if (x * side > 0) out = Math.max(out, lerp(flat, Math.abs(x) + half, smoothstep(0.95, 0.35, Math.abs(s - at))));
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
  // It comes down behind the mountain's face beside the climbed wall.
  const [wide, , near] = fromRidge([x, 0, -s]);
  const past = Math.max(0, near - ridgeFront(wide));
  return CREST_Y + crestRise(s) - Math.min(38, 9 * past ** 1.3) - 0.28 * Math.min(away, shoulder) - 2.35 * drop + 1.05 * drop * smoothstep(5, 40, drop) + ribs + blocks + 0.04 * fbm(n1, x * 2, s * 2, 2);
}

/** Hidden behind the face, or under the snow. */
function isBuried(x: number, s: number): boolean {
  const [wide, y, near] = fromRidge([x, ridgeHeight(x, s), -s]);
  return near > ridgeFront(wide) + 0.6 || (near > -SCRAMBLE.to - recede(wide) && y < snowHeightAt(wide, near) - 0.6);
}

/* ---------- the brow ---------- */

/** From the top edge of the climbed wall the rock goes on back and up to the
 *  crest, over this width. Stage metres. */
const BROW = 6.8;
/** The front of the climbed wall, `down` metres under its top edge. */
const topEdge = (() => {
  let face: Face | undefined;
  return (x: number, down = 0) => (face ??= createFace()).hullHeightAt(x, FACE_V.to - down) - WALL_BREAK.setback;
})();
/** It breaks off over the edge in blocks, some lower than others. */
function browDrop(x: number): number {
  const at = x * 1.25 + 0.3;
  const block = Math.floor(at);
  return 0.05 + 0.3 * hash01(block, 71, SEED) ** 1.3 + 0.12 * (hash01(block, 72, SEED) - 0.5) * (at - block);
}
/** The brow at `t`, 0 the edge of the wall to 1 the crest. */
function brow(x: number, t: number): Vec3 {
  const edge = topEdge(x);
  const crest = skylineAt(x);
  const deep = Math.max(0.9, edge - crest.z);
  const z = edge + 0.05 - deep * t;
  const over = smoothstep(0, 0.12, t) * smoothstep(1, 0.8, t);
  // Its blocks go with the wall, wherever that stands.
  const w = z + WALL_BREAK.setback - 52;
  const block = 0.2 * n2(Math.round(x * 1.5 + w * 0.5) * 1.7, Math.round(w * 1.7 - x * 0.4) * 2.3) + 0.07 * n2(Math.round(x * 3.1 - w) * 1.3, Math.round(w * 2.9 + x) * 2.9);
  // Its ends and its back run in under the rock beside and behind.
  const under = 0.45 * smoothstep(0.75, 1, t) + 2.5 * smoothstep(BROW - 1.6, BROW, Math.abs(x)) * t;
  return [x, lerp(WALL_TOP - 0.01, crest.y, t ** 0.9) + block * over - under, z];
}
/** Ground height at (x, s), ridge axes: the crest and its flanks, or the brow
 *  before it. */
function groundHeight(x: number, s: number): number {
  const [wide, , z] = fromRidge([x, 0, -s]);
  const ridge = ridgeHeight(x, s);
  if (Math.abs(wide) > BROW || s > 9 || s < -9) return ridge;
  const edge = topEdge(wide);
  const t = (edge + 0.05 - z) / Math.max(0.9, edge - skylineAt(wide).z);
  return t < 0 || t > 1 ? ridge : Math.max(ridge, brow(wide, t)[1]);
}

/* ---------- stones ---------- */

export interface Solid {
  id: string;
  /** Convex horizontal section at height fraction t, anticlockwise from above. */
  ring(t: number): Vec3[];
  tip: Vec3;
  /** Height fractions to build the mesh from. */
  levels: readonly number[];
  /** Its faces are planes: shaded each on its own. */
  crisp?: boolean;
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
  /** How much further round it is at the foot, as a share. */
  foot?: number;
  /** How far its front falls back below the waist, metres, so that a sling
   *  hangs from it freely instead of being held open across its face. */
  undercut?: number;
  /** Turned this far left from facing back along the ridge, radians. */
  turned?: number;
}
/** The rock goes this far down into the flank it stands on. */
const ROOT = 2.6;
/** Where a sling seats: a waist this far up. */
const WAIST = 0.34;

/** 0 at the waist, out to 1 soon above it and back to 0 at the top. */
const swell = (t: number) => smoothstep(0, 0.38, t) * smoothstep(1.15, 0.62, t);

/** A spike standing in the crest: thinner at its waist than just above it,
 *  so a sling stays down. */
function spike(h: SpikeSpec, i: number): Solid & { clearance: number } {
  const { waist = WAIST, bulge = 0.14, foot = 0.7, undercut = 0 } = h;
  const sides = h.shape === "block" ? 8 : 7;
  const square = { spike: 2, flake: 2.6, block: 4.5 }[h.shape];
  const taper = { spike: 0.9, flake: 0.6, block: 0.28 }[h.shape];
  // It rises from the crest; its outer side goes down the steep flank.
  const ground = CREST_Y + crestRise(h.s) - 0.08;
  const base = ground - 0.12;
  const total = h.height + 0.12;
  const corners = Array.from({ length: sides }, (_, k) => {
    const a = ((k + 0.5 + 0.5 * (hash01(k, 31 + i, SEED) - 0.5)) / sides) * Math.PI * 2;
    const round = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / square);
    return [round(Math.cos(a)), -round(Math.sin(a))] as const;
  });
  const size = (k: 0 | 1) => Math.max(...corners.map((c) => c[k])) - Math.min(...corners.map((c) => c[k]));
  const mid = (k: 0 | 1) => (Math.max(...corners.map((c) => c[k])) + Math.min(...corners.map((c) => c[k]))) / 2;
  const girth = (t: number) => 1 + foot * clamp01(1 - t / waist) ** 1.5 + bulge * swell((t - waist) / (1 - waist)) - taper * Math.max(0, (t - waist) / (1 - waist)) ** 1.7;
  const [c, sn] = [Math.cos(h.turned ?? 0), Math.sin(h.turned ?? 0)];
  // Every corner is broken in its own way. At the waist they are where the
  // sling lies.
  const r = (k: number, m: number) => hash01(k * 11 + m, 231 + i, SEED);
  const break_ = 2 * Math.PI * r(0, 1);
  const cut = { spike: 0.3, flake: 0.42, block: 0.5 }[h.shape];
  const rough = corners.map(([cx, cz], k) => {
    // On the side of the way the foot stays clear of it.
    const across = (cx * c + cz * sn) * Math.sign(h.x);
    return {
      foot: (0.55 + 1.1 * r(k, 2)) * (across < -0.2 ? 0.5 : 1),
      root: across < -0.2 ? 0.12 : 0.3 + 0.35 * r(k, 3),
      bulge: 1 + 0.5 * r(k, 4),
      taper: 0.12 + 0.45 * r(k, 5) + (h.shape === "block" ? 0.12 : 0),
      // The top broke off along a slanting plane, and not cleanly.
      low: cut * (0.62 * (0.5 + 0.5 * Math.cos(Math.atan2(cz, cx) - break_)) + 0.38 * r(k, 6)),
      step: r(k, 7),
    };
  });
  const ring = (t: number): Vec3[] =>
    corners.map(([cx, cz], k) => {
      const q = rough[k];
      const [below, above] = [clamp01(1 - t / waist), Math.max(0, (t - waist) / (1 - waist))];
      const wide = 1 + foot * q.foot * below ** 1.3 + (q.root * Math.max(0, -t) * total) / h.width + bulge * q.bulge * swell(above) - taper * Math.max(0, above) ** 1.7 - q.taper * smoothstep(0.6, 1, above) * (0.6 + 0.4 * Math.round(q.step));
      const x = h.lean * total * (t - waist) + ((cx - mid(0)) / size(0)) * h.width * Math.max(0.1, wide);
      // Steep in front: it widens to the sides and behind. Where a sling
      // hangs from it the front falls back, and comes out again at the foot.
      const hollow = undercut * smoothstep(0, 0.6, below) * smoothstep(1.25, 0.7, below);
      const z = ((cz - mid(1)) / size(1)) * h.depth * Math.max(0.1, wide) - 0.5 * h.depth * Math.max(0, girth(Math.min(t, waist)) - 1) - hollow;
      return [h.x + x * c + z * sn, base + total * (t - (1 - waist) * q.low * above ** 2.2), -h.s + z * c - x * sn];
    });
  const last = ring(1);
  const peak = last.reduce((a, p) => (p[1] > a[1] ? p : a));
  const top = middleOf(last).map((v, k) => lerp(v, peak[k], 0.4)) as Vec3;
  const seat = ring(waist);
  const clearance = seat[0][1] - ground;
  return { id: `ridge-horn-${i}`, ring, tip: [top[0], top[1] + 0.02, top[2]], levels: [-ROOT / total, 0, 0.35, 0.7, 1].map((q, i) => (i ? q * waist : q)).concat([0.2, 0.45, 0.68, 0.88, 1].map((q) => lerp(waist, 1, q))), clearance, crisp: true };
}

/** The capture boulder faces the way, a little back towards the second, so
 *  that the rope runs through the pulley along the crest and past the rock. */
const CAPTURE_TURN = -(70 * Math.PI) / 180;

/** The boulders the way winds round, and lesser horns. x is from the crest.
 *  The first carries the progress capture where the ridge is gained: a
 *  mushroom, so that a sling cinched round its waist cannot come off. */
const SPIKES: readonly SpikeSpec[] = [
  { shape: "block", x: 0.92, s: 2.75, width: 0.5, depth: 0.4, height: 1.4, lean: 0.02, waist: 0.62, bulge: 0.4, turned: CAPTURE_TURN },
  { shape: "block", x: -0.74, s: 6.3, width: 0.34, depth: 0.24, height: 1.4, lean: -0.05, waist: 0.7, foot: 0.2, undercut: 0.42 },
  { shape: "spike", x: 0.8, s: 8.3, width: 0.3, depth: 0.24, height: 0.8, lean: 0.1, waist: 0.5 },
  { shape: "flake", x: -0.92, s: 11.6, width: 0.6, depth: 0.22, height: 1.0, lean: -0.08, waist: 0.5 },
  { shape: "block", x: -1.15, s: 13.2, width: 0.9, depth: 0.8, height: 1.35, lean: 0.04, waist: 0.5 },
  // Handholds for the second, either side in turn.
  { shape: "spike", x: 0.44, s: 17.3, width: 0.32, depth: 0.28, height: 1.06, lean: 0.04, waist: 0.5 },
  { shape: "flake", x: -0.42, s: 17.75, width: 0.26, depth: 0.22, height: 0.70, lean: -0.04, waist: 0.5 },
  { shape: "spike", x: 0.45, s: 18.3, width: 0.3, depth: 0.3, height: 1.00, lean: 0.06, waist: 0.5 },
  { shape: "spike", x: 0.46, s: 19.3, width: 0.34, depth: 0.3, height: 1.12, lean: 0.03, waist: 0.5 },
  { shape: "flake", x: -0.42, s: 19.65, width: 0.26, depth: 0.22, height: 0.68, lean: -0.05, waist: 0.5 },
  { shape: "spike", x: 0.45, s: 20.25, width: 0.3, depth: 0.26, height: 0.94, lean: 0.05, waist: 0.5 },
  { shape: "flake", x: -0.44, s: 20.75, width: 0.26, depth: 0.22, height: 0.68, lean: -0.03, waist: 0.5 },
];

/** Boulders split by a crack: [middle x, s, crack width at the top,
 *  narrowing per metre down, block widths, height]. */
const CRACKED: readonly { x: number; s: number; width: number; taper: number; left: number; right: number; height: number }[] = [
  { x: 1.15, s: 9.6, width: 0.05, taper: 0.008, left: 0.6, right: 0.7, height: 1.3 },
  { x: 1.2, s: 15.0, width: 0.046, taper: 0.006, left: 0.66, right: 0.75, height: 1.55 },
];

/** Where the crest has to reach out to them, `half` past their middle. */
const LEDGES = [...SPIKES.map((b) => ({ x: b.x, s: b.s, half: -0.42 * b.width })), ...CRACKED.map((b) => ({ x: b.x, s: b.s + 0.45, half: 0.05 - (b.x > 0 ? b.left : b.right) })), { x: 0.6, s: BELAY_AT, half: 0 }];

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
  /** Top of the rock at (x, z), stage metres: ground, boulders and loose
   *  blocks, whatever a hand or foot would rest on. */
  topAt(x: number, z: number): number;
  /** Measures the stones for `topAt` for about so many milliseconds; true once
   *  all are done. All at once, on the first question, it would hold up a frame. */
  survey(ms: number): boolean;
  /** The rock itself, in ridge axes. */
  readonly solids: readonly Solid[];
}

/** The last belay: a flake standing off the front of a buttress, beside the
 *  way. Sizes at the sling line, metres, as gear's flakeHorn has them: the
 *  cord fits, and its master point then hangs `drop` below that line. `up`:
 *  the sling line over the feet; `off`: from the climber to the flake; and
 *  it stands `aside` of the way on, radians left +: right of the crest, with
 *  the summit past its left edge. */
export const BELAY_FLAKE = { width: 0.8, depth: 0.22, height: 0.85, gap: 0.1, lean: 0.06, root: 0.5, drop: 1.12, up: 2.2, off: 1.3, aside: -0.72 } as const;

/** They are made straight ahead of the climber (x right, y up, z back
 *  towards them, from the feet), then turned to where they stand. */
const [BC, BS] = [Math.cos(BELAY_FLAKE.aside), Math.sin(BELAY_FLAKE.aside)];
const besideBelay = ([x, y, z]: Vec3): Vec3 => [x * BC + z * BS + crestX(BELAY_AT), y + ridgeHeight(crestX(BELAY_AT), BELAY_AT), z * BC - x * BS - BELAY_AT];
const turnBeside = ([x, y, z]: Vec3): Vec3 => [x * BC + z * BS, y, z * BC - x * BS];

/** The flake faces a little to the climber's right, radians, so that the
 *  crack behind it opens towards them past its left edge. */
const FLAKE_TURN = 0.62;
const [TC, TS] = [Math.cos(FLAKE_TURN), Math.sin(FLAKE_TURN)];
/** From the flake's own axes (x along it, y up from the sling line, z out
 *  of its face; from its middle there) to the ridge's. */
const ofFlake = ([x, y, z]: Vec3): Vec3 => besideBelay([x * TC + z * TS, y + BELAY_FLAKE.up, z * TC - x * TS - BELAY_FLAKE.off]);
const turnOfFlake = ([x, y, z]: Vec3): Vec3 => turnBeside([x * TC + z * TS, y, z * TC - x * TS]);

/** Down to well under the ledge. */
const DEEP = -BELAY_FLAKE.up - 2;
/** Depth of the crack behind it: open at the top, closed `root` below the
 *  sling line. */
const slotAt = (y: number) => BELAY_FLAKE.gap * Math.max(0, 1 + y / BELAY_FLAKE.root) ** 1.25;

/** A blade of the crest itself, split from the crag behind along a crack:
 *  one flat face and a narrower one beside it, wider towards its foot, which
 *  is the ledge. It is broken off unevenly along the top. */
function lastFlake(): Solid {
  const { width, depth, height } = BELAY_FLAKE;
  const [w, d] = [width / 2, depth / 2];
  /** Along it, through it, how far each corner goes up, and how far it runs
   *  out towards the foot. */
  const corners: readonly { x: number; z: number; up: number; foot: number; in: number }[] = [
    { x: w - 0.02, z: d * 0.1, up: 0.62, foot: 0.3, in: 0.22 },
    { x: w - 0.1, z: -d, up: 0.6, foot: 0.26, in: 0.2 },
    { x: 0.02, z: -d, up: 0.92, foot: 0, in: 0 },
    { x: -w + 0.03, z: -d, up: 0.74, foot: -0.16, in: -0.2 },
    { x: -w, z: d * 0.35, up: 0.72, foot: -0.2, in: -0.21 },
    // Its front is three faces, which meet at two edges.
    { x: -w + 0.07, z: d * 0.75, up: 0.78, foot: -0.14, in: -0.2 },
    { x: -0.1, z: d * 1.4, up: 1, foot: -0.02, in: -0.05 },
    { x: w * 0.5, z: d * 0.8, up: 0.84, foot: 0.12, in: 0.13 },
  ];
  // Few courses: its faces are planes, and only the edges are chipped.
  const below = [DEEP, -2.2, -1.35, -BELAY_FLAKE.root, -0.3];
  const steps = [...below, 0, 0.3, 0.62, 0.85, 1];
  const ringAt = (step: number): Vec3[] =>
    corners.map((c, k) => {
      const above = Math.max(0, step);
      const under = Math.max(0, -step);
      // The two ends are chipped; the faces stay flat.
      const end = Math.abs(c.x) > w * 0.7 ? Math.sign(c.x) : 0;
      const chip = step === 0 ? 0 : -0.05 * end * hash01(k > 3 ? 1 : 2, 140 + Math.round(step * 10), SEED);
      const x = c.x + chip + (c.foot * under) / 1.6 - c.in * above ** 1.6;
      const y = above > 0 ? above * c.up * height : step;
      // Below the crack it is one with the rock behind.
      const joined = c.z < 0 ? -0.7 * smoothstep(BELAY_FLAKE.root - 0.12, BELAY_FLAKE.root + 0.15, under) : 0;
      return [x + BELAY_FLAKE.lean * y * (above > 0 ? 1 : 0), y, c.z * (1 - 0.45 * above ** 1.5) - (c.z > 0 ? 0 : 0.25 * d * above ** 1.5) + joined];
    });
  const at = (t: number): Vec3[] => {
    const f = Math.min(steps.length - 1, Math.max(0, t * (steps.length - 1)));
    const i = Math.min(steps.length - 2, Math.floor(f));
    const [a, b] = [ringAt(steps[i]), ringAt(steps[i + 1])];
    return a.map((p, k) => p.map((v, c) => lerp(v, b[k][c], f - i)) as Vec3);
  };
  const top = middleOf(at(1));
  return {
    id: "last-belay-flake",
    crisp: true,
    levels: steps.map((_, i) => i / (steps.length - 1)),
    ring: (t) => at(t).map(ofFlake),
    tip: ofFlake([top[0] - 0.02, top[1] + 0.02, top[2]]),
  };
}
/** Where its sling line is, as a share of its levels. */
const FLAKE_SLING = 5 / 9;

/** One angular piece of a crag, metres, made in axes of its own: `at` the
 *  middle of its foot, turned `yaw`, broken into uneven courses that are set
 *  back like stairs. `narrower`: how much less of it there is at the top. */
interface Tower {
  at: readonly [number, number];
  size: readonly [number, number];
  top: number;
  yaw: number;
  narrower: number;
}
const TOWER_FOOT = -2.4;
function tower({ at, size, top, yaw, narrower }: Tower, i: number): Solid {
  const seed = 700 + 31 * i;
  const h = (k: number) => hash01(k, seed, SEED);
  const n = 5 + Math.round(h(50) * 2);
  const corners = Array.from({ length: n }, (_, k) => {
    const a = ((k + 0.5 + 0.9 * (h(k) - 0.5)) / n) * Math.PI * 2;
    return [Math.cos(a) / 1.7, -Math.sin(a) / 1.7] as const;
  });
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  const slope = [1.5 * (h(20) - 0.5), 0.7 * h(21)];
  /** Each leans its own way: they are not a row of posts. */
  const lean = [0.34 * (h(24) - 0.5), -0.16 * h(25)];
  const COURSES = 5;
  /** Uneven heights of the breaks. */
  const breaks = Array.from({ length: COURSES + 1 }, (_, k) => (k === 0 ? 0 : k === COURSES ? 1 : lerp(0.42, 1, (k - 1 + 0.75 * h(60 + k)) / (COURSES - 1))));
  const ringAt = (k: number, over: number): Vec3[] =>
    corners.map(([cx, cz], j) => {
      const t = lerp(breaks[Math.min(COURSES, k)], breaks[Math.min(COURSES, k + 1)], over);
      const set = narrower * (k / COURSES) ** 1.3 + 0.1 * (hash01(k, seed + 3 * j, SEED) - 0.3) * Math.min(1, k);
      const [x, z] = [cx * size[0] * (1 - set - 0.05 * over), cz * size[1] * (1 - set - 0.05 * over)];
      const y = lerp(TOWER_FOOT, top, t) + smoothstep(0.5, 1, t) * (slope[0] * x + slope[1] * z - 0.2 * h(40 + j));
      const high = Math.max(0, y);
      return [at[0] + x * c + z * s + lean[0] * high, y, at[1] + z * c - x * s + lean[1] * high];
    });
  // Two rings close together at each break: a ledge, not a taper.
  const rings = Array.from({ length: COURSES }, (_, k) => [ringAt(k, 0), ringAt(k, 0.96)]).flat();
  const ring = (t: number) => rings[Math.min(rings.length - 1, Math.round(t * (rings.length - 1)))].map(besideBelay);
  const peak = middleOf(rings[rings.length - 1]);
  return { id: `last-belay-crag-${i}`, crisp: true, ring, tip: besideBelay([peak[0], peak[1] + 0.05, peak[2]]), levels: rings.map((_, k) => k / (rings.length - 1)) };
}

/** The crag behind: the face the flake split from, and the broken corner of
 *  the ridge that it is part of. Clear in front of the flake for the anchor
 *  and hands. */
function crag(): Solid[] {
  const { depth, root } = BELAY_FLAKE;
  /** The other wall of the crack: a true face, as the flake's back is. */
  const wall = (y: number, x0: number, x1: number, chipped: number): Vec3[] => {
    const front = -depth / 2 - slotAt(y);
    const e = 0.06 * hash01(Math.round(y * 7), 3, SEED) * chipped;
    return ([[x1 - e, front - 0.12], [x1 - 0.15 - e, front - 0.75], [x0 + 0.2, front - 0.8], [x0 + e, front - 0.25], [x0 + 0.05 + e, front], [x1 - 0.14 - e, front]] as const).map(([x, z]) => ofFlake([x, y, z]));
  };
  const heights = [DEEP, -1.2, -root, -0.25, 0.05, 0.3];
  const rings = heights.map((y, k) => wall(y, -0.56 + 0.03 * k, 0.72 - 0.05 * k, 1));
  // Broken off along the top.
  const last = rings[rings.length - 1].map(([x, y, z], k): Vec3 => [x, y + [0.02, 0.26, 0.34, 0.1, -0.06, 0.16][k], z]);
  rings.push(last);
  const m = middleOf(last);
  const behind: Solid = { id: "last-belay-wall", crisp: true, ring: (t) => rings[Math.min(rings.length - 1, Math.round(t * (rings.length - 1)))], levels: rings.map((_, k) => k / (rings.length - 1)), tip: [m[0], m[1] + 0.1, m[2]] };
  const towers: Tower[] = [
    { at: [0.62, -2.5], size: [1.1, 1.1], top: 2.75, yaw: 0.3, narrower: 0.72 },
    { at: [-0.25, -2.75], size: [0.8, 0.8], top: 2.2, yaw: -0.5, narrower: 0.6 },
    { at: [1.12, -1.95], size: [0.8, 0.9], top: 1.9, yaw: 0.9, narrower: 0.72 },
    { at: [-0.62, -2.05], size: [0.7, 0.7], top: 1.2, yaw: 0.2, narrower: 0.5 },
    { at: [1.45, -1.35], size: [0.75, 0.8], top: 0.95, yaw: -0.4, narrower: 0.7 },
    { at: [-0.98, -1.6], size: [0.6, 0.65], top: 0.62, yaw: 0.8, narrower: 0.4 },
    { at: [-0.5, -1.42], size: [0.5, 0.5], top: 0.45, yaw: -0.3, narrower: 0.4 },
    { at: [0.92, -1.3], size: [0.55, 0.5], top: 0.5, yaw: 0.5, narrower: 0.4 },
    { at: [0.2, -1.18], size: [0.45, 0.4], top: 0.2, yaw: 0.2, narrower: 0.4 },
    { at: [-1.5, -1.9], size: [0.8, 0.9], top: 0.35, yaw: 0.1, narrower: 0.5 },
  ];
  return [behind, ...towers.map(tower)];
}

export function createRidge(): Ridge {
  const solids: Solid[] = [];
  const cracks: CrackFeature[] = [];
  const zOf = (s: number) => -s;

  /** Two blocks either side of a crack. Listed every 0.2 m up it. */
  const crackPair = (id: string, x: number, s: number, bottom: number, height: number, width: number, taper: number, depth: number, l: number, r: number, seed: number) => {
    const half = (t: number) => (width - taper * height * (1 - t)) / 2;
    // Extend the taper down into the ground.
    const below = Math.max(0.004, half(0) - (taper * ROOT) / 2);
    solids.push(
      box({ id: `${id}-l`, left: [x - l * 1.08, x - l], right: [x - below, x - half(1)], front: s, back: s + depth, bottom: bottom - ROOT, top: bottom + height, seed, broken: "left" }),
      box({ id: `${id}-r`, left: [x + below, x + half(1)], right: [x + r * 1.08, x + r], front: s, back: s + depth, bottom: bottom - ROOT, top: bottom + height * 0.93, seed: seed + 1, broken: "right" }),
    );
    for (let y = 0.2; y < height * 0.88; y += 0.2) {
      const t = (y + ROOT) / (height + ROOT);
      const w = lerp(2 * below, 2 * half(1), t);
      const front = zOf(s + 0.04 * t);
      cracks.push({ kind: "crack", id: `${id}@${y.toFixed(1)}`, position: [x, bottom + y, front], normal: [0, 0, 1], width: w, depth: depth * 0.8, orientation: [0, 1], taper: -(2 * half(1) - 2 * below) / (height + ROOT), flare: 0 });
    }
  };
  CRACKED.forEach((c, i) => crackPair(`ridge-crack-${i}`, c.x + crestX(c.s), c.s, CREST_Y + crestRise(c.s) - 0.1, c.height, c.width, c.taper, 1.1, c.left, c.right, 40 + i * 2));

  const spikes = SPIKES.map((h, i) => {
    const made = spike({ ...h, x: h.x + crestX(h.s) }, i);
    return { ...made, spec: h, outline: made.ring(h.waist ?? WAIST) };
  });
  solids.push(...spikes);
  const horns = spikes.map((q): RidgeHornFeature => {
    const { outline } = q;
    // Sizes across it and through it, as it is turned.
    const [c, sn] = [Math.cos(q.spec.turned ?? 0), Math.sin(q.spec.turned ?? 0)];
    const span = (f: (p: Vec3) => number) => [Math.min(...outline.map(f)), Math.max(...outline.map(f))];
    const xr = span((p) => p[0] * c - p[2] * sn);
    const zr = span((p) => p[0] * sn + p[2] * c);
    const place = (x: number, z: number): Vec3 => [x * c + z * sn, outline[0][1], z * c - x * sn];
    return {
      kind: "horn",
      id: q.id as RidgeHornFeature["id"],
      shape: q.spec.shape,
      position: place((xr[0] + xr[1]) / 2, zr[1]),
      normal: [sn, 0, c],
      width: xr[1] - xr[0],
      depth: zr[1] - zr[0],
      height: q.spec.height,
      tip: q.tip,
      // It stands free: open all round, down to the ground.
      sling: { v: outline[0][1], centre: place((xr[0] + xr[1]) / 2, (zr[0] + zr[1]) / 2), gap: q.clearance, outline },
    };
  });

  /* The last belay. */
  const flat = lastFlake();
  solids.push(flat, ...crag());
  const { height: over, depth, drop, gap } = BELAY_FLAKE;
  const outline = flat.ring(FLAKE_SLING);
  const flake: FlakeFeature = {
    kind: "flake",
    id: "last-belay-flake",
    position: ofFlake([0, 0, depth / 2]),
    normal: turnOfFlake([0, 0, 1]),
    width: BELAY_FLAKE.width,
    depth,
    height: over,
    tip: flat.tip,
    sling: {
      v: outline[0][1],
      centre: ofFlake([0, 0, 0]),
      gap,
      outline,
      length: outline.reduce((sum, p, i) => sum + Math.hypot(p[0] - outline[(i + 1) % outline.length][0], p[2] - outline[(i + 1) % outline.length][2]), 0),
    },
    load: turnOfFlake(normalize3([0, -1, 0.12])),
  };
  const feet = besideBelay([0, 0, 0]);
  const stance: BelayStance = {
    id: "last-belay",
    feet: fromRidge(feet),
    eye: fromRidge([feet[0], feet[1] + 1.5, feet[2]]),
    facing: turnFromRidge(turnBeside([0, 0, -1])),
    masterPoint: fromRidge(ofFlake([0, -drop, depth / 2 + 0.03])),
  };

  const placed = { horns: horns.map(ontoStage), cracks: cracks.map(ontoStage), flake: ontoStage(flake) };
  const rock: { rings: Vec3[][]; box: readonly [x0: number, x1: number, z0: number, z1: number] }[] = [];
  const stones = stonesOf(solids);
  let whole = false;
  const survey = (ms: number): boolean => {
    for (const start = performance.now(); !whole && performance.now() - start < ms; ) {
      const { value, done } = stones.next();
      if (done) whole = true;
      else {
        const [xs, zs] = [0, 2].map((c) => value.rings.flatMap((ring) => ring.map((p) => p[c])));
        rock.push({ rings: value.rings, box: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] });
      }
    }
    return whole;
  };
  const all: RidgeFeature[] = [...placed.horns, ...placed.cracks, placed.flake];
  return {
    heightAt: (x, z) => {
      const [rx, , rz] = toRidge([x, 0, z]);
      return groundHeight(rx, -rz);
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
    topAt: (x, z) => {
      const [rx, , rz] = toRidge([x, 0, z]);
      // Asked hundreds of times a frame by the ropes: only the stones whose
      // box the point is in are looked at closely.
      survey(Infinity);
      let top = groundHeight(rx, -rz);
      for (const { rings, box } of rock) if (rx >= box[0] && rx <= box[1] && rz >= box[2] && rz <= box[3]) top = Math.max(top, topOf(rings, rx, rz));
      return top;
    },
    survey,
    solids,
  };
}

/** Everything that stands on the ridge, as it is built. */
function* stonesOf(solids: readonly Solid[]): Generator<{ id: string; rings: Vec3[][]; tip: Vec3; crisp?: boolean }> {
  for (const s of solids) yield { id: s.id, rings: s.levels.map((t) => s.ring(t)), tip: s.tip, crisp: s.crisp };
  let i = 0;
  for (const s of dressing()) yield { id: `stone-${i++}`, ...s };
}

/** Height of a stack of convex rings over a point, or nothing beside it. */
function topOf(rings: readonly Vec3[][], x: number, z: number): number {
  /** How far inside a ring, metres; negative outside. */
  const inside = (ring: readonly Vec3[]) => {
    let least = Infinity;
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      least = Math.min(least, ((b[2] - a[2]) * (x - a[0]) - (b[0] - a[0]) * (z - a[2])) / (Math.hypot(b[0] - a[0], b[2] - a[2]) || 1));
    });
    return least;
  };
  for (let i = rings.length - 1, above = -1; i >= 0; i--) {
    const depth = inside(rings[i]);
    if (depth >= 0) {
      const y = middleOf(rings[i])[1];
      return i === rings.length - 1 ? y : lerp(y, middleOf(rings[i + 1])[1], depth / (depth - above || 1));
    }
    above = depth;
  }
  return -Infinity;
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
function* dressing(): Generator<Stone> {
  function* add(x: number, s: number, w: number, h: number, i: number): Generator<Stone> {
    // Bedded in: its foot is below the ground all round.
    const low = Math.min(...[-0.4, 0, 0.4].flatMap((a) => [-0.4, 0, 0.4].map((c) => groundHeight(x + a * w, s + c * w))));
    const root = groundHeight(x, s) - low;
    // Too steep to stand on.
    if (root > 0.8 + 1.2 * w) return;
    yield boulder([x, low - 0.1, -s], [w, h + 0.1 + root, w * (0.6 + 0.4 * hash01(i, 5, SEED))], 100 + i);
  }
  // Broken blocks where the shoulder meets the top of the wall, with a gap
  // for the way up.
  for (let i = 0; i < 22; i++) {
    const [x, , z] = toRidge([-5.2 + 0.5 * i + 0.3 * hash01(i, 1, SEED), 0, -WALL_BREAK.setback - 0.75 - 0.5 * hash01(i, 4, SEED)]);
    const w = 0.4 + 0.65 * hash01(i, 2, SEED);
    const wide = fromRidge([x, 0, z])[0];
    if (wide + w / 2 > -0.45 && wide - w / 2 < 0.95) continue;
    yield* add(x, -z, w, 0.25 + 0.5 * hash01(i, 3, SEED), i);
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
    if (Math.abs(s - BELAY_AT - 0.9) < 2.4 && side > 0) continue;
    if ([...SPIKES, ...CRACKED].some((q) => Math.abs(q.s - s) < 1.25 && q.x * side > 0)) continue;
    yield* add(crestX(s) + side * off, s, w, w * (0.7 + 1.3 * hash01(i, 15, SEED)), 30 + i);
  }
}

/** The line where a stone comes out of the ground, broken here and there. */
function inkFoot(b: StrokeBuilder, rings: readonly Vec3[][], ground: (x: number, s: number) => number, id: string): void {
  const n = rings[0].length;
  const seed = [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 17);
  const PER = 6;
  const over = (p: Vec3) => p[1] - ground(p[0], -p[2]);
  /** Up the side of the stone, at `a` round it. */
  const outOf = (a: number): Vec3 | null => {
    const [k, t] = [Math.floor(a / PER) % n, (a % PER) / PER];
    const up = rings.map((ring) => lerp3(ring[k], ring[(k + 1) % n], t));
    for (let i = 1; i < up.length; i++) {
      const [h0, h1] = [over(up[i - 1]), over(up[i])];
      if (h0 <= 0 && h1 > 0) return lerp3(up[i - 1], up[i], h0 / (h0 - h1));
    }
    return null;
  };
  const middle = middleOf(rings[0]);
  let run: Vec3[] = [];
  const flush = () => {
    if (run.length > 2) {
      const at = run[run.length >> 1];
      b.add(run, normalize3([at[0] - middle[0], 0.7 * Math.hypot(at[0] - middle[0], at[2] - middle[2]), at[2] - middle[2]]), { width: run.map((_, i) => 0.008 + 0.012 * hash01(seed + i, 3, SEED)), alpha: 0.95 });
    }
    run = [];
  };
  for (let a = 0; a <= n * PER; a++) {
    const p = outOf(a);
    if (!p || hash01(seed + (a >> 2), 4, SEED) < 0.12) flush();
    if (!p) continue;
    const r = Math.hypot(p[0] - middle[0], p[2] - middle[2]) || 1;
    run.push([p[0] + (0.012 * (p[0] - middle[0])) / r, p[1] + 0.006, p[2] + (0.012 * (p[2] - middle[2])) / r]);
  }
  flush();
}

/** A direction on the stage, in ridge axes. */
function turnToRidge(d: Vec3): Vec3 {
  const [o, p] = [toRidge([0, 0, 0]), toRidge(d)];
  return [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
}

/** The dark in a crack starts this deep, behind what is placed in it. */
const DARK = 0.15;
/** Half the width of the broken rock along the top. */
const CREST = 0.95;

export function drawRidge(ridge: Ridge, detail: number): Drawing {
  const mesh = emptyMesh();
  const b = new StrokeBuilder();
  const xs = spreadAxis(0.16 * detail, 3.2, 170, 1.13);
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
      const x = crestX(s) + xs[i];
      return { p: [x, ridgeHeight(x, s), -s], cover: [snowAt(x, s, normalAt(x, s)), 0, 0] };
    },
    mesh,
  );

  // What is buried is left out.
  const buried = ss.map((s) => xs.map((x) => isBuried(crestX(s) + x, s)));
  mesh.index = mesh.index.filter((_, q) => {
    const cell = Math.floor(q / 6);
    const [i, j] = [cell % (xs.length - 1), Math.floor(cell / (xs.length - 1))];
    return ![buried[j][i], buried[j][i + 1], buried[j + 1][i], buried[j + 1][i + 1]].every(Boolean);
  });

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
    if (isBuried(x, s) || snowAt(x, s, n) > -0.04 || (Math.abs(off) < CREST && s > -3 && s < BELAY_AT + 5)) continue;
    const size = 0.09 + 0.028 * (Math.abs(s) + Math.abs(off));
    const len = size * (0.8 + 1.8 * hash01(i, 24, SEED));
    const l = Math.hypot(n[0], n[2]) || 1;
    const pts = [0, 1, 2, 3].map((k) => lift(x + (n[0] / l) * len * n[1] * (k / 3), s - (n[2] / l) * len * n[1] * (k / 3)));
    b.add(pts, n, { width: 0.0035 + 0.0013 * (Math.abs(s) + Math.abs(off)) * (0.6 + 0.8 * hash01(i, 25, SEED)), rank: 1.1 * hash01(i, 26, SEED) - 0.22, alpha: 0.9 });
  }

  // The brow over the climbed wall, from a little under its edge.
  const across = 64;
  const wide = Array.from({ length: across + 1 }, (_, i) => lerp(-BROW, BROW, i / across));
  const back = [-2, -1, 0, 0.05, 0.12, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
  const browAt = (x: number, t: number): Vec3 => {
    const down = browDrop(x);
    return t < 0 ? [x, WALL_TOP - down, topEdge(x, down) + (t < -1 ? -0.1 : 0.05)] : brow(x, t);
  };
  const normalOf = (x: number, t: number) => facetNormal(browAt(x - 0.1, t), browAt(x + 0.1, t), browAt(x, t + 0.05));
  const browSnow = (x: number, t: number) => -0.55 + 0.9 * n1(x * 0.8 + 3, t * 2.2) * smoothstep(0.15, 0.4, t);
  const onBrow = addSheet(wide.length, back.length, (i, j) => {
    const t = back[j];
    const p = browAt(wide[i], t);
    // Its two ends go down behind the wall.
    if (i === 0 || i === across) p[1] -= 6;
    return { p: toRidge(p), cover: [browSnow(wide[i], Math.max(0, t)), 0, 0] };
  }, mesh);
  // Its lower edge, and the shade under it.
  const rim = wide.slice(1, -1).map((_, i) => onBrow.at(i + 1, 1)).map(([x, y, z]): Vec3 => [x, y, z]);
  const out = turnToRidge([0, -0.2, 1]);
  b.add(rim.map((p) => p.map((v, c) => v + 0.01 * out[c]) as Vec3), out, { width: rim.map((_, i) => 0.009 + 0.012 * hash01(i, 73, SEED)), alpha: 0.95 });
  addBlockInk(b, {
    cell: 0.55, tall: 0.24, shear: 0.3, wide: BROW - 1.4, high: 0.9, width: 0.013, seed: SEED + 7,
    at: (x, t) => {
      const [px, y, z] = onBrow.at(indexIn(wide, x), indexIn(back, t));
      return [px, y + 0.012, z];
    },
    normal: (x, t) => {
      return turnToRidge(normalOf(x, t));
    },
    keep: (x, t) => browSnow(x, t) < -0.04,
  });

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

  // And in the crack behind the last flake, as seen past its edge.
  addGrid(2, 5, (i, j) => {
    const { width, depth, root } = BELAY_FLAKE;
    const y = lerp(-root, 0, j / 4);
    return { p: ofFlake([-width / 2 + 0.06, y, -depth / 2 + 0.02 - (i ? 0 : slotAt(y) + 0.05)]), cover: [-1, 0, 1] };
  }, mesh);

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
    keep: (off, q) => !isBuried(crestX(q - 2) + off, q - 2) && snowAt(crestX(q - 2) + off, q - 2, normalAt(crestX(q - 2) + off, q - 2)) < -0.04,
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
      if (hash01(k, 53 + side, SEED) < 0.16 || isBuried(x, s) || snowAt(x, s, normalAt(x, s)) > -0.03) {
        flush();
        continue;
      }
      run.push(lift(x, s));
      widths.push((0.013 + 0.014 * hash01(k, 55, SEED)) * (1 + 0.03 * Math.max(0, Math.abs(s) - 8)));
    }
    flush();
  }

  for (const { id, rings, tip, crisp } of stonesOf(ridge.solids)) {
    addSolid(rings, tip, mesh, id.startsWith("stone") && hash01(Math.round(tip[2] * 10), 3, SEED) > 0.5, crisp, true);
    if (id.startsWith("last-belay")) inkFacets(b, rings, id);
    else if (id.startsWith("ridge-")) inkFacets(b, rings, id, 0.45);
    else inkSolid(b, rings, id, 1 + 0.05 * Math.max(0, -tip[2]));
    if (-tip[2] < BELAY_AT + 6) inkFoot(b, rings, (x, s) => Math.max(lift(x, s)[1], groundHeight(x, s)), id);
  }
  const surface = toSurface(mesh);
  const strokes = b.build();
  for (const [list, move] of [[surface.position, fromRidge], [surface.normal, turnFromRidge], [strokes.position, fromRidge], [strokes.direction, turnFromRidge], [strokes.normal, turnFromRidge]] as const) {
    for (let i = 0; i < list.length; i += 3) list.set(move([list[i], list[i + 1], list[i + 2]]), i);
  }
  return { surface, strokes };
}
