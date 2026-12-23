/**
 * A modern leashless ice tool, drawn from the proportions of current steep-ice
 * tools (about 50 cm, bowed shaft, offset handle with two grip positions, a
 * pommel under the little finger, reverse-curve pick, small hammer). No
 * branding.
 *
 * TOOL FRAME (metres): the middle of the lower handle is the origin,
 *   +Y  up the shaft to the head
 *   -Z  the way the pick points (into the ice)
 *   +X  to the climber's right (tools are symmetrical)
 * The profile is planar: (f, y) with f = forward = -Z.
 */

import { BufferAttribute, BufferGeometry, Matrix4, Quaternion, Vector3 } from "three";
import { penNoise } from "./penNoise";
import { orderForCache } from "./vertexOrder";
import { HANDLE_SLANT } from "./poses";
import type { Side } from "./skeleton";

type P2 = readonly [f: number, y: number];

/** Very tip of the pick. */
export const PICK_TIP = new Vector3(0, 0.306, -0.158);
/** How far a good stick goes in. */
export const STICK_DEPTH = 0.022;
export const TOOL_GRIPS = {
  /** Hand on the handle, little finger on the pommel. */
  lower: { at: new Vector3(0, 0, 0.004), pitch: 22 },
  /** Choked up above the trigger: matching hands, or reaching off a hook. */
  upper: { at: new Vector3(0, 0.115, 0.019), pitch: 20 },
} as const;
export type ToolGrip = keyof typeof TOOL_GRIPS;

export const TOOL_COLOURS = {
  shaft: "#7C8894",
  rubber: "#5A636D",
  accent: "#E2703A",
  head: "#C3C8CC",
  steel: "#A2AAB1",
} as const;

const DEG = Math.PI / 180;

/**
 * Hand-frame orientation on a grip, in the tool frame. The handle runs
 * across the palm with the thumb side towards the head; fingers wrap round
 * the front (ice side), and the palm faces inwards.
 */
export function toolGripQuaternion(side: Side, grip: ToolGrip = "lower", out = new Quaternion()): Quaternion {
  // Right hand: X = -Y tool, Y = -Z tool, Z = +X tool.
  const s = side === "right" ? 1 : -1;
  const q = basis(new Vector3(0, -s, 0), new Vector3(0, 0, -1), new Vector3(s, 0, 0));
  // The handle leans in the tool's plane, and lies slanted across the palm.
  const lean = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), TOOL_GRIPS[grip].pitch * DEG);
  const slant = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), s * HANDLE_SLANT * DEG);
  return out.copy(lean).multiply(q).multiply(slant);
}

const basis = (x: Vector3, y: Vector3, z: Vector3) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));

/** A rigid pose: of the tool, or of anything a hand carries. */
export interface RigidPose {
  position: Vector3;
  quaternion: Quaternion;
}

/** Hand target (grip point and orientation) for a tool held at `grip`. */
export function handOnTool(tool: RigidPose, side: Side, grip: ToolGrip = "lower"): RigidPose {
  return {
    position: TOOL_GRIPS[grip].at.clone().applyQuaternion(tool.quaternion).add(tool.position),
    quaternion: tool.quaternion.clone().multiply(toolGripQuaternion(side, grip)),
  };
}

/** The tool as carried by a hand: the inverse of handOnTool. */
export function toolInHand(hand: RigidPose, side: Side, grip: ToolGrip = "lower"): RigidPose {
  const quaternion = hand.quaternion.clone().multiply(toolGripQuaternion(side, grip).invert());
  return { quaternion, position: TOOL_GRIPS[grip].at.clone().applyQuaternion(quaternion).negate().add(hand.position) };
}

/** The tool with its pick tip at a point. */
export function toolAtTip(tip: Vector3, quaternion: Quaternion): RigidPose {
  return { quaternion: quaternion.clone(), position: PICK_TIP.clone().applyQuaternion(quaternion).negate().add(tip) };
}

/* ---------- geometry ---------- */

class Solid {
  pos: number[] = [];
  color: number[] = [];
  index: number[] = [];
  vertex(p: Vector3, c: readonly number[]) {
    this.pos.push(p.x, p.y, p.z);
    this.color.push(...c);
    return this.pos.length / 3 - 1;
  }
}

const linear = (hex: string): [number, number, number] => {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return [v[0], v[1], v[2]];
};

/** Smooth curve through profile points. */
function curve(points: readonly P2[], per: number): P2[] {
  const at = (i: number) => points[Math.max(0, Math.min(points.length - 1, i))];
  const out: P2[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < per; k++) {
      const t = k / per;
      const f = (j: 0 | 1) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3);
      out.push([f(0), f(1)]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Sweep a rounded box section along a planar path. `half(t)` gives the half
 *  sizes in the plane and across it, t in 0..1 along the path. */
function sweep(m: Solid, path: P2[], half: (t: number) => readonly [number, number], colour: (t: number) => string, radial: number, power = 2.8) {
  const n = path.length;
  const rings: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(n - 1, i + 1)];
    const tl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nf = (b[1] - a[1]) / tl, ny = -(b[0] - a[0]) / tl; // normal in the plane
    const t = i / (n - 1);
    const [h, w] = half(t);
    const c = linear(colour(t));
    rings.push(
      Array.from({ length: radial }, (_, j) => {
        const th = (j / radial) * Math.PI * 2;
        const cs = Math.cos(th), sn = Math.sin(th);
        const r = (Math.abs(cs) ** power + Math.abs(sn) ** power) ** (-1 / power);
        const u = cs * r * h;
        return m.vertex(new Vector3(sn * r * w, path[i][1] + ny * u, -(path[i][0] + nf * u)), c);
      }),
    );
  }
  for (let i = 0; i < n - 1; i++)
    for (let j = 0; j < radial; j++) {
      const k = (j + 1) % radial;
      m.index.push(rings[i][j], rings[i + 1][k], rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]);
    }
  for (const [ring, i] of [[rings[0], 0], [rings[n - 1], n - 1]] as const) {
    const c = m.vertex(new Vector3(0, path[i][1], -path[i][0]), linear(colour(i / (n - 1))));
    for (let j = 0; j < radial; j++) {
      const k = (j + 1) % radial;
      if (i === 0) m.index.push(c, ring[j], ring[k]);
      else m.index.push(c, ring[k], ring[j]);
    }
  }
}

/** A flat plate: outline points top edge then bottom edge, paired. */
function plate(m: Solid, top: readonly P2[], bottom: readonly P2[], half: (i: number) => number, colour: string) {
  const c = linear(colour);
  const rows = top.map((t, i) => {
    const b = bottom[i];
    const w = half(i);
    // Each face has its own vertices, so plates shade flat.
    const v = (p: P2, x: number) => m.vertex(new Vector3(x, p[1], -p[0]), c);
    return { r: [v(t, w), v(b, w)], l: [v(t, -w), v(b, -w)], t: [v(t, w), v(t, -w)], b: [v(b, w), v(b, -w)] };
  });
  const quad = (a: number, b: number, d: number, e: number) => m.index.push(a, b, d, a, d, e);
  for (let i = 0; i < rows.length - 1; i++) {
    const [p, q] = [rows[i], rows[i + 1]];
    quad(p.r[0], p.r[1], q.r[1], q.r[0]);
    quad(p.l[1], p.l[0], q.l[0], q.l[1]);
    quad(p.t[1], p.t[0], q.t[0], q.t[1]);
    quad(p.b[0], p.b[1], q.b[1], q.b[0]);
  }
  for (const [i, end] of [[0, 0], [rows.length - 1, 1]] as const) {
    const w = half(i);
    const ids = ([[top[i], w], [top[i], -w], [bottom[i], -w], [bottom[i], w]] as const).map(([p, x]) => m.vertex(new Vector3(x, p[1], -p[0]), c));
    if (end) quad(ids[0], ids[3], ids[2], ids[1]);
    else quad(ids[0], ids[1], ids[2], ids[3]);
  }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const step = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

let shared: BufferGeometry | undefined;

/** The whole tool as one geometry (attributes: position, normal,
 *  outlineNormal, aRest, aColor). Shared: do not dispose. */
export function iceToolGeometry(): BufferGeometry {
  if (shared) return shared;
  const m = new Solid();
  const C = TOOL_COLOURS;

  // Shaft: bowed forwards at the head, then the handle steps back and down.
  const shaft = curve([[0.008, 0.392], [-0.008, 0.352], [-0.027, 0.305], [-0.042, 0.255], [-0.044, 0.205], [-0.034, 0.155], [-0.019, 0.112], [-0.006, 0.078]], 2);
  sweep(m, shaft, (t) => [lerp(0.0165, 0.0145, t), lerp(0.0105, 0.012, step(0.5, 0.9, t))], (t) => (t > 0.62 ? C.rubber : C.shaft), 8);
  // Handle with a swell for the palm.
  const handle = curve([[-0.008, 0.084], [-0.004, 0.056], [-0.011, 0.03], [-0.007, 0.002], [0.006, -0.028], [0.023, -0.053], [0.034, -0.064]], 3);
  sweep(m, handle, (t) => [0.0128 + 0.0022 * Math.sin(Math.PI * step(0.3, 0.95, t)), 0.0125], () => C.rubber, 8);
  // Trigger between the two grips, and the pommel under the little finger.
  sweep(m, curve([[0.004, 0.07], [0.022, 0.061], [0.036, 0.067], [0.042, 0.081]], 3), (t) => [lerp(0.0095, 0.0045, t), lerp(0.0105, 0.0075, t)], (t) => (t > 0.45 ? C.accent : C.rubber), 7);
  sweep(m, curve([[0.022, -0.056], [0.044, -0.069], [0.064, -0.062], [0.075, -0.043], [0.073, -0.026]], 3), (t) => [lerp(0.013, 0.005, t), lerp(0.0125, 0.008, t)], (t) => (t > 0.5 ? C.accent : C.rubber), 7);

  // Head: two cheeks round the pick, with a bolt each side.
  plate(m, [[-0.014, 0.397], [0.004, 0.41], [0.03, 0.413], [0.05, 0.4], [0.082, 0.366]], [[-0.02, 0.375], [-0.002, 0.374], [0.022, 0.374], [0.043, 0.372], [0.072, 0.352]], (i) => [0.0105, 0.0115, 0.0115, 0.0095, 0.006][i], C.head);
  for (const [f, y, r] of [[0.006, 0.391, 0.0062], [0.033, 0.393, 0.0058], [0.06, 0.375, 0.0045]] as const)
    for (const s of [1, -1]) disc(m, f, y, r, s * (f > 0.05 ? 0.0088 : 0.0118), s * 0.0022, C.steel);
  // Hammer.
  plate(m, [[-0.03, 0.404], [-0.02, 0.404], [-0.008, 0.405]], [[-0.03, 0.379], [-0.02, 0.381], [-0.008, 0.384]], (i) => [0.0095, 0.009, 0.0075][i], C.steel);

  // Pick: reverse curve, drooping, teeth along the underside.
  const N = 30;
  const top: P2[] = [];
  const bottom: P2[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const f = lerp(0.03, 0.158, t);
    const y = 0.402 - 0.028 * t - 0.068 * t ** 1.75;
    const depth = lerp(0.031, 0.0065, step(0, 0.9, t)) * (1 - 0.93 * step(0.95, 1, t));
    // Saw teeth hook back towards the hand; none on the last few mm.
    const tooth = i % 2 === 0 ? 1 : 0.35;
    top.push([f, y]);
    bottom.push([f - 0.0012 * tooth, y - depth + (t > 0.12 && t < 0.955 ? 0.0036 * (1 - tooth) : 0)]);
  }
  plate(m, top, bottom, (i) => lerp(0.002, 0.0015, i / N), C.steel);

  shared = finish(m);
  return shared;
}

function disc(m: Solid, f: number, y: number, r: number, x: number, dx: number, colour: string) {
  const c = linear(colour);
  const n = 8;
  const ring = (rr: number, xx: number) => Array.from({ length: n }, (_, j) => m.vertex(new Vector3(xx, y + Math.sin((j / n) * Math.PI * 2) * rr, -f + Math.cos((j / n) * Math.PI * 2) * rr), c));
  const [a, b] = [ring(r, x - dx), ring(r * 0.86, x)];
  const centre = m.vertex(new Vector3(x, y, -f), c);
  for (let j = 0; j < n; j++) {
    const k = (j + 1) % n;
    if (dx > 0) m.index.push(a[j], b[k], a[k], a[j], b[j], b[k], b[j], centre, b[k]);
    else m.index.push(a[j], a[k], b[k], a[j], b[k], b[j], b[j], b[k], centre);
  }
}

/** Shading and hull normals, and the pattern space for the pen. */
export function finishProp(pos: number[], color: number[], index: number[]): BufferGeometry {
  const g = new BufferGeometry();
  const p = Float32Array.from(pos);
  g.setAttribute("position", new BufferAttribute(p, 3));
  g.setAttribute("aRest", new BufferAttribute(p.slice(), 3));
  g.setAttribute("aPen", penNoise(p));
  g.setAttribute("aColor", new BufferAttribute(Float32Array.from(color), 3));
  g.setIndex(new BufferAttribute(orderForCache(index, pos.length / 3), 1));
  g.computeVertexNormals();
  // Averaged over coincident vertices, so the hull closes at hard edges.
  const n = g.attributes.normal;
  const sums = new Map<string, Vector3>();
  const key = (i: number) => `${Math.round(p[i * 3] * 1e5)},${Math.round(p[i * 3 + 1] * 1e5)},${Math.round(p[i * 3 + 2] * 1e5)}`;
  const v = new Vector3();
  for (let i = 0; i < n.count; i++) {
    const k = key(i);
    const s = sums.get(k) ?? new Vector3();
    sums.set(k, s.add(v.fromBufferAttribute(n, i)));
  }
  const out = new Float32Array(p.length);
  for (let i = 0; i < n.count; i++) v.copy(sums.get(key(i))!).normalize().toArray(out, i * 3);
  g.setAttribute("outlineNormal", new BufferAttribute(out, 3));
  g.computeBoundingSphere();
  return g;
}
const finish = (m: Solid) => finishProp(m.pos, m.color, m.index);
