/**
 * The glacier crossing in first person (SPEC §16, §18): the broken rock and
 * snowy lip at the top of the lower wall, the ice rising from there, the way
 * that winds up it round the ends of the crevasses, and the scramble that
 * leads into the upper wall. The large shape of the ground, and the mountain
 * over it, are in massif.ts. Stage metres: the lip is z = 0 and the walk goes
 * towards -z; `d` is -z.
 */

import { addBlockInk } from "./blockInk";
import { type Face, TOP_OUT, WALL_BREAK } from "./face";
import { SCRAMBLE, recede, rockAt, snowHeightAt } from "./massif";
import { type Vec3, clamp01, lerp, normalize3, smoothstep } from "./math";
import { hash01, makeNoise2D, ridged } from "./noise";
import type { Drawing } from "./scenery";
import { addSheet, indexIn } from "./sheet";
import { addGrid, addSolid, emptyMesh, spreadAxis, toSurface } from "./solids";
import { boulder, inkSolid } from "./stones";
import { StrokeBuilder } from "./strokes";
import { createTrack } from "./track";
import { type Way, createWay } from "./way";

export { snowHeightAt } from "./massif";

const SEED = 8282;
const n1 = makeNoise2D(SEED);
const n2 = makeNoise2D(SEED + 1);
/** Height of the ground at the top of the lower wall. */
const LIP = WALL_BREAK.v;

/* ---------- crevasses, and the way round them ---------- */

export interface Crevasse {
  /** Middle, half length, half width (at the middle), metres. */
  x: number;
  z: number;
  half: number;
  gape: number;
  /** Turn from straight across the slope, radians. */
  turn: number;
  /** Set on the two halves of the one that is crossed on a snow bridge. */
  bridge?: "last-bridge";
}

/** The crevasses in the way: each lies across the straight line up, and the
 *  way goes round its open `end`. `side`: where the rest of it lies. */
const ACROSS: readonly { d: number; end: number; side: 1 | -1; half: number; gape: number; turn: number; bridge?: "last-bridge" }[] = [
  { d: 8.2, end: -0.75, side: 1, half: 2.4, gape: 0.27, turn: -0.12 },
  { d: 14.8, end: 0.95, side: -1, half: 5.4, gape: 0.5, turn: 0.15 },
  { d: 21.4, end: -0.95, side: 1, half: 4.1, gape: 0.36, turn: 0.2 },
  { d: 28, end: 1.05, side: -1, half: 6.6, gape: 0.72, turn: -0.08 },
  { d: 34.6, end: -0.85, side: 1, half: 5.2, gape: 0.46, turn: -0.17 },
  { d: 41.2, end: -0.9, side: -1, half: 4.6, gape: 0.42, turn: 0.05, bridge: "last-bridge" },
  { d: 41.2, end: 0.9, side: 1, half: 3.4, gape: 0.34, turn: -0.1, bridge: "last-bridge" },
];

/** The way across the glacier. */
export const GLACIER_WAY: Way = createWay({
  x: createTrack([[3.2, 0], ...ACROSS.filter((c) => !c.bridge).map((c) => [c.d, c.end - c.side * 0.95] as const), [41.2, 0], [45.5, 0]]),
  ahead: 3.6,
  gain: 0.75,
  from: 2.6,
  to: SCRAMBLE.from + 3,
});

/* ---------- the edge over the lower wall ---------- */
/** How far back from the wall the ground breaks off: beside the climbed wall
 *  the edge runs away from it, in bays and noses. */
export function brinkAt(x: number): number {
  const off = Math.max(0, Math.abs(x) - 3.1);
  const wild = smoothstep(0, 16, off);
  return 0.55 + 0.5 * off ** 0.96 + wild * (3.4 * n1(x * 0.085, 2.7) + 1.8 * n1(x * 0.23, 7.7)) + 0.28 * n2(x * 1.3, 1.1);
}
/** Rock shows for this far behind the edge; then the snow begins. */
const rockyFor = (x: number) => 1.35 + 0.6 * n2(x * 0.7, 3.5) + smoothstep(4, 20, Math.abs(x)) * (1.6 + 2.6 * n1(x * 0.14, 5.2));
/** The snow ends in a rounded bank, this high. */
const BANK = 0.34;

/** The rock rounds back over the edge within this distance. */
const roundsOver = (x: number) => 0.42 + 0.2 * n2(x * 0.9, 12.5);

/** The ground from the edge to the scramble. Its front follows the top of the
 *  lower wall, so the two are one surface. */
export function createGlacierGround(face: Face) {
  /** Distance of the edge from the lip, and its height. */
  const edgeAt = (x: number): number => {
    const aside = smoothstep(2.7, 3.5, Math.abs(x));
    return aside >= 1 ? brinkAt(x) : lerp(-face.hullHeightAt(x, TOP_OUT - 0.02) + 0.03, brinkAt(x), aside);
  };
  const heightAt = (x: number, d: number): number => {
    const behind = Math.max(0, d - edgeAt(x));
    const t = behind / rockyFor(x);
    let snow = snowHeightAt(x, -Math.max(d, 2.2));
    // Snow has sunk where it covers a crevasse, and on the bridge.
    for (const c of SAGGING) {
      const { across, share } = acrossOf(c, x, d);
      if (share < 1 && Math.abs(across) < 3 * c.gape) snow -= 0.55 * c.gape * (1 - share ** 2) * Math.exp(-((across / c.gape) ** 2));
    }
    if (t >= 1.9) return snow;
    const cell = n2(Math.round(x * 1.5 + d * 0.5) * 2.1, Math.round(d * 1.7 - x * 0.3) * 1.7);
    const fine = n2(Math.round(x * 3.4 - d * 0.6) * 1.3, Math.round(d * 3.1 + x) * 2.7);
    const ledge = LIP - 0.2 + 0.3 * behind + (0.17 * cell + 0.06 * fine) * (1 + 1.6 * smoothstep(2.5, 6, Math.abs(x))) * smoothstep(0.05, 0.4, behind);
    const level = lerp(Math.min(ledge, snow - 0.4 * BANK), snow, smoothstep(0.92, 1.75, t + drift(x, d)));
    const round = clamp01(behind / roundsOver(x));
    return lerp(TOP_OUT - 0.04, level, Math.sqrt(1 - (1 - round) ** 2));
  };
  /** Snow lies here (> 0) or rock shows: banked against the ledge behind,
   *  and drifted into its corners. */
  const snowOver = (x: number, d: number): number => {
    const t = (d - edgeAt(x)) / rockyFor(x);
    const pocket = smoothstep(0.5, 0.95, t) * smoothstep(0.1, 0.45, n1(x * 1.1, d * 1.4 + 3));
    return Math.max(smoothstep(0.94, 1.12, t + drift(x, d)), 0.75 * pocket) - 0.5;
  };
  return { edgeAt, heightAt, snowOver };
}
/** The edge of the snow wanders. */
const drift = (x: number, d: number) => 0.2 * n2(x * 0.9, d * 0.5) + 0.12 * n2(x * 2.3, d * 1.1);

/** A crevasse running out from its open end. */
function fromEnd(c: (typeof ACROSS)[number]): Crevasse {
  const along = c.side * c.half;
  const [cs, sn] = [Math.cos(c.turn), Math.sin(c.turn)];
  return { x: c.end + along * cs, z: -(c.d + along * sn), half: c.half, gape: c.gape, turn: c.turn, ...(c.bridge && { bridge: c.bridge }) };
}

/** Where (x, d) is from a crevasse: how far along it (0 the middle, 1 its
 *  ends) and across it, uphill +, metres. */
function acrossOf(c: Crevasse, x: number, d: number): { along: number; share: number; across: number } {
  const [dx, dd] = [x - c.x, d + c.z];
  const [cs, sn] = [Math.cos(c.turn), Math.sin(c.turn)];
  const along = dx * cs + dd * sn;
  const t = along / c.half;
  return { along, share: Math.abs(t), across: -dx * sn + dd * cs - bendOf(c, t) };
}
const bendOf = (c: Crevasse, t: number) => 0.09 * c.half * (t * t - 1) + 0.12 * n2(t * 2.1, c.z);
/** Half its width at `t`, -1..1 along it. */
const openAt = (c: Crevasse, t: number) => c.gape * Math.max(0, 1 - t * t) ** 0.6 * (1 + 0.3 * n1(t * 2.7, c.x));

/** Distance over the snow to the edge of a crevasse, 0 or less over it. */
export function clearOf(c: Crevasse, x: number, d: number): number {
  let least = Infinity;
  for (let k = 0; k <= 60; k++) {
    const t = k / 30 - 1;
    const [a, o] = [t * c.half, bendOf(c, t)];
    const [cs, sn] = [Math.cos(c.turn), Math.sin(c.turn)];
    least = Math.min(least, Math.hypot(x - c.x - a * cs + o * sn, d + c.z - a * sn - o * cs) - openAt(c, t));
  }
  return least;
}

/** Those in the way, and others in loose families to either side. */
export const CREVASSES: readonly Crevasse[] = [
  ...ACROSS.map(fromEnd),
  ...Array.from({ length: 46 }, (_, i): Crevasse => {
    const side = i % 2 ? 1 : -1;
    const half = 1.4 + 6.5 * hash01(i, 1, SEED) ** 1.6;
    // On the left the ice soon falls away.
    const x = side * (6 + half + (side > 0 ? 22 : 7) * hash01(i, 2, SEED) ** 1.4);
    return { x, z: -6 - (SCRAMBLE.from - 10) * hash01(i, 3, SEED) - recede(x), half, gape: 0.1 + 0.08 * half * (0.4 + hash01(i, 4, SEED)), turn: side * (0.05 + 0.32 * hash01(i, 5, SEED)) };
  }).filter((c) => [-1, 0, 1].every((t) => -c.z > brinkAt(c.x + t * c.half) + rockyFor(c.x + t * c.half) + 3 + 0.4 * c.half)),
].filter((c, i, all) => c.bridge || all.slice(0, i).every((o) => Math.hypot((o.x - c.x) / (o.half + c.half), (o.z - c.z) / 2.6) > 1));

/** Snowed over: only a trough shows. The last is the bridge. */
const SAGGING: readonly Crevasse[] = [
  { x: 5.6, z: -12.2, half: 2.6, gape: 0.4, turn: 0.2 },
  { x: -5.2, z: -18, half: 3, gape: 0.45, turn: -0.12 },
  { x: 5.4, z: -31.4, half: 2.8, gape: 0.42, turn: 0.1 },
  { x: -5.8, z: -37.6, half: 2.4, gape: 0.36, turn: -0.2 },
  { x: 0, z: -41.2, half: 1.3, gape: 0.34, turn: 0 },
];

/** Rows of the cliff under the edge, from its foot up. */
const CLIFF = { rows: 12, depth: 34 } as const;
/** Crevasses go down this far before it is dark. */
const DEEP = 4.6;

export function drawGlacier(face: Face, detail: number): Drawing {
  const { edgeAt, heightAt, snowOver } = createGlacierGround(face);
  const mesh = emptyMesh();
  const b = new StrokeBuilder();

  // Close together over the edge of the wall and round the way.
  const N = Math.round(56 / detail);
  const near = Array.from({ length: N + 1 }, (_, i) => -3.5 + (7 * i) / N);
  const xs = [...spreadAxis(0.3 * detail, 11, 120, 1.09).filter((x) => Math.abs(x) > 3.6), ...near].sort((p, q) => p - q);
  /* The cliff below the edge, to either side of the climbed wall. */
  const cliff = (x: number, h: number): Vec3 => {
    const down = CLIFF.depth * (1 - h);
    const clear = smoothstep(2.6, 3.6, Math.abs(x));
    const ribs = 1 - ridged(n1, x * 0.16, down * 0.02 + 4, 2);
    const ledge = 0.5 * n2(Math.round(x * 0.8 + down * 0.1) * 1.3, Math.round(down * 0.7) * 2.1);
    const out = clear * (0.2 * down + (ledge - 2.6 * ribs) * smoothstep(0, 3, down)) - (1 - clear) * 0.7 * smoothstep(0, 0.6, down);
    return [x, heightAt(x, edgeAt(x)) - down, -edgeAt(x) + out];
  };
  /* Then the ground: over the edge, the ledge, the bank of snow, the ice. */
  const over = [0, 0.05, 0.16, 0.35, 0.62, 1];
  const ledge = [0.35, 0.5, 0.65, 0.8, 0.95, 1.1, 1.25, 1.45, 1.7, 2];
  const start = over.length + ledge.length;
  const rows = Math.round(SCRAMBLE.to / (0.4 * detail));
  const ground = CLIFF.rows + start;
  /** How far on row `k` of the ground is at x, and back. */
  const rowAt = (x: number, k: number): number => {
    const edge = edgeAt(x);
    if (k < over.length) return edge + over[k] * roundsOver(x);
    const back = (q: number) => edge + Math.max(roundsOver(x) + 0.06 * (q + 1), ledge[q] * rockyFor(x));
    if (k < start) return back(k - over.length);
    const from = back(ledge.length - 1);
    return lerp(from, SCRAMBLE.to + 1.6 + recede(x), ((k - start + 1) / rows) ** 1.1);
  };
  const rowsOf = new Map<number, number[]>();
  const column = (i: number) => {
    const c = Math.round(i);
    if (!rowsOf.has(c)) rowsOf.set(c, Array.from({ length: start + rows }, (_, k) => rowAt(xs[c], k)));
    return rowsOf.get(c)!;
  };
  const sheet = addSheet(
    xs.length,
    ground + rows,
    (i, j) => {
      const x = xs[i];
      if (j < CLIFF.rows) {
        const h = j / CLIFF.rows;
        return { p: cliff(x, h), cover: [-0.55 + 0.75 * n1(x * 0.3, h * 6) * h, 0, 0] };
      }
      const d = rowAt(x, j - CLIFF.rows);
      return { p: [x, heightAt(x, d), -d], cover: coverAt(x, d) };
    },
    mesh,
  );
  function coverAt(x: number, d: number): Vec3 {
    const snow = Math.min(snowOver(x, d), 0.62 - 1.35 * rockAt(x, -d));
    return [snow, 0.25 * smoothstep(-0.1, 0.5, n1(x * 0.05, -d * 0.07)), 0];
  }

  const slope = (x: number, d: number): Vec3 => {
    const e = 0.3;
    return normalize3([-(heightAt(x + e, d) - heightAt(x - e, d)) / (2 * e), 1, (heightAt(x, d + e) - heightAt(x, d - e)) / (2 * e)]);
  };
  /** A point of the ground as it is shown. */
  const lay = (x: number, d: number, up = 0.02): Vec3 => {
    const i = indexIn(xs, x);
    const [a, c] = [Math.floor(i), Math.ceil(i)];
    const row = lerp(indexIn(column(a), d), indexIn(column(c), d), i - a);
    const [px, y, z] = sheet.at(i, CLIFF.rows + row);
    return [px, y + up, z];
  };

  /* The crevasses are cut through it. */
  const cut = new Set<number>();
  const cellAt = (x: number, d: number) => {
    const i = Math.min(xs.length - 2, Math.floor(indexIn(xs, x)));
    const row = lerp(indexIn(column(i), d), indexIn(column(i + 1), d), indexIn(xs, x) - i);
    return (CLIFF.rows + Math.floor(row)) * (xs.length - 1) + i;
  };
  const open = CREVASSES.map((c) => ({ c, size: 0.4 + 0.055 * Math.abs(c.x) }));
  const place = (c: Crevasse, t: number, o: number): [number, number] => {
    const [a, q] = [t * c.half, bendOf(c, t) + o];
    const [cs, sn] = [Math.cos(c.turn), Math.sin(c.turn)];
    return [c.x + a * cs - q * sn, -c.z + a * sn + q * cs];
  };
  for (const { c } of open) {
    const N = Math.ceil(c.half * 30);
    for (let k = 0; k <= N; k++) {
      const t = (2 * k) / N - 1;
      const w = openAt(c, t);
      const M = Math.max(1, Math.ceil((2 * w) / 0.07));
      for (let m = 0; m <= M; m++) cut.add(cellAt(...place(c, t, -w + (2 * w * m) / M)));
    }
  }
  mesh.index = mesh.index.filter((_, q) => !cut.has(Math.floor(q / 6)));
  const overHole = (x: number, d: number, margin = 0.05) => open.some(({ c }) => Math.abs(x - c.x) < c.half + 1 && Math.abs(d + c.z) < c.half && (() => {
    const at = acrossOf(c, x, d);
    return at.share < 1 && Math.abs(at.across) < openAt(c, at.along / c.half) + margin;
  })());

  /* Joints and shading on the rock of the edge, and of the cliff. */
  addBlockInk(b, {
    cell: 0.5, tall: 0.55, shear: 0.2, wide: 14, high: 3, width: 0.013, seed: SEED + 3,
    at: (x, q) => lay(x, edgeAt(x) + q, 0.012),
    normal: (x, q) => slope(x, edgeAt(x) + q),
    keep: (x, q) => snowOver(x, edgeAt(x) + q) < -0.05,
  });
  for (const [cell, width, wide, high] of [[2.6, 0.045, 46, CLIFF.depth - 0.3], [1.1, 0.018, 13, 9]]) {
    addBlockInk(b, {
      cell, tall: cell * 1.3, shear: 0.15, wide, high, width, seed: SEED + Math.round(cell * 10),
      at: (x, y) => {
        const [px, py, z] = sheet.at(indexIn(xs, x), ((CLIFF.depth - 0.3 - high + y) / CLIFF.depth) * CLIFF.rows);
        return [px, py, z + 0.04];
      },
      normal: () => [0, 0.1, 1],
      keep: (x) => Math.abs(x) > 3.4,
    });
  }

  /* Rubble in the corners where the snow meets the rock. */
  for (let i = 0; i < 46; i++) {
    const r = (k: number) => hash01(i, k + 70, SEED);
    const g = (k: number) => hash01(Math.floor(i / 6), k + 170, SEED);
    const x = (g(1) > 0.5 ? 1 : -1) * (1.6 + 5 * g(2)) + (r(1) - 0.5) * 1.5;
    if (Math.abs(x) < 1.1) continue;
    const w = 0.1 + 0.3 * r(3) ** 2;
    const d = edgeAt(x) + rockyFor(x) * (0.75 + 0.4 * r(4));
    const s = boulder([x, heightAt(x, d) - 0.45 * w, -d], [w, w * (0.7 + 0.4 * r(5)), w * (0.7 + 0.5 * r(6))], i);
    addSolid(s.rings, s.tip, mesh, r(7) > 0.5);
    inkSolid(b, s.rings, `rubble-${i}`);
  }

  /* The scramble: joints in the ribs, bolder along their edges. */
  addBlockInk(b, {
    cell: 0.95, tall: 0.85, shear: 0.15, wide: 24, high: SCRAMBLE.to - SCRAMBLE.from + 6, width: 0.024, seed: SEED + 5,
    at: (x, q) => lay(x, SCRAMBLE.from - 5 + q + recede(x), 0.025),
    normal: (x, q) => slope(x, SCRAMBLE.from - 5 + q + recede(x)),
    keep: (x, q) => Math.abs(x) > 2.4 && rockAt(x, -(SCRAMBLE.from - 5 + q + recede(x))) > 0.5,
  });
  // Up the middle it is broken into steps: blocks bedded in the slope, each
  // with a flat top to stand on and a face below it.
  const ROWS = 9;
  for (let j = 0; j < ROWS; j++) {
    const count = 9;
    for (let i = 0; i < count; i++) {
      const id = 700 + j * count + i;
      const r = (k: number) => hash01(id, k, SEED + 12);
      const x = ((i + 0.5 + 0.5 * (j & 1) + 0.8 * (r(1) - 0.5)) / count - 0.55) * 6.4;
      const d = lerp(SCRAMBLE.from + 0.3, SCRAMBLE.to + 0.1, (j + 0.8 * r(2)) / (ROWS - 1)) + recede(x);
      if (rockAt(x, -d) < 0.45) continue;
      const [wide, deep] = [0.48 + 0.95 * r(3) ** 1.6, 0.6 + 0.4 * r(4)];
      const top = heightAt(x, d) + 0.03 + 0.12 * r(5) * smoothstep(0.5, 1.3, Math.abs(x));
      const turn = 1.1 * (r(6) - 0.5);
      const [cs, sn] = [Math.cos(turn), Math.sin(turn)];
      const [tilt, lean] = [0.36 * (r(7) - 0.5), 0.3 * (r(8) - 0.3)];
      const corners = FOOTPRINTS[Math.floor(FOOTPRINTS.length * r(10))].map(([p, q], k) => {
        const jag = 0.8 + 0.4 * r(20 + k);
        return [p * wide * jag, q * deep * jag] as const;
      });
      const tall = 0.95;
      const rings = [0, 0.3, 0.6, 0.93, 1].map((t) =>
        // Anticlockwise from above, a little narrower at the top.
        corners.map(([p, q], k): Vec3 => {
          const girth = 1.1 - 0.14 * t - (t === 1 ? 0.05 * r(30 + k) : 0);
          const [a, c] = [p * girth, q * girth];
          return [x + a * cs - c * sn, top - tall * (1 - t) + (tilt * a - lean * c) * t - 0.03 * r(40 + k) * t, -d + a * sn + c * cs];
        }),
      );
      const crown = rings[4];
      const mid = [0, 1, 2].map((c) => crown.reduce((sum, p) => sum + p[c], 0) / crown.length) as Vec3;
      addSolid(rings, mid, mesh, r(9) > 0.86, true);
      inkSolid(b, rings, `step-${id}`);
    }
  }
  // Loose blocks to either side of the way up.
  for (let i = 0; i < 40; i++) {
    const r = (k: number) => hash01(i, k + 420, SEED);
    const x = (r(1) > 0.5 ? 1 : -1) * (1.1 + 3.4 * r(2) ** 1.3);
    const d = SCRAMBLE.from - 1.5 + (SCRAMBLE.to - SCRAMBLE.from + 1.2) * r(3) + recede(x);
    if (rockAt(x, -d) < 0.3) continue;
    const w = 0.16 + 0.42 * r(4) ** 1.8;
    const s = boulder([x, heightAt(x, d) - 0.4 * w, -d], [w, w * (0.8 + 0.6 * r(5)), w * (0.7 + 0.5 * r(6))], 300 + i);
    addSolid(s.rings, s.tip, mesh, r(7) > 0.62);
    inkSolid(b, s.rings, `loose-${i}`);
  }

  /* Crevasses: a lip of snow over blue ice that goes down into the dark. */
  for (const { c, size } of open) {
    const N = Math.max(12, Math.round(c.half * 5));
    const ts = Array.from({ length: N + 1 }, (_, k) => Math.sin(((k / N) * 2 - 1) * (Math.PI / 2)));
    // The snow round it, over the cells that were cut away.
    for (const side of [-1, 1] as const) {
      addGrid(N + 1, 3, (i, j) => {
        // Beyond the tips the two sides meet.
        const t = ts[i] * (1 + (0.9 * size * Math.abs(ts[i]) ** 8) / c.half * (j ? 1 : 0));
        const w = openAt(c, ts[i]) + (j * size) / 2 + (j ? 0.12 : 0);
        const [x, d] = place(c, t, side * (side > 0 ? w : (openAt(c, ts[i]) + ((2 - j) * size) / 2 + (j < 2 ? 0.12 : 0))));
        return { p: lay(x, d, 0.012), cover: coverAt(x, d) };
      }, mesh);
    }
    // Its two walls. The far one is the one seen on the way up.
    const wall = (side: 1 | -1, t: number, deep: number): Vec3 => {
      const w = openAt(c, t);
      const under = 0.05 * smoothstep(0, 0.1, deep) + 0.05 * n2(t * c.half * 1.3, deep * 1.7 + side);
      const [x, d] = place(c, t, side * (w * (1 - 0.72 * deep) + under * Math.min(1, w * 4)));
      const [, y] = lay(...place(c, t, side * w), 0.012);
      return [x, y - deep * DEEP * Math.min(1, 0.25 + w * 2.2), -d];
    };
    const deeps = [0, 0.03, 0.12, 0.28, 0.5, 0.75, 1];
    for (const side of [1, -1] as const) {
      addGrid(N + 1, deeps.length, (i, j) => {
        const deep = deeps[side > 0 ? deeps.length - 1 - j : j];
        return { p: wall(side, ts[i], deep), cover: [deep < 0.05 ? 0.4 : -1, smoothstep(0.02, 0.1, deep), smoothstep(0.3, 0.95, deep)] };
      }, mesh);
      const rim = ts.map((t) => wall(side, t, 0).map((v, q) => (q === 1 ? v + 0.012 : v)) as Vec3);
      b.add(rim, [0, 1, 0], { width: rim.map((_, k) => (0.028 + 0.004 * Math.abs(c.x)) * (0.3 + 0.7 * Math.sin((Math.PI * k) / N))), alpha: 0.95 });
    }
    // Layers in the ice, and where it has cracked.
    for (let i = 0; Math.abs(c.x) < 9 && i < c.half * 9; i++) {
      const r = (k: number) => hash01(i, k + 300, SEED + Math.round(c.x * 10));
      const t = 1.7 * (r(1) - 0.5);
      const flat = r(2) < 0.4;
      const deep = 0.06 + 0.45 * r(3);
      const pts = [0, 1, 2, 3].map((k) => {
        const p = flat ? wall(1, t + (0.12 * k) / c.half, deep + 0.012 * k) : wall(1, t + (0.02 * k * (r(4) - 0.5)) / c.half, deep + 0.05 * k);
        return [p[0], p[1], p[2] + 0.012] as Vec3;
      });
      b.add(pts, [0, 0.2, 1], { width: 0.012 + 0.012 * r(5), alpha: 0.75 });
    }
  }

  /* Sastrugi: the wind cuts the snow in short curved lips, in patches. */
  const isSnow = ([x, , z]: Vec3) => snowOver(x, -z) > 0.1 && rockAt(x, z) < 0.3 && !overHole(x, -z);
  for (let i = 0; i < 1100 / detail; i++) {
    const z = -3 - (SCRAMBLE.from + 6) * hash01(i, 11, SEED);
    const x = (hash01(i, 12, SEED) - 0.5) * (14 + 1.5 * -z);
    if (n2(x * 0.16, z * 0.13) < 0.05) continue;
    const len = 0.25 + 1.5 * hash01(i, 13, SEED) ** 2;
    const bow = 0.3 * len * (hash01(i, 17, SEED) - 0.2);
    const pts = [0, 1, 2, 3, 4, 5].map((k): Vec3 => {
      const t = k / 5 - 0.5;
      return lay(x + len * t, -(z + bow * (1 - 4 * t * t) + 0.35 * len * t + 0.05 * n1(k * 0.8, i)));
    });
    if (!pts.every(isSnow)) continue;
    const w = 0.012 + 0.014 * hash01(i, 14, SEED);
    b.add(pts, [0, 1, 0], { width: pts.map((_, k) => w * (0.3 + 0.7 * Math.sin((Math.PI * (k + 0.6)) / 6.2))), alpha: 0.6 });
  }
  /* Where snow has sunk over a crevasse: its two soft edges. */
  for (const c of SAGGING) {
    for (const side of [-1, 1]) {
      const pts = Array.from({ length: 13 }, (_, k) => lay(...place(c, k / 6 - 1, side * c.gape * 1.1 * (1 - (k / 6 - 1) ** 2))));
      b.add(pts, [0, 1, 0], { width: pts.map((_, k) => (side > 0 ? 0.026 : 0.017) * smoothstep(-0.3, 0.2, n1(k * 0.6, c.x + side))), alpha: 0.7 });
    }
  }
  /* Long swells, broken contour lines that wander with the snow. */
  for (let i = 0; i < 20; i++) {
    const z = -6 - i * 2.4 - 1.5 * hash01(i, 15, SEED);
    const x0 = (hash01(i, 16, SEED) - 0.5) * 60;
    const pts: Vec3[] = [];
    for (let k = 0; k <= 24; k++) {
      const x = x0 + (k - 12) * (0.6 + 0.035 * -z);
      pts.push(lay(x, -(z + 2.6 * n2(x * 0.11, i * 1.7) + 0.5 * n1(x * 0.5, i))));
    }
    b.add(pts, [0, 1, 0], { width: pts.map((p, k) => (isSnow(p) ? 0.026 : 0) * smoothstep(-0.25, 0.35, n1(p[0] * 0.3, i * 3.1)) * Math.sin((Math.PI * (k + 0.2)) / 24.4)), alpha: 0.45 });
  }
  /* The banks to either side: long strokes down them. */
  for (let i = 0; i < 700 / detail; i++) {
    const side = hash01(i, 21, SEED) > 0.4 ? 1 : -1;
    const [x, d] = [side * (24 + 80 * hash01(i, 22, SEED)), 4 + 76 * hash01(i, 23, SEED)];
    if (d < edgeAt(x) + rockyFor(x) * 1.9 || overHole(x, d, 1)) continue;
    const n = slope(x, d);
    const steep = Math.hypot(n[0], n[2]);
    if (steep < 0.2) continue;
    const len = 1 + 4 * hash01(i, 24, SEED);
    b.add([0, 1, 2, 3].map((k) => lay(x + (n[0] / steep) * len * (k / 3), Math.max(edgeAt(x) + 1, d - (n[2] / steep) * len * (k / 3)), 0.05)), n, { width: 0.05 + 0.05 * hash01(i, 25, SEED), rank: 1.1 * hash01(i, 26, SEED) - 0.15, alpha: 0.7 });
  }
  return { surface: toSurface(mesh), strokes: b.build() };
}

/** Outlines of the blocks of the scramble, +y towards the climber. */
const FOOTPRINTS: readonly (readonly (readonly [number, number])[])[] = [
  [[0.5, 0.5], [0.46, -0.5], [-0.5, -0.5], [-0.46, 0.42]],
  [[0.52, 0.1], [0.4, -0.5], [-0.46, -0.5], [-0.5, 0.45], [0.26, 0.56]],
  [[0.5, 0.4], [0.42, -0.5], [-0.5, -0.4], [-0.52, 0.05], [-0.3, 0.55]],
  [[0.5, 0.2], [0.3, -0.5], [-0.4, -0.5], [-0.54, 0.1], [-0.2, 0.5], [0.3, 0.54]],
];

/* ---------- the walk ---------- */

/** The climber's eye over the snow, metres. */
export const EYE_HEIGHT = 1.62;
/** Distance to a card while it is being read. */
export const READING_DISTANCE = 3;
const FIRST_CARD = 12;
const CARD_SPACING = 6.6;

/** Where card `i` of `n` stands: how far on it is and its side of the way. It
 *  is at the bend before each crevasse, on the side the way turns from. */
export function cardStand(i: number, n: number): { d: number; side: 1 | -1 } {
  const spacing = Math.min(CARD_SPACING, (SCRAMBLE.from - 1 - FIRST_CARD) / Math.max(1, n - 1));
  return { d: FIRST_CARD + spacing * i, side: i % 2 ? 1 : -1 };
}
