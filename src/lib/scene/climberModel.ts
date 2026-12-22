/**
 * The climber seen up close from behind (SPEC §16): what the camera goes
 * through on its way into first person, and out of at the last belay.
 * Metres; the origin is the eye, y up, facing -z. Every part is one smooth
 * sheet `at(a, t)`, so mesh and pen lines come from the same function.
 */

import { type Vec3, clamp01, lerp, lerp3, normalize3, smoothstep } from "./math";
import { hash01 } from "./noise";
import type { Drawing } from "./scenery";
import { type MeshLists, emptyMesh, facetNormal, toSurface } from "./solids";
import { StrokeBuilder } from "./strokes";

/** "reach": at the foot of the wall, gloves on the rock. "belay": at the
 *  anchor, hands in front. */
export type ClimberPose = "reach" | "belay";

/** Height of the eye over the ground, and of the whole figure, metres. */
export const CLIMBER_EYE = 1.6;
export const CLIMBER_HEIGHT = 1.75;

/** Index of each part's wash (materials.ts mixes them from the palette). */
export const TONE = { helmet: 0, jacket: 1, pack: 2, trousers: 3, dark: 4, rope: 5 } as const;
type Tone = (typeof TONE)[keyof typeof TONE];

/** `a` once around (0..1, 0.25 = towards the viewer behind), `t` from one end
 *  to the other. */
type Sheet = (a: number, t: number) => Vec3;

const SEED = 4242;
const TURN = Math.PI * 2;

/* ---------- parts ---------- */

/** The helmet: centre, and half its width, height above and length. */
export const HELMET = { centre: [0, 0.02, 0.07] as Vec3, wide: 0.132, high: 0.15, long: 0.156 } as const;

export const helmet: Sheet = (a, t) => {
  const [c, s] = [Math.cos(a * TURN), Math.sin(a * TURN)];
  // The rim is lower at the back and flares a little.
  const rim = -0.07 - 0.045 * smoothstep(-0.2, 1, s);
  const up = Math.sin((t * Math.PI) / 2);
  const out = Math.max(0, Math.cos((t * Math.PI) / 2)) ** 0.82 * (1 + 0.05 * (1 - t) ** 6);
  const [x, y, z] = HELMET.centre;
  return [x + c * HELMET.wide * out, y + lerp(rim, HELMET.high, up), z + s * HELMET.long * out];
};

/** A tapering tube through `path`; radii [across, front to back]. */
function tube(path: readonly Vec3[], radii: readonly (readonly [number, number])[], square = 2, fold = 0): Sheet {
  const n = path.length - 1;
  const p = (k: number) => path[Math.min(n, Math.max(0, k))];
  const round = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / square);
  return (a, t) => {
    const f = clamp01(t) * n;
    const i = Math.min(n - 1, Math.floor(f));
    const u = f - i;
    // Catmull-Rom, so limbs bend instead of hinging.
    const curve = (k: number, d: boolean) => {
      const [p0, p1, p2, p3] = [p(i - 1)[k], p(i)[k], p(i + 1)[k], p(i + 2)[k]];
      const [c1, c2, c3] = [p2 - p0, 2 * p0 - 5 * p1 + 4 * p2 - p3, 3 * p1 - p0 - 3 * p2 + p3];
      return d ? c1 + 2 * c2 * u + 3 * c3 * u * u : 0.5 * (2 * p1 + c1 * u + c2 * u * u + c3 * u * u * u);
    };
    const middle = [0, 1, 2].map((k) => curve(k, false)) as Vec3;
    const along = normalize3([0, 1, 2].map((k) => curve(k, true) + (k === 1 ? 1e-6 : 0)) as Vec3);
    // Across is x (or y, for what runs along x) as far as it can be; back is the rest of the frame,
    // turned to the viewer.
    const k = Math.abs(along[0]) > 0.85 ? 1 : 0;
    const x = normalize3(along.map((v, q) => (q === k ? 1 : 0) - along[k] * v) as Vec3);
    const cross: Vec3 = [x[1] * along[2] - x[2] * along[1], x[2] * along[0] - x[0] * along[2], x[0] * along[1] - x[1] * along[0]];
    const back = cross[2] + 0.4 * cross[1] < 0 ? (cross.map((v) => -v) as Vec3) : cross;
    const angle = a * TURN;
    const crease = 1 + fold * Math.sin(t * n * 9 + 2.2 * Math.sin(angle + t * 5));
    const smooth = u * u * (3 - 2 * u);
    const rx = lerp(radii[i][0], radii[i + 1][0], smooth) * round(Math.cos(angle)) * crease;
    const rz = lerp(radii[i][1], radii[i + 1][1], smooth) * round(Math.sin(angle)) * crease;
    return middle.map((v, k) => v + x[k] * rx + back[k] * rz) as Vec3;
  };
}

interface Kit {
  mesh: MeshLists;
  b: StrokeBuilder;
}

const middleAt = (sheet: Sheet, t: number): Vec3 => lerp3(lerp3(sheet(0, t), sheet(0.5, t), 0.5), lerp3(sheet(0.25, t), sheet(0.75, t), 0.5), 0.5);

function normalOf(sheet: Sheet, a: number, t: number, middle: Vec3): Vec3 {
  const e = 0.004;
  const n = facetNormal(sheet(a - e, t), sheet(a + e, t), sheet(a, Math.min(1, t + e)));
  const p = sheet(a, t);
  const out = n[0] * (p[0] - middle[0]) + n[1] * (p[1] - middle[1]) + n[2] * (p[2] - middle[2]);
  return out < 0 ? [-n[0], -n[1], -n[2]] : n;
}

function addSheet({ mesh }: Kit, sheet: Sheet, tone: Tone, around: number, along: number, capped = true): void {
  const base = mesh.position.length / 3;
  const vertex = (p: Vec3, n: Vec3) => {
    mesh.position.push(...p);
    mesh.normal.push(...n);
    mesh.cover.push(tone, 0, 0);
  };
  for (let j = 0; j <= along; j++) {
    const t = j / along;
    const middle = middleAt(sheet, t);
    for (let i = 0; i <= around; i++) vertex(sheet(i / around, t), normalOf(sheet, i / around, Math.min(0.985, t), middle));
  }
  const face = (q: number, r: number, s: number) => {
    // Wound to agree with the normals, whichever way the sheet runs.
    const P = (k: number): Vec3 => [mesh.position[k * 3], mesh.position[k * 3 + 1], mesh.position[k * 3 + 2]];
    const n = facetNormal(P(q), P(r), P(s));
    const agree = [0, 1, 2].reduce((sum, k) => sum + n[k] * (mesh.normal[q * 3 + k] + mesh.normal[r * 3 + k] + mesh.normal[s * 3 + k]), 0);
    mesh.index.push(q, ...(agree >= 0 ? [r, s] : [s, r]));
  };
  for (let j = 0; j < along; j++) {
    for (let i = 0; i < around; i++) {
      const v = base + j * (around + 1) + i;
      face(v, v + 1, v + around + 1);
      face(v + around + 1, v + 1, v + around + 2);
    }
  }
  if (!capped) return;
  for (const end of [0, 1]) {
    const [middle, inner] = [middleAt(sheet, end), middleAt(sheet, end ? 0.94 : 0.06)];
    const n = normalize3([middle[0] - inner[0], middle[1] - inner[1], middle[2] - inner[2]]);
    const c = mesh.position.length / 3;
    vertex(middle, n);
    for (let i = 0; i <= around; i++) vertex(sheet(i / around, end), n);
    for (let i = 0; i < around; i++) face(c, c + 1 + i, c + 2 + i);
  }
}

type OnSheet = readonly [a: number, t: number];

/** A pen line on a sheet. */
function lineOn({ b }: Kit, sheet: Sheet, points: readonly OnSheet[], width: number, rank?: number): void {
  const pts: Vec3[] = [];
  const normals: Vec3[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    for (let k = i ? 1 : 0; k <= 5; k++) {
      const [a, t] = [lerp(points[i][0], points[i + 1][0], k / 5), lerp(points[i][1], points[i + 1][1], k / 5)];
      const n = normalOf(sheet, a, t, middleAt(sheet, t));
      pts.push(sheet(a, t).map((v, q) => v + n[q] * 0.0015) as Vec3);
      normals.push(n);
    }
  }
  b.add(pts, normals, { width, rank, alpha: 0.95 });
}

/** A line around the half of a sheet that faces the viewer. */
function band(kit: Kit, sheet: Sheet, t: number, width: number, sag = 0): void {
  lineOn(kit, sheet, Array.from({ length: 13 }, (_, i): OnSheet => [i / 24, t + sag * Math.sin((i / 12) * Math.PI)]), width);
}

/** Shading lines over part of a sheet. */
function hatch(kit: Kit, sheet: Sheet, a: readonly [number, number], t: readonly [number, number], count: number, width: number, id: number, slant = 0.1): void {
  for (let i = 0; i < count; i++) {
    const h = (k: number) => hash01(i + id * 37, k, SEED);
    const from = lerp(a[0], a[1], (i + 0.3 + 0.4 * h(1)) / count);
    const [t0, t1] = [lerp(t[0], t[1], 0.25 * h(2)), lerp(t[1], t[0], 0.35 * h(3))];
    lineOn(kit, sheet, [[from, t0], [from + slant * (a[1] - a[0]), t1]], width * (0.7 + 0.6 * h(4)), 0.1 + 0.8 * h(5));
  }
}

/** A tube of one thickness: straps, tools, rope. */
function rod(kit: Kit, path: readonly Vec3[], r: number, tone: Tone, around = 6): void {
  addSheet(kit, tube(path, path.map(() => [r, r] as const)), tone, around, (path.length - 1) * 4);
}

const mirror = (p: Vec3, side: number): Vec3 => [p[0] * side, p[1], p[2]];
const BEHIND: Vec3 = [0, 0, 1];

/* ---------- the climber ---------- */

function drawHelmet(kit: Kit): void {
  addSheet(kit, helmet, TONE.helmet, 56, 22, false);
  lineOn(kit, helmet, [[0.25, 0.1], [0.25, 0.5], [0.25, 0.94]], 0.0035);
  for (const side of [-1, 1]) {
    const A = (a: number) => 0.25 + side * a;
    lineOn(kit, helmet, [[A(0.02), 0.03], [A(0.055), 0.4], [A(0.1), 0.86]], 0.003);
    lineOn(kit, helmet, [[A(0.13), 0.02], [A(0.15), 0.34], [A(0.2), 0.7]], 0.003);
    // Vents: flat dark slots, the lip away from the light drawn heavier.
    [[0.082, 0.22, 0.14], [0.095, 0.42, 0.14], [0.125, 0.62, 0.11], [0.185, 0.24, 0.12], [0.2, 0.42, 0.11]].forEach(([a, t, tall]) => {
      const at = (s: number, edge: number) => {
        const half = 0.016 * Math.max(0.05, Math.sin(Math.PI * s)) ** 0.5;
        const q: OnSheet = [A(a + 0.014 * s + edge * half), t + tall * s];
        const n = normalOf(helmet, ...q, HELMET.centre);
        return { p: helmet(...q).map((v, k) => v + n[k] * 0.0012) as Vec3, n };
      };
      const c = kit.mesh.position.length / 3;
      for (let j = 0; j <= 8; j++) {
        for (const edge of [-side, side]) {
          const { p, n } = at(j / 8, edge);
          kit.mesh.position.push(...p);
          kit.mesh.normal.push(...n);
          kit.mesh.cover.push(TONE.dark, 0, 0);
        }
        const v = c + j * 2;
        // `a` runs from right to left seen from behind.
        if (j) kit.mesh.index.push(v - 1, v - 2, v, v - 1, v, v + 1);
      }
      for (const edge of [-1, 1]) {
        const lip = Array.from({ length: 9 }, (_, j) => at(j / 8, edge));
        kit.b.add(lip.map((q) => q.p), lip.map((q) => q.n), { width: edge > 0 ? 0.0045 : 0.003, alpha: 1 });
      }
    });
    hatch(kit, helmet, [A(0.2), A(0.44)], [0.04, 0.5], 26, 0.0018, 3 + side);
    hatch(kit, helmet, [A(0.02), A(0.075)], [0.05, 0.3], 9, 0.0014, 9 + side);
  }
  // Scuffs that only show at arm's length.
  for (let i = 0; i < 60; i++) {
    const h = (k: number) => hash01(i, 60 + k, SEED);
    const [a, t] = [0.25 + (h(1) - 0.5) * 0.36, 0.05 + 0.8 * h(2)];
    lineOn(kit, helmet, [[a, t], [a + 0.012 * (h(3) - 0.3), t + 0.03 + 0.05 * h(4)]], 0.0006 + 0.0006 * h(5));
  }
  // Shading on the back, too fine to see until the helmet fills the frame.
  for (let i = 0; i < 150; i++) {
    const h = (k: number) => hash01(i, 80 + k, SEED);
    const a = 0.11 + 0.28 * ((i + h(1)) / 150);
    const from = 0.16 + 0.5 * h(2) ** 1.4;
    lineOn(kit, helmet, [[a, from], [a + 0.008, from + 0.05 + 0.1 * h(3)]], 0.0005 + 0.0005 * h(4), 1.05 * h(5) - 0.2);
  }
  // The headlamp's strap, and its clip.
  band(kit, helmet, 0.05, 0.0035, 0.05);
  band(kit, helmet, 0.12, 0.0035, 0.05);
  hatch(kit, helmet, [0.04, 0.46], [0.09, 0.15], 44, 0.0011, 17, 0);
  rod(kit, [[-0.022, -0.03, 0.233], [0.022, -0.03, 0.233]], 0.011, TONE.dark);
}

function drawBody(kit: Kit): void {
  /* Hood, down on the shoulders. */
  const hood = tube([[0, -0.02, 0.075], [0, -0.1, 0.09], [0, -0.165, 0.1], [0, -0.24, 0.085]], [[0.09, 0.1], [0.125, 0.135], [0.15, 0.145], [0.19, 0.12]], 2.2, 0.012);
  addSheet(kit, hood, TONE.jacket, 32, 12, false);
  for (let i = 0; i < 9; i++) lineOn(kit, hood, [[0.06 + i * 0.045, 0.3 + 0.1 * (i % 3)], [0.09 + i * 0.043, 0.6], [0.08 + i * 0.044, 0.88 - 0.08 * (i % 2)]], 0.0035);
  band(kit, hood, 0.44, 0.005, 0.05);
  hatch(kit, hood, [0.32, 0.52], [0.35, 0.95], 16, 0.0022, 21);
  hatch(kit, hood, [0, 0.18], [0.35, 0.95], 12, 0.0022, 22);

  /* Jacket. */
  const torso = tube([[0, -0.19, 0.06], [0, -0.3, 0.05], [0, -0.52, 0.05], [0, -0.74, 0.055]], [[0.15, 0.08], [0.205, 0.115], [0.175, 0.115], [0.18, 0.125]], 2.5, 0.01);
  addSheet(kit, torso, TONE.jacket, 32, 16);
  hatch(kit, torso, [0.34, 0.5], [0.2, 0.95], 14, 0.003, 30);
  hatch(kit, torso, [0, 0.14], [0.2, 0.95], 14, 0.003, 31);
  band(kit, torso, 0.965, 0.005);

  /* Pack and lid: straps with buckles, seams. */
  const pack = tube([[0, -0.25, 0.235], [0, -0.42, 0.25], [0, -0.62, 0.245], [0, -0.78, 0.225]], [[0.14, 0.085], [0.158, 0.105], [0.155, 0.105], [0.125, 0.085]], 3.6, 0.006);
  addSheet(kit, pack, TONE.pack, 40, 14);
  const lid = tube([[0, -0.165, 0.225], [0, -0.2, 0.235], [0, -0.285, 0.245]], [[0.105, 0.075], [0.148, 0.105], [0.158, 0.118]], 3.2, 0.006);
  addSheet(kit, lid, TONE.pack, 40, 8);
  band(kit, lid, 0.62, 0.003);
  band(kit, lid, 0.97, 0.006);
  for (const a of [0.15, 0.33]) {
    for (const edge of [0, 0.02]) lineOn(kit, pack, [[a + edge, 0.02], [a + edge + 0.003, 0.5], [a + edge, 0.97]], 0.004);
    for (const t of [0.4, 0.75]) lineOn(kit, pack, [[a - 0.008, t], [a + 0.03, t], [a + 0.03, t + 0.035], [a - 0.008, t + 0.035], [a - 0.008, t]], 0.004);
  }
  band(kit, pack, 0.5, 0.0035);
  band(kit, pack, 0.84, 0.0035);
  hatch(kit, pack, [0.38, 0.5], [0.05, 0.95], 18, 0.003, 40);
  hatch(kit, pack, [0.18, 0.32], [0.52, 0.8], 15, 0.0022, 41, 0.2);
  hatch(kit, pack, [0, 0.1], [0.1, 0.9], 8, 0.003, 42);

  /* The rest of the rope, coiled and strapped over the pack. */
  const coil: Sheet = (a, t) => {
    const angle = lerp(-0.18, 1.18, t) * Math.PI;
    const r = 0.15 + 0.028 * Math.cos(a * TURN);
    return [Math.cos(angle) * r, -0.275 + Math.sin(angle) * r * 0.62, 0.352 + 0.034 * Math.sin(a * TURN)];
  };
  addSheet(kit, coil, TONE.rope, 16, 28);
  for (let i = 0; i < 9; i++) lineOn(kit, coil, Array.from({ length: 15 }, (_, k): OnSheet => [0.03 + i * 0.065 + 0.012 * Math.sin(k * 0.8 + i), k / 14]), 0.0035);
  for (const t of [0.485, 0.5, 0.515]) lineOn(kit, coil, Array.from({ length: 11 }, (_, k): OnSheet => [k * 0.06, t]), 0.0035);

  /* An axe down the left side of the pack, a hammer on the right. */
  for (const side of [-1, 1]) {
    const x = 0.172 * side;
    const top = side < 0 ? -0.12 : -0.24;
    rod(kit, [[x, top, 0.27], [x + 0.006 * side, -0.5, 0.29], [x + 0.012 * side, -0.88, 0.285]], 0.0125, TONE.dark);
    rod(kit, [[x - 0.07 * side, top + 0.012, 0.27], [x, top + 0.018, 0.27], [x + 0.09 * side, top - 0.004, 0.272], [x + 0.15 * side, top - 0.045, 0.274]], 0.0095, TONE.helmet);
    for (const y of [-0.36, -0.66]) kit.b.add([[x - 0.022, y, 0.303], [x, y + 0.004, 0.307], [x + 0.022, y, 0.303]], BEHIND, { width: 0.009, alpha: 1 });
  }
}

type Rack = "draw" | "cam" | "nuts" | "screw";

/** One piece hanging from a gear loop. */
function hang({ b }: Kit, x: number, y: number, z: number, length: number, kind: Rack): void {
  const foot: Vec3 = [x * 1.04, y - length, z + 0.012];
  const ink = (points: Vec3[], width: number | number[]) => b.add(points, BEHIND, { width, alpha: 1 });
  if (kind === "draw") {
    const oval = (cy: number) => Array.from({ length: 13 }, (_, k): Vec3 => [x + 0.012 * Math.cos((k / 12) * TURN), cy + 0.03 * Math.sin((k / 12) * TURN), z]);
    ink(oval(y - 0.028), 0.006);
    ink([[x, y - 0.05, z], [foot[0], foot[1] + 0.05, foot[2]]], [0.014, 0.014]);
    ink(oval(foot[1] + 0.024), 0.006);
  } else if (kind === "cam") {
    ink([[x, y, z], [foot[0], foot[1] + 0.03, foot[2]]], [0.006, 0.008]);
    for (const s of [-1, 1]) ink([[foot[0], foot[1] + 0.035, foot[2]], [foot[0] + 0.024 * s, foot[1] + 0.018, foot[2]], [foot[0] + 0.02 * s, foot[1] - 0.012, foot[2]], foot], 0.007);
  } else if (kind === "nuts") {
    for (const s of [-1, 0, 1]) ink([[x, y, z], [x + 0.014 * s, y - length * 0.7, z + 0.004], [x + 0.02 * s, y - length, z + 0.004]], [0.003, 0.004, 0.014]);
  } else {
    ink([[x, y, z], foot], [0.016, 0.013]);
    ink([[x - 0.03, y - 0.02, z], [x + 0.022, y - 0.016, z]], 0.012);
  }
}

const RACK: Record<1 | -1, readonly Rack[]> = { [-1]: ["draw", "draw", "cam", "nuts"], 1: ["cam", "draw", "screw", "screw"] };

function drawHarnessAndLegs(kit: Kit): void {
  const ground = -CLIMBER_EYE;
  addSheet(kit, tube([[0, -0.72, 0.055], [0, -0.77, 0.055]], [[0.187, 0.132], [0.187, 0.132]], 2.5), TONE.dark, 32, 2, false);
  for (const side of [-1, 1] as const) {
    const loop = Array.from({ length: 9 }, (_, k): Vec3 => [side * (0.1 + 0.095 * (k / 8)), -0.775 - 0.032 * Math.sin((k / 8) * Math.PI), 0.2 - 0.09 * (k / 8) ** 2]);
    kit.b.add(loop, BEHIND, { width: 0.008, alpha: 1 });
    RACK[side].forEach((kind, i) => hang(kit, side * (0.112 + 0.024 * i), -0.8 - 0.004 * i, 0.205 - 0.018 * i, 0.115 + 0.02 * ((i * 7) % 3), kind));

    const step = side < 0 ? -0.1 : 0.03;
    const leg = tube(
      ([[0.085, -0.74, 0.055], [0.105, -0.95, 0.04 + step * 0.4], [0.115, -1.13, step], [0.12, -1.35, 0.05 + step], [0.125, ground + 0.1, 0.05 + step]] as Vec3[]).map((p) => mirror(p, side)),
      [[0.095, 0.115], [0.088, 0.098], [0.07, 0.078], [0.068, 0.076], [0.056, 0.064]],
      2.2,
      0.018,
    );
    addSheet(kit, leg, TONE.trousers, 22, 24);
    lineOn(kit, leg, [[0.24, 0.05], [0.26, 0.4], [0.25, 0.95]], 0.0035);
    // Leg loop, folds behind the knee, gaiter.
    for (const t of [0.17, 0.215]) band(kit, leg, t, 0.006, 0.02);
    for (const t of [0.44, 0.5, 0.55]) lineOn(kit, leg, [[0.12, t], [0.25, t + 0.018], [0.38, t - 0.006]], 0.0035);
    band(kit, leg, 0.76, 0.004);
    hatch(kit, leg, [0.31, 0.5], [0.22, 0.98], 13, 0.003, 50 + side);
    hatch(kit, leg, [0, 0.14], [0.25, 0.9], 7, 0.003, 53 + side);
    const boot = tube(([[0.125, ground + 0.07, 0.115 + step], [0.128, ground + 0.06, 0.03 + step], [0.135, ground + 0.045, -0.13 + step]] as Vec3[]).map((p) => mirror(p, side)), [[0.046, 0.06], [0.055, 0.062], [0.045, 0.036]], 3);
    addSheet(kit, boot, TONE.dark, 16, 8);
    kit.b.add([[side * 0.08, ground + 0.022, 0.176 + step], [side * 0.125, ground + 0.02, 0.178 + step], [side * 0.17, ground + 0.022, 0.172 + step]], BEHIND, { width: 0.006, alpha: 1 });
  }
}

/** Elbow, wrist and base of the fingers, for the right arm; the left hand
 *  is a little lower on the rock. */
function armOf(pose: ClimberPose, side: 1 | -1): [Vec3, Vec3, Vec3] {
  if (pose === "belay") return [[0.31, -0.5, -0.02], [0.17, -0.56, -0.28], [0.1, -0.53, -0.36]];
  return side > 0 ? [[0.36, -0.42, -0.36], [0.34, -0.3, -0.84], [0.33, -0.2, -0.985]] : [[0.36, -0.5, -0.36], [0.33, -0.47, -0.84], [0.32, -0.37, -0.985]];
}

function drawArms(kit: Kit, pose: ClimberPose): void {
  for (const side of [-1, 1] as const) {
    const [elbow, wrist, tips] = armOf(pose, side);
    const on = (path: Vec3[]) => path.map((p) => mirror(p, side));
    const arm = tube(on([[0.165, -0.225, 0.05], [0.24, -0.3, 0.03], elbow, lerp3(elbow, wrist, 0.9)]), [[0.07, 0.08], [0.076, 0.082], [0.058, 0.06], [0.044, 0.046]], 2, 0.02);
    addSheet(kit, arm, TONE.jacket, 20, 24);
    for (const t of [0.3, 0.36, 0.56, 0.62, 0.68]) lineOn(kit, arm, [[0.1, t], [0.25, t + 0.018], [0.4, t - 0.01]], 0.0035);
    hatch(kit, arm, [0.32, 0.55], [0.1, 0.95], 15, 0.0028, 60 + side);
    addSheet(kit, tube(on([lerp3(elbow, wrist, 0.84), wrist]), [[0.05, 0.052], [0.046, 0.048]]), TONE.dark, 16, 3);
    addSheet(kit, tube(on([wrist, lerp3(wrist, tips, 0.6), tips]), [[0.042, 0.03], [0.052, 0.03], [0.05, 0.022]], 2.6), TONE.dark, 16, 6);
    [0.055, 0.075, 0.078, 0.062].forEach((long, f) => {
      const x = tips[0] - 0.036 + f * 0.024;
      rod(kit, on([[x, tips[1] - 0.008, tips[2] + 0.004], [x + 0.002, tips[1] + long * 0.6, tips[2] - 0.014], [x + 0.003, tips[1] + long, tips[2] + 0.002]]), 0.0125, TONE.dark, 8);
    });
    rod(kit, on([[wrist[0] - 0.03, lerp(wrist[1], tips[1], 0.45), lerp(wrist[2], tips[2], 0.5)], [tips[0] - 0.075, tips[1] - 0.01, tips[2] + 0.004]]), 0.0135, TONE.dark, 8);
  }
}

/** From the harness down to a few loops on the ground; at the belay, away
 *  along the crest behind. */
function drawRope(kit: Kit, pose: ClimberPose): void {
  const ground = -CLIMBER_EYE;
  const path: Vec3[] =
    pose === "reach"
      ? [[0.03, -0.8, -0.09], [0.24, -0.92, 0.02], [0.3, -1.2, 0.1], [0.31, -1.5, 0.16], [0.42, ground + 0.02, 0.26], [0.7, ground + 0.02, 0.3], [0.76, ground + 0.02, 0.05], [0.5, ground + 0.03, 0.02], [0.44, ground + 0.03, 0.24], [0.66, ground + 0.03, 0.36], [0.8, ground + 0.02, 0.16]]
      : [[0.1, -0.56, -0.36], [0.24, -0.78, -0.12], [0.33, -1.1, 0.06], [0.34, -1.45, 0.2], [0.3, ground + 0.02, 0.5], [0.24, ground - 0.02, 1.2], [0.3, ground - 0.12, 2.4]];
  rod(kit, path, 0.0062, TONE.rope);
}

export function drawClimber(pose: ClimberPose): Drawing {
  const kit: Kit = { mesh: emptyMesh(), b: new StrokeBuilder() };
  drawHelmet(kit);
  drawBody(kit);
  drawHarnessAndLegs(kit);
  drawArms(kit, pose);
  drawRope(kit, pose);
  return { surface: toSurface(kit.mesh), strokes: kit.b.build() };
}
