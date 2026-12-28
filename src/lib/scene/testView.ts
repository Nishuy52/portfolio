/** For tests: what the camera of the journey really sees, as a small picture
 *  of the surfaces that are drawn. Finds where they are open: a sheet that
 *  simply ends in front of something further off, and faces seen from behind. */

import { type DrawJobs, type DrawKind, draw } from "./drawing";
import { FACE_V, WALL_BREAK, wallRise, wallSetback } from "./face";
import { CHUNK_HEIGHT } from "./faceMesh";
import { shows } from "./inView";
import { type Part, PARTS, jobOf, middleOfChunk, partName } from "./jobs";
import { STAGE_SCALE, type Viewport, cameraPoseAt, journeyAt } from "./journey";
import type { Vec3 } from "./math";
import type { Surface } from "./mountain";
import { walkPage } from "./testPage";
import type { RouteLayout } from "./route";
import { DETAIL, type SceneDetail } from "./sceneMode";
import { drawnTerrain, surveyTerrain } from "./survey";
import { createTerrain } from "./terrain";
import { type Trail, createTrail } from "./trail";

interface Model {
  name: string;
  /** Stage metres. */
  position: Float32Array;
  index: Uint32Array;
  /** Pairs of vertices: the edges that only one triangle has. */
  open: Uint32Array;
  /** Filled in when asked for. */
  along?: Map<string, [Vec3, number][]>;
  sheets?: Uint32Array;
  faces?: Map<string, number[]>;
}

export interface Opening {
  kind: "edge" | "back";
  part: string;
  /** What shows past it. */
  behind: string;
  /** Stage metres. */
  at: Vec3;
  /** In the frame, 0..1 from the top left. */
  x: number;
  y: number;
  /** How much further off that is, metres. */
  gap: number;
  /** Length in the frame, as a share of its height. */
  size: number;
}

/** Corners closer than this are one, metres. */
const WELD = 0.002;

function openEdges({ position, index, cover }: Surface): Uint32Array {
  const ids = new Map<string, number>();
  const same = new Uint32Array(position.length / 3);
  for (let i = 0; i < same.length; i++) {
    const k = [0, 1, 2].map((c) => Math.round(position[i * 3 + c] / WELD)).join();
    if (!ids.has(k)) ids.set(k, i);
    same[i] = ids.get(k)!;
  }
  const seen = new Map<number, number>();
  const count = same.length;
  const each = (f: (a: number, b: number, key: number, corner: number) => void) => {
    for (let i = 0; i < index.length; i += 3) for (let k = 0; k < 3; k++) {
      const [a, b] = [index[i + k], index[i + ((k + 1) % 3)]];
      const [p, q] = [same[a], same[b]];
      if (p !== q) f(a, b, Math.min(p, q) * count + Math.max(p, q), index[i + ((k + 2) % 3)]);
    }
  };
  each((_a, _b, key) => seen.set(key, (seen.get(key) ?? 0) + 1));
  const out: number[] = [];
  each((a, b, key, c) => {
    // The dark laid into a crack is not a surface.
    if (seen.get(key) === 1 && cover[a * 3 + 2] + cover[b * 3 + 2] + cover[c * 3 + 2] === 0) out.push(a, b, c);
  });
  return Uint32Array.from(out);
}

export function createTestView(layout: RouteLayout, view: Viewport, detail: SceneDetail = DETAIL.full, rows = 220) {
  const models = new Map<string, Model>();
  const trail: Trail = createTrail(drawnTerrain(surveyTerrain(createTerrain(), detail.terrainStep)));
  const build = (part: Part): Model => {
    const name = partName(part);
    const known = models.get(name);
    if (known) return known;
    const job = jobOf(part, detail);
    // The pen is not needed.
    const ask = job.kind === "chunk" ? { ...job.ask, detail: { ...job.ask.detail, hatch: 1, grain: 0 } } : job.ask;
    const { surface } = draw({ id: 0, kind: job.kind, ask } as never).answer as DrawJobs[Extract<DrawKind, "chunk">]["answer"];
    const position = surface.position.slice();
    if ("chunk" in part) {
      const v = middleOfChunk(part.chunk);
      for (let i = 0; i < position.length; i += 3) {
        position[i + 1] += wallRise(v);
        position[i + 2] -= wallSetback(v);
      }
    }
    let open = openEdges({ ...surface, position });
    if ("chunk" in part) {
      // The next piece of the wall goes on from its last row.
      const level = [0, 1].map((k) => FACE_V.from + (part.chunk + k) * CHUNK_HEIGHT).filter((v) => v > FACE_V.from && v < FACE_V.to && Math.abs(v - WALL_BREAK.v) > 1e-6);
      const joins = (i: number) => level.some((v) => Math.abs(surface.position[i * 3 + 1] - v) < 1e-4);
      open = open.filter((_, i, all) => !(joins(all[i - (i % 3)]) && joins(all[i - (i % 3) + 1])));
    }
    const made = { name, position, index: surface.index, open };
    models.set(name, made);
    return made;
  };

  /** Two sheets that end this near to each other are one surface, metres. */
  const JOINED = 0.16;
  const cellOf = (p: Vec3) => p.map((v) => Math.floor(v / JOINED));
  /** Whether another sheet's edge runs along here. */
  const isJoined = (parts: readonly Model[], own: Model, edge: number, p: Vec3): boolean => {
    const [x, y, z] = cellOf(p);
    for (const m of parts) {
      m.along ??= edgesIn(m);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        for (const [q, e] of m.along.get(`${x + i},${y + j},${z + k}`) ?? []) {
          if (m === own && sheetOf(m, m.open[e]) === sheetOf(m, m.open[edge])) continue;
          if (Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) < JOINED) return true;
        }
      }
    }
    return parts.some((m) => liesOn(m, m === own ? sheetOf(m, own.open[edge]) : -1, p));
  };
  /** Whether a point is on a face of a model, other than those of `sheet`. */
  const liesOn = (m: Model, sheet: number, p: Vec3): boolean => {
    const at = (i: number): Vec3 => [m.position[i * 3], m.position[i * 3 + 1], m.position[i * 3 + 2]];
    if (!m.faces) {
      m.faces = new Map();
      for (let i = 0; i < m.index.length; i += 3) {
        const t = [0, 1, 2].map((k) => at(m.index[i + k]));
        const [lo, hi] = [Math.min, Math.max].map((f) => [0, 2].map((c) => Math.floor(f(...t.map((v) => v[c])))));
        for (let x = lo[0]; x <= hi[0]; x++) for (let z = lo[1]; z <= hi[1]; z++) {
          const key = `${x},${z}`;
          const list = m.faces.get(key);
          if (list) list.push(i);
          else m.faces.set(key, [i]);
        }
      }
    }
    return (m.faces.get(`${Math.floor(p[0])},${Math.floor(p[2])}`) ?? []).some((i) => {
      const [a, b, c] = [0, 1, 2].map((k) => at(m.index[i + k]));
      const area = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
      const u = ((b[0] - p[0]) * (c[2] - p[2]) - (b[2] - p[2]) * (c[0] - p[0])) / area;
      const v = ((c[0] - p[0]) * (a[2] - p[2]) - (c[2] - p[2]) * (a[0] - p[0])) / area;
      if (!(u >= -0.02 && v >= -0.02 && u + v <= 1.02)) return false;
      return Math.abs(u * a[1] + v * b[1] + (1 - u - v) * c[1] - p[1]) < JOINED && sheetOf(m, m.index[i]) !== sheet;
    });
  };
  const edgesIn = (m: Model) => {
    const cells = new Map<string, [Vec3, number][]>();
    for (let e = 0; e < m.open.length; e += 3) {
      const [a, b] = [0, 1].map((k) => [0, 1, 2].map((c) => m.position[m.open[e + k] * 3 + c]));
      const n = Math.max(1, Math.ceil(Math.hypot(...a.map((v, c) => b[c] - v)) / (JOINED / 2)));
      for (let k = 0; k <= n; k++) {
        const p = a.map((v, c) => v + ((b[c] - v) * k) / n) as Vec3;
        const key = cellOf(p).join();
        cells.set(key, [...(cells.get(key) ?? []), [p, e]]);
      }
    }
    return cells;
  };
  /** Vertices that hang together are one sheet. */
  const sheetOf = (m: Model, vertex: number): number => {
    if (!m.sheets) {
      const up = Uint32Array.from({ length: m.position.length / 3 }, (_, i) => i);
      const top = (i: number) => {
        while (up[i] !== i) i = up[i] = up[up[i]];
        return i;
      };
      for (let i = 0; i < m.index.length; i += 3) for (const k of [1, 2]) up[top(m.index[i + k])] = top(m.index[i]);
      m.sheets = up.map((_, i) => top(i));
    }
    return m.sheets[vertex];
  };

  /** Where scroll progress `p` puts the camera, and what there is to see. */
  const look = (p: number) => {
    const j = journeyAt(p, layout);
    const pose = cameraPoseAt(j, trail, view);
    const eye = pose.position.map((v, i) => (v - pose.stage[i]) / STAGE_SCALE) as Vec3;
    const f = pose.target.map((v, i) => (v - pose.position[i]) / 10) as Vec3;
    const l = Math.hypot(f[0], f[2]);
    const right: Vec3 = [-f[2] / l, 0, f[0] / l];
    const up: Vec3 = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]];
    const [H, W] = [rows, Math.round((rows * view.width) / view.height)];
    const scale = H / 2 / Math.tan((pose.fov * Math.PI) / 360);
    const shown = shows(j, () => true);
    const parts = PARTS.filter((q) => shown(q) && !("set" in q && q.set === "scenery")).map(build);
    const project = (x: number, y: number, z: number): Vec3 => {
      const [a, b, c] = [x - eye[0], y - eye[1], z - eye[2]];
      const w = a * f[0] + b * f[1] + c * f[2];
      return [W / 2 + (pose.shift * W) / 2 + ((a * right[0] + b * right[1] + c * right[2]) * scale) / w, H / 2 - ((a * up[0] + b * up[1] + c * up[2]) * scale) / w, w];
    };
    /** The point on the stage at a pixel. */
    const placeOf = (px: number, py: number, near: number): Vec3 => {
      const [a, b] = [(px + 0.5 - W / 2 - (pose.shift * W) / 2) / scale, (H / 2 - py - 0.5) / scale];
      return [0, 1, 2].map((c) => eye[c] + (f[c] + a * right[c] + b * up[c]) / near) as Vec3;
    };
    return { j, pose, eye, W, H, parts, project, placeOf };
  };

  const NEAR = 0.05;
  /** The nearest surface at every pixel: 1 / depth, its part, and whether it
   *  is seen from behind. */
  const picture = (p: number) => {
    const at = look(p);
    const { W, H, parts, project } = at;
    const depth = new Float32Array(W * H);
    const part = new Int16Array(W * H).fill(-1);
    const back = new Uint8Array(W * H);
    parts.forEach((m, id) => {
      const n = m.position.length / 3;
      const s = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) s.set(project(m.position[i * 3], m.position[i * 3 + 1], m.position[i * 3 + 2]), i * 3);
      const fill = (a: ArrayLike<number>, b: ArrayLike<number>, c: ArrayLike<number>) => {
        const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (Math.abs(area) < 1e-9) return;
        const [x0, x1] = [Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5)), Math.min(W - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5))];
        const [y0, y1] = [Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5)), Math.min(H - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5))];
        const [wa, wb, wc] = [1 / a[2], 1 / b[2], 1 / c[2]];
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const [px, py] = [x + 0.5, y + 0.5];
          const u = ((c[0] - b[0]) * (py - b[1]) - (c[1] - b[1]) * (px - b[0])) / area;
          const v = ((a[0] - c[0]) * (py - c[1]) - (a[1] - c[1]) * (px - c[0])) / area;
          const w = 1 - u - v;
          if (u < 0 || v < 0 || w < 0) continue;
          const d = u * wa + v * wb + w * wc;
          const q = y * W + x;
          if (d <= depth[q]) continue;
          depth[q] = d;
          part[q] = id;
          // Anticlockwise is the front; y runs down here.
          back[q] = area > 0 ? 1 : 0;
        }
      };
      const { position, index } = m;
      for (let i = 0; i < index.length; i += 3) {
        const ids = [index[i], index[i + 1], index[i + 2]];
        const near = ids.filter((k) => s[k * 3 + 2] < NEAR).length;
        if (near === 3) continue;
        const pts = ids.map((k) => s.subarray(k * 3, k * 3 + 3));
        if (!near) {
          fill(pts[0], pts[1], pts[2]);
          continue;
        }
        // Cut off in front of the eye.
        const poly: Vec3[] = [];
        ids.forEach((k, q) => {
          const o = ids[(q + 1) % 3];
          const [d0, d1] = [s[k * 3 + 2], s[o * 3 + 2]];
          const point = (t: number) => project(...([0, 1, 2].map((c) => position[k * 3 + c] + (position[o * 3 + c] - position[k * 3 + c]) * t) as Vec3));
          if (d0 >= NEAR) poly.push(point(0));
          if (d0 < NEAR !== d1 < NEAR) poly.push(point((NEAR - d0) / (d1 - d0)));
        });
        for (let k = 2; k < poly.length; k++) fill(poly[0], poly[k - 1], poly[k]);
      }
    });
    return { ...at, depth, part, back };
  };

  /** Where the surfaces are open from here. `least`: metres between an edge
   *  and what shows past it, at 1 m, more in proportion further off. */
  const openingsAt = (p: number, least = 0.06): Opening[] => {
    const { W, H, parts, project, placeOf, pose, depth, part, back } = picture(p);
    // From outside, only the ground about the climber is drawn.
    const patch = pose.patch && { centre: pose.patch.centre.map((v, i) => (v - pose.stage[i]) / STAGE_SCALE), size: pose.patch.size.map((v) => v / STAGE_SCALE) };
    const isDrawn = (q: Vec3) => !patch || Math.hypot(...q.map((v, i) => (v - patch.centre[i]) / patch.size[i])) < 1;
    const name = (q: number) => (part[q] < 0 ? "sky" : parts[part[q]].name);
    const found = new Map<string, Opening>();
    const add = (o: Opening) => {
      if (!isDrawn(o.at)) return;
      const key = `${o.kind} ${o.part} ${o.behind}`;
      const known = found.get(key);
      if (!known) found.set(key, o);
      else {
        known.size += o.size;
        if (o.gap > known.gap) Object.assign(known, { ...o, size: known.size });
      }
    };
    for (const m of parts) {
      const at = (i: number): Vec3 => [m.position[i * 3], m.position[i * 3 + 1], m.position[i * 3 + 2]];
      for (let i = 0; i < m.open.length; i += 3) {
        const [a, b, c] = [at(m.open[i]), at(m.open[i + 1]), at(m.open[i + 2])];
        const [sa, sb, sc] = [project(...a), project(...b), project(...c)];
        if (sa[2] < NEAR * 4 || sb[2] < NEAR * 4 || sc[2] < NEAR) continue;
        const [dx, dy] = [sb[0] - sa[0], sb[1] - sa[1]];
        const long = Math.hypot(dx, dy);
        if (long < 1e-3) continue;
        // Outwards: away from its triangle.
        let [nx, ny] = [-dy / long, dx / long];
        if (nx * (sc[0] - sa[0]) + ny * (sc[1] - sa[1]) > 0) [nx, ny] = [-nx, -ny];
        const steps = Math.max(1, Math.ceil(long));
        for (let k = 0; k < steps; k++) {
          const t = (k + 0.5) / steps;
          const w = 1 / ((1 - t) / sa[2] + t / sb[2]);
          const [x, y] = [sa[0] + dx * t, sa[1] + dy * t];
          const pixel = (r: number) => {
            const [px, py] = [Math.floor(x + nx * r), Math.floor(y + ny * r)];
            return px < 0 || py < 0 || px >= W || py >= H ? -1 : py * W + px;
          };
          const [on, past, further] = [pixel(-0.8), pixel(1.2), pixel(2.4)];
          if (on < 0 || past < 0 || further < 0) continue;
          // Hidden behind something?
          if (1 / depth[on] < w * 0.985 - 0.02) continue;
          const beyond = Math.min(...[past, further].map((q) => (depth[q] ? 1 / depth[q] : 1e3)));
          if (beyond - w < least * Math.max(1, w)) continue;
          const s = t * (sa[2] / sb[2]) / (1 - t + t * (sa[2] / sb[2]));
          const spot = [0, 1, 2].map((q) => a[q] + (b[q] - a[q]) * s) as Vec3;
          if (isJoined(parts, m, i, spot)) continue;
          add({ kind: "edge", part: m.name, behind: name(past), at: spot, x: x / W, y: y / H, gap: beyond - w, size: long / steps / H });
        }
      }
    }
    for (let q = 0; q < back.length; q++) {
      if (back[q]) add({ kind: "back", part: name(q), behind: "", at: placeOf(q % W, Math.floor(q / W), depth[q]), x: (q % W) / W, y: Math.floor(q / W) / H, gap: 0, size: 1 / back.length });
    }
    return [...found.values()];
  };
  return { picture, openingsAt };
}

/** Openings smaller than this are not worth closing: how much of the picture
 *  their edges cross, as a share of its height. */
const SMALL = 0.035;

/** The openings seen between two shares of the page, one line each. */
export function openingsAlong(view: { width: number; height: number }, from: number, to: number): string[] {
  const { layout, scrollMax } = walkPage(view.height);
  const sight = createTestView(layout, view, undefined, 160);
  const out: string[] = [];
  for (let px = from * scrollMax; px <= to * scrollMax; px += 200) {
    for (const o of sight.openingsAt(px / scrollMax)) {
      if (o.size > SMALL) out.push(`${Math.round(px)} px: ${o.kind} of ${o.part} before ${o.behind}, ${o.size.toFixed(2)} at ${o.at.map((v) => v.toFixed(1))}`);
    }
  }
  return out;
}
