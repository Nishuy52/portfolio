import { beforeAll, describe, expect, it } from "vitest";
import { strokeVertex } from "@/components/scene/materials";
import { type DrawJobs, type DrawKind, draw } from "./drawing";
import { onStage } from "./face";
import { CHUNK_COUNT } from "./faceMesh";
import { SIDE_TRAIL, SIDE_WANDS } from "./glacier";
import { journeyAt } from "./journey";
import { LANDMARKS } from "./landmarks";
import type { Vec3 } from "./math";
import type { Surface } from "./mountain";
import { drawParty } from "./party";
import { SECOND_PATH, getRidge } from "./placements";
import { drawSecond, posable, poseSecond, secondAt } from "./second";
import type { StrokeArrays } from "./strokes";
import { walkPage } from "./testPage";

/** Every pen stroke lies on something that is drawn: none hangs in the air
 *  or runs straight across a hollow. Stage metres. */

const CELL = 0.5;
type Tri = readonly [Vec3, Vec3, Vec3];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function distance(p: Vec3, [a, b, c]: Tri): number {
  const n = cross(sub(b, a), sub(c, a));
  const area = dot(n, n);
  if (area > 1e-14) {
    const side = (u: Vec3, v: Vec3) => dot(cross(sub(v, u), sub(p, u)), n) >= 0;
    if (side(a, b) && side(b, c) && side(c, a)) return Math.abs(dot(sub(p, a), n)) / Math.sqrt(area);
  }
  const edge = (u: Vec3, v: Vec3) => {
    const e = sub(v, u);
    return Math.hypot(...sub(p, mix(u, v, Math.min(1, Math.max(0, dot(sub(p, u), e) / Math.max(1e-12, dot(e, e)))))));
  };
  return Math.min(edge(a, b), edge(b, c), edge(c, a));
}

/** The marker flags on the glacier are ink alone: a pole and its pennant. */
const onFlag = ([x, , z]: Vec3) => SIDE_WANDS.some((s) => {
  const [fx, d] = SIDE_TRAIL.at(s);
  return x > fx - 0.05 && x < fx + 0.45 && Math.abs(z + d) < 0.05;
});

const cells = new Map<string, Tri[]>();
const cellOf = (v: number) => Math.floor(v / CELL);
const drawings: { name: string; strokes: StrokeArrays; place: (p: Vec3) => Vec3 }[] = [];

const FAR = 22;
const { layout, scrollMax } = walkPage(900);
const path: Vec3[] = [];
for (let y = 0; y <= scrollMax; y += 60) {
  const j = journeyAt(y / scrollMax, layout);
  const last = path[path.length - 1];
  if (j.firstPerson === 1 && (!last || Math.hypot(...sub(j.eye, last)) > 0.7)) path.push(j.eye);
}
/** How far a point is from the climber's eye, at the nearest. */
const away = (p: Vec3) => path.reduce((d, q) => Math.min(d, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])), Infinity);

beforeAll(() => {
  const ask = <K extends DrawKind>(kind: K, what: DrawJobs[K]["ask"]) => draw({ id: 0, kind, ask: what } as never).answer as DrawJobs[K]["answer"];
  const add = (name: string, { surface, strokes }: { surface: Surface; strokes: StrokeArrays }, place: (p: Vec3) => Vec3 = (p) => p) => {
    drawings.push({ name, strokes, place });
    const landmark = LANDMARKS.some((l) => l.id === name);
    const { position, index } = surface;
    const at = (i: number) => place([position[i * 3], position[i * 3 + 1], position[i * 3 + 2]]);
    for (let i = 0; i < index.length; i += 3) {
      const tri: Tri = [at(index[i]), at(index[i + 1]), at(index[i + 2])];
      if (!landmark && tri.every((p) => away(p) > FAR + 5)) continue;
      const lo = [0, 1, 2].map((c) => cellOf(Math.min(tri[0][c], tri[1][c], tri[2][c])));
      const hi = [0, 1, 2].map((c) => cellOf(Math.max(tri[0][c], tri[1][c], tri[2][c])));
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
        const k = `${x},${y},${z}`;
        const list = cells.get(k);
        if (list) list.push(tri);
        else cells.set(k, [tri]);
      }
    }
  };
  for (let chunk = 0; chunk < CHUNK_COUNT; chunk++) add("wall", ask("chunk", { chunk, detail: { step: 0.06, hatch: 1, grain: 0 } }), onStage);
  for (const kind of ["foot", "glacier", "massif", "ridge"] as const) add(kind, ask(kind, { coarse: 1 }));
  for (const { id } of LANDMARKS) add(id, ask("landmark", { id, coarse: 1 }));
}, 180_000);

/** A drawing on its own, as a list of loose strokes. */
function looseOn({ surface, strokes }: { surface: Surface; strokes: StrokeArrays }, allowed: number): string[] {
  const at = (q: Float32Array, i: number): Vec3 => [q[i * 3], q[i * 3 + 1], q[i * 3 + 2]];
  const tris: Tri[] = [];
  for (let i = 0; i < surface.index.length; i += 3) tris.push([0, 1, 2].map((k) => at(surface.position, surface.index[i + k])) as unknown as Tri);
  const lo = tris.map((t) => [0, 1, 2].map((c) => Math.min(t[0][c], t[1][c], t[2][c]) - allowed));
  const hi = tris.map((t) => [0, 1, 2].map((c) => Math.max(t[0][c], t[1][c], t[2][c]) + allowed));
  const out: string[] = [];
  for (let i = 0; i < strokes.index.length; i += 6) {
    const mid = mix(at(strokes.position, strokes.index[i]), at(strokes.position, strokes.index[i + 2]), 0.5);
    if (!tris.some((t, k) => mid.every((v, c) => v >= lo[k][c] && v <= hi[k][c]) && distance(mid, t) <= allowed)) out.push(mid.map((v) => v.toFixed(2)).join(", "));
  }
  return out;
}

describe("pen strokes", () => {
  it.each(["reach", "belay"] as const)("lie on the people: %s", (pose) => {
    expect(looseOn(drawParty(pose), 0.03)).toEqual([]);
  }, 60_000);

  it("lie on the second, all along the ridge", () => {
    const rig = drawSecond();
    const hitch = getRidge().stance.masterPoint;
    const out = posable(rig);
    for (const progress of [0, 0.3, 0.55, 0.8, 1]) {
      poseSecond(rig, secondAt(SECOND_PATH, progress, hitch), out);
      expect(looseOn(out, 0.012), `${progress}`).toEqual([]);
    }
  }, 60_000);

  it("stay where they are when they are too faint to see", () => {
    // A corner moved elsewhere stretches the stroke across the sky.
    expect(strokeVertex.match(/gl_Position\s*=[^;]+;/g)).toEqual(["gl_Position = clip;"]);
  });

  it("lie on the surface that is shown", () => {
    const loose = new Map<string, { n: number; worst: number; where: string }>();
    for (const { name, strokes, place } of drawings) {
      const { position: q, info, index } = strokes;
      const at = (i: number) => place([q[i * 3], q[i * 3 + 1], q[i * 3 + 2]]);
      for (let i = 0; i < index.length; i += 6) {
        const [a, b] = [index[i], index[i + 2]];
        if (Math.abs(info[a * 4 + 1]) + Math.abs(info[b * 4 + 1]) < 0.004) continue;
        const mid = mix(at(a), at(b), 0.5);
        if (name === "glacier" && onFlag(mid)) continue;
        const far = away(mid);
        const landmark = LANDMARKS.some((l) => l.id === name);
        if (far > FAR && !landmark) continue;
        // A hand from close by, and what looks as small from further off.
        const allowed = 0.085 + (landmark ? 0.04 : 0.02) * far;
        const r = Math.ceil(allowed / CELL);
        const c = mid.map(cellOf);
        let d = Infinity;
        search: for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) {
          for (const t of cells.get(`${c[0] + x},${c[1] + y},${c[2] + z}`) ?? []) {
            d = Math.min(d, distance(mid, t));
            if (d <= allowed) break search;
          }
        }
        if (d <= allowed) continue;
        const seen = loose.get(name) ?? { n: 0, worst: 0, where: "" };
        seen.n++;
        if (d > seen.worst) [seen.worst, seen.where] = [d, mid.map((v) => v.toFixed(1)).join(", ")];
        loose.set(name, seen);
      }
    }
    expect([...loose].map(([name, l]) => `${name}: ${l.n} loose, worst ${l.worst.toFixed(2)} m at ${l.where}`)).toEqual([]);
  }, 180_000);
});
