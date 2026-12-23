import { beforeAll, describe, expect, it } from "vitest";
import { type DrawJobs, type DrawKind, draw } from "./drawing";
import { onStage } from "./face";
import { CHUNK_COUNT } from "./faceMesh";
import { STAGE_SCALE, cameraPoseAt, journeyAt, scheduleOf } from "./journey";
import { LANDMARKS } from "./landmarks";
import type { Vec3 } from "./math";
import type { Surface } from "./mountain";
import { DETAIL } from "./sceneMode";
import { drawnTerrain, surveyTerrain } from "./survey";
import { createTerrain } from "./terrain";
import { walkPage } from "./testPage";
import { createTrail } from "./trail";

/** The camera's path over the whole journey, against the rock, snow and ice
 *  as they are drawn. All in stage metres. */

const VH = 900;
const VIEW = { width: 1440, height: VH };
const { layout, scrollMax } = walkPage(VH);
const s = scheduleOf(layout);
/** Closer together than the wheel or a finger can scroll. */
const STEP = 4 / scrollMax;
const CELL = 0.5;
/** Further than this is far enough. */
const REACH = 1.25;

type Tri = readonly [Vec3, Vec3, Vec3, string];
const samples: { p: number; eye: Vec3; look: Vec3; t: number }[] = [];
const cells = new Map<string, Tri[]>();
const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
const cellOf = (v: number) => Math.floor(v / CELL);

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Distance from a point to a triangle. */
function distance(p: Vec3, [a, b, c]: Tri): number {
  const n = cross(sub(b, a), sub(c, a));
  const area = dot(n, n);
  if (area > 1e-14) {
    const inside = [[a, b], [b, c], [c, a]].every(([u, v]) => dot(cross(sub(v, u), sub(p, u)), n) >= 0);
    if (inside) return Math.abs(dot(sub(p, a), n)) / Math.sqrt(area);
  }
  return Math.min(...[[a, b], [b, c], [c, a]].map(([u, v]) => {
    const e = sub(v, u);
    const q = mix(u, v, Math.min(1, Math.max(0, dot(sub(p, u), e) / Math.max(1e-12, dot(e, e)))));
    return Math.hypot(...sub(p, q));
  }));
}

/** Does the segment p..q go through the triangle? */
function crosses(p: Vec3, q: Vec3, [a, b, c]: Tri): boolean {
  const [d, e1, e2] = [sub(q, p), sub(b, a), sub(c, a)];
  const h = cross(d, e2);
  const det = dot(e1, h);
  if (Math.abs(det) < 1e-12) return false;
  const o = sub(p, a);
  const u = dot(o, h) / det;
  const k = cross(o, e1);
  const v = dot(d, k) / det;
  const t = dot(e2, k) / det;
  return u >= 0 && v >= 0 && u + v <= 1 && t >= 0 && t <= 1;
}

const nearby = (p: Vec3) => cells.get(key(cellOf(p[0]), cellOf(p[1]), cellOf(p[2]))) ?? [];
const clearance = (p: Vec3): [number, string] =>
  nearby(p).reduce<[number, string]>((best, t) => {
    const d = distance(p, t);
    return d < best[0] ? [d, t[3]] : best;
  }, [Infinity, ""]);

beforeAll(() => {
  const trail = createTrail(drawnTerrain(surveyTerrain(createTerrain(), DETAIL.full.terrainStep)));
  for (let p = s.flyIn[0]; p <= s.pullOut[1]; p += STEP) {
    const j = journeyAt(p, layout);
    const pose = cameraPoseAt(j, trail, VIEW);
    // From further off it is the wide mountain that is in view.
    if (pose.distance / STAGE_SCALE > 12) continue;
    samples.push({
      p,
      eye: pose.position.map((v, i) => (v - pose.stage[i]) / STAGE_SCALE) as Vec3,
      look: pose.target.map((v, i) => (v - pose.position[i]) / 10) as Vec3,
      t: j.firstPerson,
    });
  }
  // Only what is near the path is kept, by the cells it can be near.
  for (const { eye } of samples) cells.set(key(...(eye.map(cellOf) as Vec3)), []);
  const add = (name: string, surface: Surface, place: (p: Vec3) => Vec3 = (p) => p) => {
    const { position, index } = surface;
    const at = (i: number) => place([position[i * 3], position[i * 3 + 1], position[i * 3 + 2]]);
    for (let i = 0; i < index.length; i += 3) {
      const tri: Tri = [at(index[i]), at(index[i + 1]), at(index[i + 2]), name];
      const lo = [0, 1, 2].map((c) => cellOf(Math.min(tri[0][c], tri[1][c], tri[2][c]) - REACH));
      const hi = [0, 1, 2].map((c) => cellOf(Math.max(tri[0][c], tri[1][c], tri[2][c]) + REACH));
      if ((hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]) > cells.size * 4) {
        for (const [k, list] of cells) if (k.split(",").every((v, c) => +v >= lo[c] && +v <= hi[c])) list.push(tri);
        continue;
      }
      for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) cells.get(key(x, y, z))?.push(tri);
    }
  };
  const ask = <K extends DrawKind>(kind: K, what: DrawJobs[K]["ask"]) => draw({ id: 0, kind, ask: what } as never).answer as DrawJobs[K]["answer"];
  for (let chunk = 0; chunk < CHUNK_COUNT; chunk++) add("wall", ask("chunk", { chunk, detail: { step: 0.06, hatch: 1, grain: 0 } }).surface, onStage);
  for (const kind of ["foot", "glacier", "massif", "ridge"] as const) add(kind, ask(kind, { coarse: 1 }).surface);
  for (const { id } of LANDMARKS) add(id, ask("landmark", { id, coarse: 1 }).surface);
}, 120_000);

describe("the camera's path", () => {
  it("never goes through rock, snow or ice", () => {
    const through: string[] = [];
    for (let i = 1; i < samples.length; i++) {
      const [a, b] = [samples[i - 1], samples[i]];
      if (b.p - a.p > STEP * 1.5) continue;
      const hit = [...nearby(a.eye), ...nearby(b.eye)].find((t) => crosses(a.eye, b.eye, t));
      if (hit) through.push(`${hit[3]} at ${Math.round(b.p * scrollMax)} px`);
    }
    expect(through).toEqual([]);
  }, 60_000);

  it("keeps an eye's distance on foot and an arm's length on the wall", () => {
    const close = new Map<string, { d: number; least: number }>();
    for (const { p, eye, t } of samples) {
      const [d, what] = clearance(eye);
      const onFoot = p > s.sunrise.leave && p < s.midScramble;
      // Scrambling, the next step is before their chest.
      const least = t < 1 ? 0.35 : onFoot ? (p < s.atScramble ? 0.9 : 0.68) : 0.33;
      const place = `${what} near ${Math.round((p * scrollMax) / 200) * 200} px`;
      if (d < least && d < (close.get(place)?.d ?? Infinity)) close.set(place, { d, least });
    }
    expect([...close].map(([place, { d, least }]) => `${place}: ${d.toFixed(2)} m, wanted ${least}`)).toEqual([]);
  }, 60_000);

  it("does not jump: neither the place nor the view", () => {
    const jumps: string[] = [];
    for (let i = 1; i < samples.length; i++) {
      const [a, b] = [samples[i - 1], samples[i]];
      if (b.p - a.p > STEP * 1.5) continue;
      // Per screen of scroll. Coming and going it is the pace that is held
      // steady (journey.test.ts).
      const screens = ((b.p - a.p) * scrollMax) / VH;
      const moved = Math.hypot(...sub(b.eye, a.eye)) / screens;
      const turned = Math.acos(Math.min(1, dot(a.look, b.look) / (Math.hypot(...a.look) * Math.hypot(...b.look)))) / screens;
      const at = `${Math.round(b.p * scrollMax)} px`;
      if (b.t === 1 && moved > 26) jumps.push(`moves ${moved.toFixed(1)} m a screen at ${at}`);
      if (turned > 6.5) jumps.push(`turns ${((turned * 180) / Math.PI).toFixed(0)} degrees a screen at ${at}`);
    }
    expect(jumps).toEqual([]);
  });
});
