/** One stop's parts brought together into buffers, and written to as it plays. */

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  LineSegments,
  Matrix3,
  Matrix4,
  Mesh,
  Quaternion,
  ShaderMaterial,
  Sphere,
  Vector3,
  type Object3D,
} from "three";
import { quatMul, quatRotate } from "@/lib/gear/math";
import { CORDELETTE_RADIUS, WEBBING } from "@/lib/gear/sling";
import { HEX_CORD, hexSize } from "@/lib/gear/hex";
import { GEAR_COLORS } from "@/lib/gear/style";
import { TRICAM_TAPE, tricamDims, tricamSize } from "@/lib/gear/tricam";
import { createTubeArrays, tubeSize, writeTube, type TubeArrays, type TubeOptions, type TubeSection } from "@/lib/gear/tube";
import type { Quat, Vec3 } from "@/lib/gear/types";
import { AT_REST, bonesOf } from "@/lib/rigs/articulate";
import type { StrandSpec } from "@/lib/rigs/model";
import type { Baked, Player } from "@/lib/rigs/pack";
import type { RigMaterials } from "./materials";

/* ---------- rigid ---------- */

export interface Rigid {
  geometry: BufferGeometry;
  creases: BufferGeometry;
  /** First bone of each item, and its bones' names in order. */
  bones: { from: number; names: string[] }[];
  /** All of them, one more for the soft strands. */
  count: number;
}

const matrixOf = (position: Vec3, q: Quat) => new Matrix4().compose(new Vector3(...position), new Quaternion(...q), new Vector3(1, 1, 1));
const linear = (hex: string) => new Color(hex);

/** Puts a stop's items into one mesh, one at a time and in order: `add` takes
 *  item k's own component, at rest. */
export function rigidParts(head: Baked["head"]): { add: (k: number, root: Object3D) => void; done: () => Rigid } {
  const bones: Rigid["bones"] = [];
  let count = 1;
  const position: number[] = [], normal: number[] = [], outline: number[] = [], uv: number[] = [], tint: number[] = [], weave: number[] = [], look: number[] = [], bone: number[] = [], index: number[] = [];
  const edge: number[] = [], edgeBone: number[] = [];
  const v = new Vector3();
  const add = (k: number, root: Object3D) => {
    if (k !== bones.length) return;
    const { spec } = head.items[k];
    const rest = bonesOf(spec, AT_REST[spec.kind]);
    const names = Object.keys(rest), from = count;
    count += names.length;
    bones.push({ from, names });
    root.updateWorldMatrix(true, true);
    const base = root.matrixWorld.clone().invert();
    root.traverse((o) => {
      const line = o instanceof LineSegments, mesh = o instanceof Mesh;
      if (!line && !mesh) return;
      // Its own bone is the nearest that is marked; draws have their carabiners' within theirs.
      const path: string[] = [];
      for (let p: Object3D | null = o; p && p !== root; p = p.parent) if (p.userData.bone) path.unshift(p.userData.bone as string);
      let name = path.join(".");
      while (name && !names.includes(name)) name = name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : "";
      const at = names.indexOf(name || "root");
      const b = rest[names[at]];
      const m = matrixOf(b.position, b.orientation).invert().multiply(base).multiply(o.matrixWorld);
      const geo = (o as Mesh).geometry as BufferGeometry;
      const pos = geo.attributes.position;
      if (line) {
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(m);
          edge.push(v.x, v.y, v.z);
          edgeBone.push(from + at);
        }
        return;
      }
      const u = ((o as Mesh).material as ShaderMaterial).uniforms;
      // The ink hull shares its geometry with the body.
      if (!u?.uMetal) return;
      const start = position.length / 3;
      const nm = new Matrix3().getNormalMatrix(m);
      const color = u.uColor.value as Color;
      const uvs = geo.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m);
        position.push(v.x, v.y, v.z);
        v.fromBufferAttribute(geo.attributes.normal, i).applyMatrix3(nm).normalize();
        normal.push(v.x, v.y, v.z);
        v.fromBufferAttribute(geo.attributes.outlineNormal, i).applyMatrix3(nm).normalize();
        outline.push(v.x, v.y, v.z);
        uv.push(uvs?.getX(i) ?? 0, uvs?.getY(i) ?? 0);
        tint.push(color.r, color.g, color.b);
        weave.push(0, 0, 0);
        look.push(u.uMetal.value as number, u.uHatch.value as number, 0);
        bone.push(from + at);
      }
      const n = geo.index?.count ?? pos.count;
      // A mirrored part's faces turn over.
      const flip = m.determinant() < 0;
      for (let i = 0; i < n; i += 3) {
        const [a, c, d] = [0, 1, 2].map((j) => start + (geo.index ? geo.index.getX(i + j) : i + j));
        if (flip) index.push(a, d, c);
        else index.push(a, c, d);
      }
    });
  };
  const done = (): Rigid => {
    const geometry = new BufferGeometry();
    const set = (name: string, a: number[], n: number) => geometry.setAttribute(name, new BufferAttribute(new Float32Array(a), n));
    set("position", position, 3);
    set("normal", normal, 3);
    set("outlineNormal", outline, 3);
    set("uv", uv, 2);
    set("tint", tint, 3);
    set("weave", weave, 3);
    set("look", look, 3);
    set("bone", bone, 1);
    geometry.setIndex(index);
    const creases = new BufferGeometry();
    creases.setAttribute("position", new BufferAttribute(new Float32Array(edge), 3));
    creases.setAttribute("bone", new BufferAttribute(new Float32Array(edgeBone), 1));
    return { geometry, creases, bones, count };
  };
  return { add, done };
}

/** Puts every item where the player has it. */
export function poseRigid({ bones }: Rigid, { place, turn }: RigMaterials, head: Baked["head"], player: Player) {
  // The strands' own: they are where they are.
  place[3] = 1;
  turn.set([0, 0, 0, 1], 0);
  head.items.forEach(({ spec }, k) => {
    const s = player.items[k], { from, names } = bones[k];
    if (!s.changed) return;
    if (!s.shown) {
      for (let i = 0; i < names.length; i++) place[(from + i) * 4 + 3] = 0;
      return;
    }
    const [x, y, z, w] = s.turn, l = Math.hypot(x, y, z, w);
    const q: Quat = [x / l, y / l, z / l, w / l];
    const own = bonesOf(spec, s.params);
    names.forEach((name, i) => {
      const b = own[name], p = quatRotate(q, b.position), at = (from + i) * 4;
      place[at] = s.position[0] + p[0];
      place[at + 1] = s.position[1] + p[1];
      place[at + 2] = s.position[2] + p[2];
      place[at + 3] = 1;
      turn.set(quatMul(q, b.orientation), at);
    });
  });
}

/* ---------- soft ---------- */

interface SoftLook {
  section: TubeSection;
  color: string;
  weave?: string;
  radial: number;
}
const round = (r: number): TubeSection => ({ a: r, b: r });
/** The journey's rope, 9.5 mm: as in every rig. */
export const ROPE_RADIUS = 0.00475;

function lookOf({ look, size }: StrandSpec): SoftLook {
  const flat = { color: GEAR_COLORS.dyneema, radial: 10 };
  switch (look) {
    case "rope":
      return { section: round(ROPE_RADIUS), color: GEAR_COLORS.rope, weave: GEAR_COLORS.ropeWeave, radial: 12 };
    case "cord":
      return { section: round(CORDELETTE_RADIUS), color: GEAR_COLORS.cordelette, weave: GEAR_COLORS.dyneema, radial: 10 };
    case "dyneema":
      return { section: WEBBING.dyneema, ...flat };
    case "alpine":
      return { section: WEBBING.alpine, ...flat };
    case "dogbone":
      return { section: WEBBING.dogbone, color: GEAR_COLORS.dogbone, radial: 10 };
    case "keeper":
      return { section: { a: WEBBING.dogbone.a * 0.72, b: WEBBING.dogbone.b * 1.5, power: 5 }, color: GEAR_COLORS.keeper, radial: 8 };
    case "hex-cord":
      return { section: round(HEX_CORD), ...flat };
    case "hex-tack":
      return { section: { a: 0.0072, b: 0.0032, power: 4 }, color: hexSize(size!).color, radial: 10 };
    case "tricam-strap":
    case "tricam-eye": {
      const s = tricamSize(size!), { tape } = tricamDims(s);
      return { section: look === "tricam-strap" ? { a: tape, b: TRICAM_TAPE.b, power: 5 } : { a: tape * 0.96, b: TRICAM_TAPE.eyeB, power: 5 }, color: s.color, radial: 10 };
    }
  }
}

export interface Soft {
  geometry: BufferGeometry;
  strands: { arrays: TubeArrays; opts: TubeOptions; from: number }[];
}

export function createSoft(head: Baked["head"], lite: boolean): Soft {
  const looks = head.strands.map((s) => lookOf(s.spec));
  const options = head.strands.map((s, k): TubeOptions => ({ section: looks[k].section, closed: s.spec.closed, radial: lite ? Math.ceil(looks[k].radial * 0.6) : looks[k].radial }));
  const sizes = head.strands.map((s, k) => tubeSize(s.points, options[k].radial!, !!s.spec.closed, !s.spec.closed));
  const n = sizes.reduce((a, s) => a + s.vertices, 0);
  const all = { position: new Float32Array(n * 3), normal: new Float32Array(n * 3), uv: new Float32Array(n * 2), tint: new Float32Array(n * 3), weave: new Float32Array(n * 3), look: new Float32Array(n * 3) };
  const index = new Uint32Array(sizes.reduce((a, s) => a + s.indices, 0));
  let v = 0, i = 0;
  const strands = head.strands.map((s, k) => {
    const { vertices, indices } = sizes[k], from = v;
    const own = createTubeArrays(s.points, options[k]);
    own.index.forEach((x, j) => (index[i + j] = x + from));
    // The strand writes straight into its stretch of the shared buffers.
    const arrays: TubeArrays = {
      positions: all.position.subarray(v * 3, (v + vertices) * 3),
      normals: all.normal.subarray(v * 3, (v + vertices) * 3),
      uvs: all.uv.subarray(v * 2, (v + vertices) * 2),
      index: own.index,
    };
    const color = linear(looks[k].color), weave = linear(looks[k].weave ?? looks[k].color);
    for (let j = v; j < v + vertices; j++) {
      all.tint.set([color.r, color.g, color.b], j * 3);
      all.weave.set([weave.r, weave.g, weave.b], j * 3);
      all.look.set([0, 1, looks[k].weave ? 1 : 0], j * 3);
    }
    v += vertices;
    i += indices;
    return { arrays, opts: options[k], from };
  });
  const geometry = new BufferGeometry();
  const live = (a: Float32Array, m: number) => new BufferAttribute(a, m).setUsage(DynamicDrawUsage);
  const normal = live(all.normal, 3);
  geometry.setAttribute("position", live(all.position, 3));
  geometry.setAttribute("normal", normal);
  // A tube's own normals already close its hull.
  geometry.setAttribute("outlineNormal", normal);
  geometry.setAttribute("uv", live(all.uv, 2));
  for (const name of ["tint", "weave", "look"] as const) geometry.setAttribute(name, new BufferAttribute(all[name], 3));
  geometry.setAttribute("bone", new BufferAttribute(new Float32Array(n), 1));
  geometry.setIndex(new BufferAttribute(index, 1));
  return { geometry, strands };
}

/** Sweeps the strands that moved. */
export function writeSoft({ geometry, strands }: Soft, player: Player) {
  const { position, normal, uv } = geometry.attributes as Record<string, BufferAttribute>;
  strands.forEach(({ arrays, opts, from }, k) => {
    const s = player.strands[k];
    if (!s.changed) return;
    if (s.shown) {
      opts.uStart = s.slide;
      opts.upFlat = s.across ?? undefined;
      writeTube(s.points, s.points.length / 3, opts, arrays);
    } else arrays.positions.fill(0);
    const n = arrays.positions.length / 3;
    for (const [a, m] of [[position, 3], [normal, 3], [uv, 2]] as const) {
      a.addUpdateRange(from * m, n * m);
      a.needsUpdate = true;
    }
  });
}

/** Everything a stop ever draws is within this. */
export function reachOf({ head, rows }: Baked): Sphere {
  let far = 0;
  const look = (at: number) => {
    for (let f = 0; f < head.times.length; f++) {
      const r = f * head.width + at;
      if (rows[r] !== -32768) far = Math.max(far, Math.hypot(rows[r], rows[r + 1], rows[r + 2]));
    }
  };
  for (const i of head.items) look(i.at);
  for (const s of head.strands) for (let j = 0; j < s.points; j += 4) look(s.at + 1 + j * 3);
  return new Sphere(new Vector3(...head.origin), far / 1e4 + 0.25);
}
