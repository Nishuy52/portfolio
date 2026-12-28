/**
 * The mountain above the glacier, as one form in stage metres (SPEC §18):
 * the snow rises to it, a scramble of rock and snow steepens into the climbed
 * upper wall, and over the wall runs the ridge, which goes on left to the
 * summit. The wide mountain has the same layout, so both can be aligned.
 *
 * x right, y up, -z into the mountain; `d` is distance from the lip of the
 * lower wall, towards -z. The climbed wall itself is faceMesh.ts, set into
 * this; the crest underfoot is ridge.ts.
 */

import { WALL_BREAK, WALL_TOP } from "./face";
import { type Vec3, clamp, clamp01, lerp, smoothstep } from "./math";
import { fbm, hash01, makeNoise2D, ridged } from "./noise";
import type { Drawing } from "./scenery";
import { addSheet, indexIn } from "./sheet";
import { emptyMesh, facetNormal, toSurface } from "./solids";
import { StrokeBuilder } from "./strokes";
import { createTrack } from "./track";
import { type Way, createWay } from "./way";

const SEED = 6464;
const n1 = makeNoise2D(SEED);
const n2 = makeNoise2D(SEED + 1);

/* ---------- the ridge line ---------- */

/** The ridge has its own axes: x to the right of the way along it, y up, and
 *  `s` along it from where it is gained. They are turned this far left of
 *  -z, radians, about this point. */
export const RIDGE_HEADING = (65 * Math.PI) / 180;
const ORIGIN = { x: 0.25, z: -WALL_BREAK.setback - 3.3 } as const;
/** Height of the crest where it is gained. */
export const CREST_Y = WALL_TOP + 0.9;
const [FX, FZ] = [-Math.sin(RIDGE_HEADING), -Math.cos(RIDGE_HEADING)];

/** From ridge axes (right, height, -s) to the stage. */
export function fromRidge([x, y, z]: Vec3): Vec3 {
  return [ORIGIN.x - x * FZ - z * FX, y, ORIGIN.z + x * FX - z * FZ];
}
/** And back. */
export function toRidge([x, y, z]: Vec3): Vec3 {
  const [dx, dz] = [x - ORIGIN.x, z - ORIGIN.z];
  return [-dx * FZ + dz * FX, y, -(dx * FX + dz * FZ)];
}
/** Directions, which only turn. */
export function turnFromRidge([x, y, z]: Vec3): Vec3 {
  return [-x * FZ - z * FX, y, x * FX - z * FZ];
}

/** Where the climber stands at the last belay, along the ridge. */
export const BELAY_AT = 23;
/** The summit, in ridge axes: [right of the axis, over the belay, along]. It
 *  lies from the belay as it does on the wide mountain (tested). */
export const SUMMIT = { x: 9, over: 30.4, s: 65 } as const;

/** The crest winds between its boulders, then makes for the summit. */
const winding = createTrack([
  [0, 0], [2.6, -0.25], [6, 0], [9.4, -0.8], [12.8, 0.8], [16.3, -0.75], [19.8, 0.6], [BELAY_AT - 0.4, 0], [BELAY_AT + 4, 0],
]);
export function crestX(s: number): number {
  if (s < 0) return 0.91 * (Math.hypot(s, 2) - 2);
  const on = smoothstep(BELAY_AT + 3, SUMMIT.s, s);
  const away = smoothstep(BELAY_AT + 4, BELAY_AT + 12, s) * smoothstep(SUMMIT.s, SUMMIT.s - 9, s);
  return winding(s) + SUMMIT.x * on + 2.4 * n1(s * 0.06, 8.5) * away;
}

/** Teeth and notches: straight runs between uneven heights, metres. */
function teeth(s: number): number {
  const at = s / 1.9 + 0.3 * n2(s * 0.4, 6.5);
  const k = Math.floor(at);
  const high = (q: number) => (hash01(q, 41, SEED) - 0.35) * (q % 2 ? 1 : 0.45);
  return lerp(high(k), high(k + 1), at - k);
}

/** Up and down over the steps in it. */
const climbing = createTrack([
  [0, 0], [2.4, 0.12], [4.6, 0.85], [6.4, 0.4], [8.8, 1.25], [10.6, 0.75], [13.2, 1.75], [15.2, 1.3], [17.6, 2.0], [19.6, 1.65], [BELAY_AT - 1, 2.1], [BELAY_AT + 3, 2.2],
]);
export function crestRise(s: number): number {
  const towers = ridged(n1, s * 0.13, 2.5, 2) - 0.4;
  if (s < 0) return 0.42 * s - 0.004 * s * s + 2.6 * towers * smoothstep(-5, -13, s) + 1.5 * teeth(s) * smoothstep(-3, -7, s);
  const up = clamp01((s - BELAY_AT - 3) / (SUMMIT.s - BELAY_AT - 3));
  const past = Math.max(0, s - SUMMIT.s);
  return climbing(s) + (SUMMIT.over - 0.1) * (0.55 * up + 0.45 * up ** 2.2) + (2 * towers + 2.2 * teeth(s)) * smoothstep(BELAY_AT + 6, BELAY_AT + 14, s) * smoothstep(SUMMIT.s, SUMMIT.s - 6, s) - 1.05 * past;
}

/** The skyline as seen from the glacier: height and depth of the crest over
 *  each x of the stage. */
const SKYLINE = Array.from({ length: 341 }, (_, i): Vec3 => {
  const s = 110 - i * 0.5;
  return fromRidge([crestX(s), CREST_Y + crestRise(s), -s]);
});
export const MASSIF_X = { from: SKYLINE[0][0], to: SKYLINE[SKYLINE.length - 1][0] } as const;
export function skylineAt(x: number): { y: number; z: number } {
  let lo = 0;
  let hi = SKYLINE.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (SKYLINE[mid][0] <= x) lo = mid;
    else hi = mid;
  }
  const t = clamp01((x - SKYLINE[lo][0]) / (SKYLINE[hi][0] - SKYLINE[lo][0]));
  return { y: lerp(SKYLINE[lo][1], SKYLINE[hi][1], t), z: lerp(SKYLINE[lo][2], SKYLINE[hi][2], t) };
}

/** The way along the crest: the climber looks some way ahead along it. */
export const RIDGE_WAY: Way = createWay({ x: crestX, ahead: 3.4, gain: 0.72, from: -0.2, to: BELAY_AT - 0.5 });

/* ---------- the snow and the scramble ---------- */

/** Height of the way, by distance from the lip: the glacier itself climbs,
 *  more and more, to the first rock; the scramble goes on from there,
 *  steeper and steeper, to a small stance under the wall. */
const approach = createTrack([
  [2.4, 18.35], [10, 19.5], [20, 21.7], [30, 24.6], [38, 27.7], [44, 30.6], [47, 32.4], [49, 34.2], [50.4, 35.95], [51.4, 36.3], [54, 36.9],
]);
/** Height of the ground on the way up the middle, without its unevenness. */
export function wayHeightAt(z: number): number {
  return approach(-z) + 0.1;
}
/** Where rock starts to show, and where the wall proper begins. */
export const SCRAMBLE = { from: 46, to: 50.4 } as const;

/** To either side the mountain stands further back. */
export function recede(x: number): number {
  const off = Math.max(0, Math.abs(x) - 3.4);
  return 0.33 * off + (1.6 * n1(x * 0.09, 4.4) + 0.7 * n1(x * 0.31, 9.4)) * smoothstep(2, 14, off);
}

/** Rock ribs running up the scramble, 0 between them to 1 on them; snow
 *  lies between. */
function rib(x: number, d: number): number {
  const wander = 1.5 * n1(d * 0.09, 2.2) + 0.5 * n1(d * 0.31, 5.2);
  const f = ridged(n2, (x + wander) * 0.24, d * 0.045 + 7, 2) + 0.22 * n1(x * 0.8, d * 0.55);
  return smoothstep(0.6, 0.82, f);
}

/** They are broken into blocks: a stair of uneven steps. */
function steps(x: number, d: number): number {
  const course = d * 0.62 + 0.45 * x + 0.5 * n1(x * 0.6, d * 0.3);
  const tread = (course - Math.round(course)) * 0.55;
  const cell = n2(Math.round(x * 1.1 + d * 0.25) * 1.7, Math.round(course) * 2.3);
  const fine = n2(Math.round(x * 2.3 - d * 0.4) * 2.9, Math.round(d * 1.9 + x * 0.3) * 1.3);
  // The way up keeps to the easier ground in the middle.
  const proud = 0.3 + 0.7 * smoothstep(0.5, 1.7, Math.abs(x));
  return proud * (0.5 + 0.34 * cell + 0.14 * fine - tread * 0.5);
}

/** How far onto the scramble, 0..1: rock under the snow. */
export function scrambleAt(x: number, d: number): number {
  return smoothstep(SCRAMBLE.from - 1.5, SCRAMBLE.from + 0.5, d - recede(x) + 1.6 * n1(x * 0.23, d * 0.17));
}

/** Height of the snow, and of the rock where it has come through. */
export function snowHeightAt(x: number, z: number): number {
  const d = -z - recede(x);
  const off = smoothstep(2.5, 14, Math.abs(x));
  const swell = 0.08 + 0.07 * n2(x * 0.4, z * 0.3) + off * 1.25 * fbm(n1, x * 0.035, z * 0.05, 3);
  // The right bank rises to a side ridge; on the left the ice falls away.
  const right = smoothstep(26, 82, x + 7 * n1(z * 0.05, 1.5));
  const bank = 17 * right * right * (0.75 + 0.7 * ridged(n1, x * 0.03, z * 0.035, 2));
  const fall = 0.021 * Math.max(0, -x - 24 + 7 * n1(z * 0.07, 6.1)) ** 1.9;
  return approach(d) + swell + bank - fall + rockAt(x, z) * steps(x, d);
}

/** 0..1: bare rock at a place on the scramble (0 = snow lies on it). It
 *  starts as ribs with snow between them, which join below the wall. */
export function rockAt(x: number, z: number): number {
  const d = -z - recede(x);
  const on = scrambleAt(x, -z);
  if (on <= 0) return 0;
  const joined = smoothstep(SCRAMBLE.from + 1.5, SCRAMBLE.to - 1, d) * smoothstep(-0.12, 0.3, fbm(n2, x * 0.45 + 5, d * 0.4, 3));
  return on * Math.max(rib(x, d), joined);
}

/* ---------- the faces ---------- */

const WALL_Z = -WALL_BREAK.setback;
/** Where the scramble runs into it. */
const WALL_FOOT = WALL_BREAK.rise + 19.4;

/** The lowest notch of the crest near here: what is under that is inside the
 *  ridge everywhere. */
const lowestCrest = (x: number) => Math.min(...[-1.2, -0.6, 0, 0.6, 1.2].map((o) => skylineAt(x + o * smoothstep(5, 12, Math.abs(x))).y));

/** How near the climbed wall: 1 around it, 0 clear of it. */
const nearWall = (x: number) => smoothstep(17, 8, Math.abs(x));
/** Beside the wall the faces stand this far forward (z). */
const besideWall = (x: number) => WALL_Z - 0.9 - 0.62 * Math.max(0, Math.abs(x) - 3);
/** The ridge comes down behind them there, no further forward than this;
 *  further off its flank is the mountain itself. */
export function ridgeFront(x: number): number {
  return Math.max(besideWall(x) - 1.1, skylineAt(x).z + 1.2) + 60 * smoothstep(12, 24, Math.abs(x)) ** 2;
}

/** The faces under the skyline, `h` = 0 at the foot to 1 at the crest. */
function faceAt(x: number, h: number): Vec3 {
  const crest = skylineAt(x);
  const back = recede(x);
  const footD = SCRAMBLE.to - 2.4 + back;
  const foot = snowHeightAt(x, -footD) - 1.2;
  // The crest itself is the ridge (ridge.ts): this stays under it.
  const top = Math.max(lowestCrest(x) - 1.8, foot + 1);
  const y = lerp(foot, top, h);
  const w = nearWall(x);
  // Beside the wall it stands as steep as the wall, just behind its edge;
  // elsewhere it leans back, in ribs and gullies.
  const beside = besideWall(x);
  const upright = lerp(beside, crest.z, smoothstep(Math.min(WALL_TOP - 1.4, top - 2.6), Math.min(WALL_TOP + 1, top), y) ** 1.6);
  const leaning = lerp(-footD - 0.5, crest.z, 0.72 * h + 0.28 * h ** 3);
  const sway = 0.5 * fbm(n1, y * 0.05, x * 0.02, 2);
  const ribs = 1 - ridged(n1, x * 0.055 + sway, y * 0.008 + 3, 2);
  const flutes = 1 - ridged(n2, x * 0.17 + sway * 1.6, y * 0.02, 2);
  const free = smoothstep(4.5, 9.5, Math.abs(x)) * (1 - 0.86 * w) * smoothstep(0, 0.12, h) * smoothstep(1, 0.86, h);
  const cut = free * (9 * ribs + 2.8 * flutes) + (0.12 + 0.5 * free) * (n2(Math.round(x * 0.55 + y * 0.12) * 1.9, Math.round(y * 0.4 - x * 0.15) * 2.7) + 1);
  // Nothing beside the wall stands out in front of it, or it would hide the
  // view from there; lower down the ground may come forward.
  const limit = beside + 1.3 * Math.max(0, WALL_FOOT + 3 - y) + 40 * smoothstep(24, 60, Math.abs(x));
  // Its gullies do not cut back past where the ridge comes down (ridgeFront).
  const inside = crest.z + Math.min(2.2, 0.3 * Math.max(0, crest.y - y));
  return [x, y, Math.max(inside, Math.min(limit, lerp(leaning, upright, w) - cut))];
}

/** Snow and ice on them: snow lies in the gullies and on what leans back;
 *  the ice of the last pitch spreads out either side of the wall. */
function faceCover(x: number, h: number, [, y]: Vec3, n: Vec3): Vec3 {
  const sway = 0.5 * fbm(n1, y * 0.05, x * 0.02, 2);
  const gully = 1 - ridged(n1, x * 0.055 + sway, y * 0.008 + 3, 2);
  const streak = fbm(n2, x * 0.33 + 4, y * 0.07, 3);
  const snow = -0.62 + 0.85 * smoothstep(0.38, 0.75, n[1]) + 0.75 * smoothstep(0.5, 0.85, gully) + 0.62 * streak + 0.3 * smoothstep(0.93, 1, h);
  // The wind keeps it bare under the crest, as the ridge is.
  const windy = smoothstep(9, 4, skylineAt(x).y - y);
  const edge = 8.5 + 3.5 * n1(y * 0.21, 3.7) + 1.5 * n1(y * 0.7, 1.1);
  const low = WALL_BREAK.rise + 25 + 2.6 * n1(x * 0.35, 6.6) + 1.4 * n1(x * 0.9, 2.2) + 0.35 * Math.abs(x);
  const ice = smoothstep(edge + 0.8, edge - 0.8, Math.abs(x + 1)) * smoothstep(low - 0.7, low + 0.7, y) * smoothstep(WALL_TOP + 0.6, WALL_TOP - 0.4, y);
  return [lerp(clamp(snow - 1.3 * windy, -1, 1), -0.8, ice), ice, 0];
}

/** Columns: close together beside the wall, wider further off. */
function columns(detail: number): number[] {
  const out = [0];
  for (const side of [1, -1]) {
    const end = side > 0 ? MASSIF_X.to : MASSIF_X.from;
    for (let x = 0; side * x < side * end; ) {
      const a = Math.abs(x);
      x += side * (a < 6 ? 0.45 : 0.45 + 0.022 * (a - 6)) * detail;
      out.push(side > 0 ? Math.min(x, end) : Math.max(x, end));
    }
  }
  return out.sort((a, b) => a - b);
}

export function drawMassif(detail: number): Drawing {
  const mesh = emptyMesh();
  const b = new StrokeBuilder();
  const xs = columns(detail);
  const ROWS = Math.round(64 / detail);
  const normalAt = (x: number, h: number): Vec3 => {
    const e = 0.35 + 0.01 * Math.abs(x);
    return facetNormal(faceAt(x - e, h), faceAt(x + e, h), faceAt(x, Math.min(1, h + 0.012)));
  };
  const sheet = addSheet(xs.length, ROWS + 1, (i, j) => {
    const h = j / ROWS;
    const p = faceAt(xs[i], h);
    return { p, cover: faceCover(xs[i], h, p, normalAt(xs[i], h)) };
  }, mesh);

  const lift = (x: number, h: number): Vec3 => {
    const [px, y, z] = sheet.at(indexIn(xs, x), h * ROWS);
    return [px, y + 0.02, z + 0.05];
  };
  const bare = (x: number, h: number, n: Vec3) => {
    const [snow, ice] = faceCover(x, h, faceAt(x, h), n);
    return snow < -0.05 && ice < 0.4;
  };
  // Seen from across the glacier it needs few lines: long ones down the
  // fall line, thicker in the shade, and here and there a ledge.
  const count = Math.round(2600 / detail);
  for (let i = 0; i < count; i++) {
    const r = (k: number) => hash01(i, k, SEED);
    const side = r(1) < 0.62 ? MASSIF_X.from : MASSIF_X.to;
    const x = side * r(2) ** 1.5;
    const h = 0.03 + 0.95 * r(3);
    if (Math.abs(x) < 4) continue;
    const n = normalAt(x, h);
    if (!bare(x, h, n)) continue;
    const tall = skylineAt(x).y - snowHeightAt(x, -SCRAMBLE.to - recede(x));
    const far = 1 + 0.012 * Math.abs(x);
    if (r(4) < 0.13) {
      const w = (0.8 + 2.4 * r(5)) * far;
      b.add([0, 1, 2, 3, 4].map((k) => lift(x + w * (k / 4 - 0.5), clamp01(h + (0.35 * (r(10 + k) - 0.5)) / tall))), n, { width: 0.055 * far, alpha: 0.85 });
      continue;
    }
    const long = ((1 + 4.2 * r(5) ** 1.6) * far) / tall;
    const slant = 0.5 * (r(6) - 0.35);
    const wander = (k: number) => 0.12 * (lerp(r(20 + Math.floor(k)), r(21 + Math.floor(k)), k % 1) - 0.5);
    const pts = Array.from({ length: 13 }, (_, i) => i / 3).map((k) => lift(x + slant * k * 0.25 + wander(k), Math.max(0, h - long * (k / 4))));
    b.add(pts, n, { width: (0.035 + 0.05 * r(7)) * far, rank: 1.15 * r(8) - 0.28, alpha: 0.9 });
  }
  // The edges of its ribs: the bold lines of the drawing.
  for (let x = MASSIF_X.from + 2; x < MASSIF_X.to - 2; x += 0.6) {
    if (Math.abs(x) < 5) continue;
    let run: Vec3[] = [];
    let widths: number[] = [];
    let at = x;
    const flush = () => {
      if (run.length > 4) b.add(run, [0, 0.3, 1], { width: widths, alpha: 0.95 });
      [run, widths] = [[], []];
    };
    for (let h = 0.98; h > 0.02; h -= 0.02) {
      // Climb sideways to the nearest edge and stay on it.
      for (let k = 0; k < 3; k++) {
        const [l, m, q] = [-0.25, 0, 0.25].map((o) => faceAt(at + o, h)[2]);
        if (l > m && l > q) at -= 0.25;
        else if (q > m) at += 0.25;
      }
      const sharp = faceAt(at, h)[2] - (faceAt(at - 1.1, h)[2] + faceAt(at + 1.1, h)[2]) / 2;
      const press = smoothstep(0.55, 1.6, sharp) * smoothstep(-0.25, 0.3, n1(h * 9, Math.round(at / 2) * 1.7));
      if (Math.abs(at - x) > 1.6 || press < 0.05 || hash01(Math.round(at * 2), 9, SEED) < 0.35) {
        flush();
        continue;
      }
      run.push(lift(at, h));
      widths.push(0.15 * press * (1 + 0.012 * Math.abs(x)));
    }
    flush();
  }
  // Water ran down the ice.
  for (let i = 0; i < 260 / detail; i++) {
    const r = (k: number) => hash01(i, k, SEED + 9);
    const x = -1 + 26 * (r(1) - 0.5);
    const h = 0.25 + 0.7 * r(2);
    const isIce = (q: number) => faceCover(x, q, faceAt(x, q), [0, 0, 1])[1] > 0.5;
    const pts: Vec3[] = [];
    const long = 0.05 + 0.2 * r(3);
    for (let k = 0; k <= 8; k++) if (isIce(h - (long * k) / 8)) pts.push(lift(x + 0.12 * n1(k * 0.4, i), h - (long * k) / 8));
    if (pts.length > 3 && Math.abs(x) > 4) b.add(pts, [0, 0, 1], { width: 0.03 + 0.05 * r(4) ** 2, alpha: 0.8 });
  }
  return { surface: toSurface(mesh), strokes: b.build() };
}
