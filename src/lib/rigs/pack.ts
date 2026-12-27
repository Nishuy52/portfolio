/**
 * The baked form of a stop. Its frames are taken where the motion needs them,
 * so that what is drawn between two of them is right to a fraction of a
 * millimetre; a frame is a row of 16-bit numbers.
 */

import { vDist, vLerp } from "@/lib/gear/math";
import type { GripPoint, HandPose, Quat, Vec3 } from "@/lib/gear/types";
import type { ItemSpec, Moment, Stop, StrandSpec } from "./model";
import type { RigFrame } from "./contract";

/** Steps per metre; range is 3.2 m either side of the origin. */
const PLACE = 1e4;
const TURN = 3e4;
const PARAM = 800;
const ACROSS = 120;
const HIDDEN = -32768;

/** An item's row: 3 place, 4 turn, then its params. A strand's: slide, then 3 (or 6) a point. Each starts with HIDDEN while it is not there. */
export interface Head {
  origin: Vec3;
  items: { name: string; spec: ItemSpec; at: number; params: number }[];
  strands: { name: string; spec: StrandSpec; at: number; points: number; flat: boolean }[];
  width: number;
  /** Progress at each frame. */
  times: number[];
}
export interface Baked {
  head: Head;
  /** Frame after frame. */
  rows: Int16Array;
}

const signed = (q: Quat, near: Quat | null): Quat => (near && q[0] * near[0] + q[1] * near[1] + q[2] * near[2] + q[3] * near[3] < 0 ? [-q[0], -q[1], -q[2], -q[3]] : q);
const fit = (x: number): number => {
  const n = Math.round(x);
  if (n <= HIDDEN || n > 32767) throw new Error(`Out of range: ${x}`);
  return n;
};

/* ---------- which frames ---------- */

/** Anything that must not be blended across: what is there, and who holds what. */
const signature = (m: Moment) =>
  [
    ...Object.entries(m.items).map(([k, v]) => (v ? k : "")),
    ...Object.entries(m.strands).map(([k, v]) => (v ? `${k}${v.points.length}` : "")),
    // What a grip's turn means goes by its pose.
    m.grips.left ? `L${m.grips.left.pose}${m.grips.left.phase}` : "",
    m.grips.right ? `R${m.grips.right.pose}${m.grips.right.phase}` : "",
    m.ropeIn ? "i" : "",
    m.ropeOut ? "o" : "",
  ].join("|");

/** The furthest anything is from where a blend of `a` and `b` has it, metres. */
function miss(a: Moment, b: Moment, m: Moment, t: number): number {
  let worst = 0;
  // A limp sling on its way over a block is on the move all along: a millimetre and a half does not show.
  const limp = m.grips.right?.phase === "pass" ? 0.4 : 1;
  const at = (p: Vec3, q: Vec3, r: Vec3) => (worst = Math.max(worst, limp * vDist(vLerp(p, q, t), r)));
  for (const k in m.strands) {
    const [p, q, r] = [a.strands[k], b.strands[k], m.strands[k]];
    if (p && q && r) {
      for (let i = 0; i < r.points.length; i += 2) at(p.points[i], q.points[i], r.points[i]);
      const end = r.points.length - 1;
      at(p.points[end], q.points[end], r.points[end]);
    }
  }
  for (const k in m.items) {
    const [p, q, r] = [a.items[k], b.items[k], m.items[k]];
    if (!p || !q || !r) continue;
    at(p.pose.position, q.pose.position, r.pose.position);
    // A turn is out by its angle at a few centimetres.
    const o = q.pose.orientation, s = signed(p.pose.orientation, o), n = signed(r.pose.orientation, o);
    worst = Math.max(worst, 0.06 * Math.hypot(...n.map((x, i) => x - (s[i] + (o[i] - s[i]) * t))));
    r.params?.forEach((x, i) => (worst = Math.max(worst, 0.012 * Math.abs(x - (p.params![i] + (q.params![i] - p.params![i]) * t)))));
  }
  for (const h of ["left", "right"] as const) {
    const [p, q, r] = [a.grips[h], b.grips[h], m.grips[h]];
    // Hands are followed less closely than what they hold.
    if (p && q && r) worst = Math.max(worst, 0.2 * vDist(vLerp(p.position, q.position, t), r.position));
  }
  return worst;
}

export const FINEST = 1 / 2048;
/** Frames so that nothing is ever further than `within` from where it belongs. */
function sample(stop: Stop, within: number): { times: number[]; moments: Moment[] } {
  const first = 48;
  const times: number[] = [], moments: Moment[] = [];
  const add = (t: number, m: Moment) => (times.push(t), moments.push(m));
  const between = (t0: number, m0: Moment, t1: number, m1: Moment) => {
    if (t1 - t0 <= FINEST) return;
    const same = signature(m0) === signature(m1);
    const mid = (t0 + t1) / 2, m = stop.at(mid);
    const quarter = stop.at((t0 + mid) / 2), late = stop.at((mid + t1) / 2);
    if (same && signature(m) === signature(m0) && miss(m0, m1, m, 0.5) < within && miss(m0, m1, quarter, 0.25) < within && miss(m0, m1, late, 0.75) < within) return;
    between(t0, m0, mid, m);
    add(mid, m);
    between(mid, m, t1, m1);
  };
  let before = stop.at(0);
  add(0, before);
  for (let i = 1; i <= first; i++) {
    const t = i / first, m = stop.at(t);
    between((i - 1) / first, before, t, m);
    add(t, m);
    before = m;
  }
  return { times, moments };
}

/* ---------- fewer points ---------- */

/** Points of a strand that can go without it leaving its line, in any frame, by more than `within`. */
function keep(lines: readonly (readonly Vec3[])[], within: number): number[] {
  const n = lines[0].length;
  // Every point is still within a short reach of the next, for the turns of the section.
  const LONGEST = 14;
  const kept = [0];
  const off = (l: readonly Vec3[], a: number, b: number, i: number) => {
    const [p, q, r] = [l[a], l[b], l[i]];
    const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], e = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const ll = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
    const t = ll ? Math.max(0, Math.min(1, (d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) / ll)) : 0;
    return Math.hypot(e[0] - t * d[0], e[1] - t * d[1], e[2] - t * d[2]);
  };
  for (let a = 0; a < n - 1; ) {
    let b = a + 1;
    while (b < n - 1 && b - a < LONGEST) {
      const c = b + 1;
      let fine = true;
      for (const l of lines) {
        for (let i = a + 1; fine && i < c; i++) if (off(l, a, c, i) > within) fine = false;
        if (!fine) break;
      }
      if (!fine) break;
      b = c;
    }
    kept.push(b);
    a = b;
  }
  return kept;
}

export const ACCURACY = 0.0006;
const LINE = 0.0002;

export interface Work {
  baked: Baked;
  hands: { times: number[]; moments: Moment[] };
}

export function bake(stop: Stop, within = ACCURACY): Work {
  const { times, moments } = sample(stop, within);
  const { origin } = stop;
  let width = 0;
  const items = Object.entries(stop.items).map(([name, spec]) => {
    const params = moments.map((m) => m.items[name]?.params?.length ?? 0).reduce((a, b) => Math.max(a, b), 0);
    const at = width;
    width += 7 + params;
    return { name, spec, at, params };
  });
  const thin: Record<string, number[]> = {};
  const strands = Object.entries(stop.strands).map(([name, spec]) => {
    const shown = moments.map((m) => m.strands[name]).filter((s) => !!s);
    if (!shown.length) throw new Error(`${stop.id}: ${name} is never drawn`);
    const n = shown[0].points.length;
    if (shown.some((s) => s.points.length !== n)) throw new Error(`${stop.id}: ${name} changes its number of points`);
    const kept = (thin[name] = keep(shown.map((s) => s.points), LINE));
    // The turn of flat webbing needs its points as well.
    const flat = !!shown[0].across;
    const at = width;
    width += 1 + kept.length * (flat ? 6 : 3);
    return { name, spec, at, points: kept.length, flat };
  });
  const rows = new Int16Array(times.length * width);
  const turns: Record<string, Quat> = {};
  moments.forEach((m, k) => {
    const row = rows.subarray(k * width, (k + 1) * width);
    // What is hidden keeps its last place, which costs nothing to store.
    if (k) row.set(rows.subarray((k - 1) * width, k * width));
    for (const { name, at, params } of items) {
      const s = m.items[name];
      if (!s) {
        row[at] = HIDDEN;
        continue;
      }
      const q = signed(s.pose.orientation, turns[name] ?? null);
      turns[name] = q;
      s.pose.position.forEach((v, i) => (row[at + i] = fit((v - origin[i]) * PLACE)));
      q.forEach((v, i) => (row[at + 3 + i] = fit(v * TURN)));
      for (let i = 0; i < params; i++) row[at + 7 + i] = fit((s.params?.[i] ?? 0) * PARAM);
    }
    for (const { name, at, flat } of strands) {
      const s = m.strands[name];
      if (!s) {
        row[at] = HIDDEN;
        continue;
      }
      row[at] = fit((s.slide ?? 0) * PLACE);
      const n = thin[name].length;
      thin[name].forEach((i, j) => {
        for (let a = 0; a < 3; a++) {
          row[at + 1 + j * 3 + a] = fit((s.points[i][a] - origin[a]) * PLACE);
          if (flat) row[at + 1 + (n + j) * 3 + a] = fit(s.across![i][a] * ACROSS);
        }
      });
    }
  });
  return { baked: { head: { origin, items, strands, width, times }, rows }, hands: { times, moments } };
}

/* ---------- to bytes ---------- */

/** Columns that go much as the one three before them does: the same axis of the point before. */
function followers({ width, strands }: Pick<Head, "width" | "strands">): Uint8Array {
  const f = new Uint8Array(width);
  for (const { at, points, flat } of strands) for (let g = 0; g < (flat ? 2 : 1); g++) f.fill(1, at + 4 + g * points * 3, at + 1 + (g + 1) * points * 3);
  return f;
}

/** Column by column, each number as what it differs by from the frame before (and from how the point before it moved); low bytes, then high. */
function encode(rows: Int16Array, width: number, follows: Uint8Array): Uint8Array {
  const n = rows.length / width, out = new Uint8Array(rows.length * 2);
  let k = 0;
  for (let c = 0; c < width; c++)
    for (let f = 0; f < n; f++, k++) {
      const i = f * width + c;
      const d = ((rows[i] - (f ? rows[i - width] : 0) - (follows[c] ? rows[i - 3] - (f ? rows[i - width - 3] : 0) : 0)) << 16) >> 16;
      const z = ((d << 1) ^ (d >> 31)) & 0xffff;
      out[k] = z & 255;
      out[k + rows.length] = z >> 8;
    }
  return out;
}
/** Lets the page draw a frame. */
const pause = () => new Promise<void>((r) => setTimeout(r));
/** At most this long at a time, ms: a belay has millions of numbers. */
const STRETCH = 8;

async function decode(bytes: Uint8Array, width: number, follows: Uint8Array): Promise<Int16Array> {
  const size = bytes.length / 2, n = size / width;
  if (!Number.isInteger(n)) throw new Error("Baked stop is cut short");
  const rows = new Int16Array(size);
  let since = performance.now();
  for (let f = 0; f < n; f++) {
    for (let c = 0; c < width; c++) {
      const i = f * width + c, k = c * n + f, z = bytes[k] | (bytes[k + size] << 8);
      rows[i] = (f ? rows[i - width] : 0) + (follows[c] ? rows[i - 3] - (f ? rows[i - width - 3] : 0) : 0) + ((z >>> 1) ^ -(z & 1));
    }
    if (performance.now() - since > STRETCH) {
      await pause();
      since = performance.now();
    }
  }
  return rows;
}

/** A stop's file: what is in it, and its frames and hands as bytes. */
export interface StopFile {
  head: Head;
  hands: Omit<HandTrack, "rows">;
}
export function toBytes({ head, rows }: Baked, hands: HandTrack): Uint8Array {
  const a = encode(rows, head.width, followers(head)), b = encode(hands.rows, ROW, new Uint8Array(ROW));
  const all = new Uint8Array(a.length + b.length);
  all.set(a);
  all.set(b, a.length);
  return all;
}
export async function fromBytes(bytes: Uint8Array, { head, hands }: StopFile): Promise<{ baked: Baked; hands: HandTrack }> {
  const size = head.times.length * head.width * 2;
  if (bytes.length !== size + hands.times.length * ROW * 2) throw new Error("Baked stop is cut short");
  return {
    baked: { head, rows: await decode(bytes.subarray(0, size), head.width, followers(head)) },
    hands: { ...hands, rows: await decode(bytes.subarray(size), ROW, new Uint8Array(ROW)) },
  };
}

export const toText = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
};
export function fromText(text: string): Uint8Array<ArrayBuffer> {
  const s = atob(text), bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

/* ---------- playing back ---------- */

/** The frames either side of a moment and how far between them it is. */
export function between(times: readonly number[], progress: number): { a: number; b: number; t: number } {
  const p = Math.min(1, Math.max(0, progress));
  let lo = 0, hi = times.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (times[m] <= p) lo = m;
    else hi = m;
  }
  const t = (p - times[lo]) / (times[hi] - times[lo]);
  return t >= 1 ? { a: hi, b: hi, t: 0 } : { a: lo, b: hi, t };
}

/** Plays a baked stop into arrays it owns; nothing is allocated from frame to frame. */
/** How far a strand has run along itself since it was first there, metres, by progress. */
export function slideOf({ head, rows }: Baked, name: string): (progress: number) => number {
  const at = head.strands.find((s) => s.name === name)?.at;
  if (at === undefined) return () => 0;
  const runs = head.times.map((_, i) => rows[i * head.width + at]), first = runs.find((r) => r !== HIDDEN) ?? 0;
  const by = runs.map((r) => (r === HIDDEN ? 0 : Math.max(0, r - first) / PLACE));
  return (progress) => {
    const { a, b, t } = between(head.times, progress);
    return by[a] + (by[b] - by[a]) * t;
  };
}

export class Player {
  readonly items: { shown: boolean; position: Float32Array; turn: Float32Array; params: Float32Array; changed: boolean }[];
  readonly strands: { shown: boolean; points: Float32Array; across: Float32Array | null; slide: number; changed: boolean }[];
  private last = -1;

  constructor(readonly baked: Baked) {
    const { items, strands } = baked.head;
    this.items = items.map((i) => ({ shown: false, position: new Float32Array(3), turn: new Float32Array(4), params: new Float32Array(i.params), changed: true }));
    this.strands = strands.map((s) => ({ shown: false, points: new Float32Array(s.points * 3), across: s.flat ? new Float32Array(s.points * 3) : null, slide: 0, changed: true }));
  }

  /** False if nothing has moved since the last call. */
  seek(progress: number): boolean {
    const { head, rows } = this.baked;
    const p = Math.min(1, Math.max(0, progress));
    if (p === this.last) return false;
    this.last = p;
    const { a, b, t } = between(head.times, p);
    const A = a * head.width, B = b * head.width;
    let changed = false;
    const read = (into: Float32Array, at: number, n: number, scale: number, from = 0, off?: Vec3) => {
      let moved = false;
      for (let i = 0; i < n; i++) {
        const x = rows[A + at + i];
        const y = rows[B + at + i];
        const v = Math.fround((x + (y - x) * t) / scale + (off ? off[i % 3] : 0));
        if (into[from + i] !== v) {
          into[from + i] = v;
          moved = true;
        }
      }
      return moved;
    };
    const show = (s: { shown: boolean; changed: boolean }, at: number) => {
      const shown = rows[A + at] !== HIDDEN && rows[B + at] !== HIDDEN;
      const flipped = shown !== s.shown;
      s.shown = shown;
      s.changed = flipped;
      return shown;
    };
    head.items.forEach((h, k) => {
      const s = this.items[k];
      if (show(s, h.at)) {
        const m = [read(s.position, h.at, 3, PLACE, 0, head.origin), read(s.turn, h.at + 3, 4, TURN), read(s.params, h.at + 7, h.params, PARAM)];
        s.changed ||= m.includes(true);
      }
      changed ||= s.changed;
    });
    head.strands.forEach((h, k) => {
      const s = this.strands[k];
      if (show(s, h.at)) {
        const slide = Math.fround((rows[A + h.at] + (rows[B + h.at] - rows[A + h.at]) * t) / PLACE);
        const m = [read(s.points, h.at + 1, h.points * 3, PLACE, 0, head.origin), !!s.across && read(s.across, h.at + 1 + h.points * 3, h.points * 3, ACROSS)];
        s.changed ||= m.includes(true) || slide !== s.slide;
        s.slide = slide;
      }
      changed ||= s.changed;
    });
    return changed;
  }
}

/* ---------- hands and rope ends ---------- */

const POSES: readonly HandPose[] = ["reach", "grip", "place-nut", "squeeze-trigger", "clip", "pull-rope", "open"];
/** place 3, turn 4, pose, phase; for each hand. */
const HAND = 9;
const ROW = 2 * HAND + 6;

export interface HandTrack {
  origin: Vec3;
  times: readonly number[];
  phases: readonly string[];
  /** ROW numbers a frame. */
  rows: Int16Array;
}

export function packHands(origin: Vec3, { times, moments }: Work["hands"]): HandTrack {
  const phases: string[] = [];
  const phase = (p: string) => (phases.includes(p) ? phases.indexOf(p) : phases.push(p) - 1);
  const last: Partial<Record<"left" | "right", Quat>> = {};
  const rowOf = (m: Moment) => {
    const row: number[] = [];
    const place = (p: Vec3) => row.push(...p.map((v, i) => fit((v - origin[i]) * PLACE)));
    for (const h of ["left", "right"] as const) {
      const g = m.grips[h];
      if (!g) {
        row.push(HIDDEN, ...Array<number>(HAND - 1).fill(0));
        continue;
      }
      place(g.position);
      const q = (last[h] = signed(g.orientation, last[h] ?? null));
      row.push(...q.map((v) => fit(v * TURN)), POSES.indexOf(g.pose ?? "grip"), phase(g.phase));
    }
    for (const end of [m.ropeIn, m.ropeOut]) {
      if (end) place(end);
      else row.push(HIDDEN, 0, 0);
    }
    return row;
  };
  const rows = moments.map(rowOf);
  // Frames that a straight line between their neighbours gives anyway are left out.
  const kept: number[] = [];
  const near = (x: number, y: number, c: number) => Math.abs(x - y) <= (c < 2 * HAND && c % HAND > 2 ? 150 : 5);
  const spans = (a: number, b: number) => {
    for (let i = a + 1; i < b; i++) {
      const t = (times[i] - times[a]) / (times[b] - times[a]);
      for (let c = 0; c < ROW; c++) {
        const [x, y, z] = [rows[a][c], rows[b][c], rows[i][c]];
        const stepped = (c < 2 * HAND && c % HAND > 6) || x === HIDDEN || y === HIDDEN || z === HIDDEN;
        if (stepped ? x !== y || x !== z : !near(x + (y - x) * t, z, c)) return false;
      }
    }
    return true;
  };
  for (let a = 0; a < rows.length; ) {
    kept.push(a);
    let b = a + 1;
    while (b + 1 < rows.length && spans(a, b + 1)) b++;
    a = b;
  }
  return { origin, times: kept.map((k) => times[k]), phases, rows: Int16Array.from(kept.flatMap((k) => rows[k])) };
}

/** Reads a hand track. */
export function handPlayer({ origin, times, phases, rows }: HandTrack): (progress: number) => RigFrame {
  return (progress) => {
    const { a, b, t } = between(times, progress);
    const x = (c: number) => rows[a * ROW + c], mix = (c: number) => x(c) + (rows[b * ROW + c] - x(c)) * t;
    const there = (c: number) => x(c) !== HIDDEN && rows[b * ROW + c] !== HIDDEN;
    const place = (c: number): Vec3 => [mix(c) / PLACE + origin[0], mix(c + 1) / PLACE + origin[1], mix(c + 2) / PLACE + origin[2]];
    const hand = (c: number): GripPoint | undefined => {
      if (!there(c)) return undefined;
      const same = x(c + 7) === rows[b * ROW + c + 7] && x(c + 8) === rows[b * ROW + c + 8], turn = same ? mix : x;
      const q = [turn(c + 3), turn(c + 4), turn(c + 5), turn(c + 6)] as const, l = Math.hypot(...q);
      return { position: place(c), orientation: [q[0] / l, q[1] / l, q[2] / l, q[3] / l], pose: POSES[x(c + 7)], phase: phases[x(c + 8)] };
    };
    const left = hand(0), right = hand(HAND);
    return { grips: { ...(left && { left }), ...(right && { right }) }, ropeIn: there(2 * HAND) ? place(2 * HAND) : null, ropeOut: there(2 * HAND + 3) ? place(2 * HAND + 3) : null };
  };
}
