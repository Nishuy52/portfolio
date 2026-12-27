/** One piece on a pitch: placed, tested, a draw on it, and the rope clipped. */

import { DEG, smoothstep, vAdd } from "@/lib/gear/math";
import { NUT_SIZES } from "@/lib/gear/nut";
import type { Vec3 } from "@/lib/gear/types";
import { BELAY } from "@/lib/scene/belayer";
import type { CrackFeature } from "@/lib/scene/face";
import { getFace } from "@/lib/scene/climbView";
import { WALL_SITES, wallFeatures, type WallSiteId } from "@/lib/scene/placements";
import type { Moment, Stop } from "../model";
import { bring, finished, hipOf, moved, movedGrips, phasesOf } from "./common";
import { eyeAt } from "./eyes";
import { MAIN, clipGate, drapedDraw, clipLoad, clipRope, hangDraw, iceNear, placeCam, placeHex, placeNut, placeScrew, placeTricam, rockUnder, type DrawKind, type Placed } from "./wall";

const width = (v: number) => getFace().crackAt(MAIN, v).width;
/** The height near `v` at which the main crack is `wide`, going up from its pinch. */
function seatAt(v: number, wide: number, reach: number): number {
  let best = v, off = Infinity;
  for (let y = v - reach; y <= v + reach; y += 0.002) {
    const d = Math.abs(width(y) - wide) + (width(y + 0.02) < width(y) ? 1 : 0);
    if (d < off) [best, off] = [y, d];
  }
  return best;
}

/** The biggest nut, on the narrowest part of the crack within reach that it cannot pull down through. */
function bestNut(v: number): { size: string; v: number } {
  const big = NUT_SIZES[NUT_SIZES.length - 1];
  const at = seatAt(v, big.maxWidth - 0.0008, 0.35);
  return { size: big.id, v: at };
}

/** The page is short there for a long screw: it is in by this many turns when the view comes to it. */
const BITTEN = 10;

function tricamAt(id: WallSiteId, size: string): Placed {
  const f = wallFeatures(getFace(), id)[0] as CrackFeature;
  const p = f.pocket?.position ?? f.position;
  return placeTricam("tricam", size, p[1], f.position[2] - p[2]);
}
function screwAt(id: WallSiteId, quiet?: number): Placed {
  const { u, v } = WALL_SITES[id];
  return placeScrew("screw", iceNear(u + 0.08, v, 0.2, [], quiet)!, BITTEN);
}

export const PIECES: Partial<Record<WallSiteId, { piece: () => Placed; draw: DrawKind }>> = {
  "p1-protection": {
    piece: () => {
      const { size, v } = bestNut(WALL_SITES["p1-protection"].v);
      return placeNut("nut", size, v, 0.085, 0.36);
    },
    draw: "sport",
  },
  "p1-protection-2": {
    // Over a ledge: a whole sling, so that its carabiner hangs below the edge. The stem stands out as the pull comes.
    piece: () => placeCam("cam", "cam-24", WALL_SITES["p1-protection-2"].v, 60 * DEG),
    draw: "draped",
  },
  "p2-protection": { piece: () => placeCam("cam", "cam-67", WALL_SITES["p2-protection"].v), draw: "alpine" },
  "p3-protection": { piece: () => tricamAt("p3-protection", "tricam-2"), draw: "alpine" },
  "p3-protection-2": {
    piece: () => {
      const f = wallFeatures(getFace(), "p3-protection-2")[0] as CrackFeature;
      const v = f.constriction ? f.constriction.position[1] : f.position[1];
      return placeHex("hex", "hex-7", seatAt(v + 0.03, 0.0543, 0.05));
    },
    draw: "sport",
  },
  "p4-protection": { piece: () => tricamAt("p4-protection", "tricam-1.5"), draw: "alpine" },
  // In the thin smear a short one has to do.
  "p4-protection-2": { piece: () => screwAt("p4-protection-2", 0), draw: "twisted" },
  "p5-protection": { piece: () => screwAt("p5-protection"), draw: "twisted" },
  "p5-protection-2": { piece: () => screwAt("p5-protection-2"), draw: "twisted" },
  "p5-protection-3": { piece: () => screwAt("p5-protection-3"), draw: "twisted" },
};

const timed = (place: number) => phasesOf([["bring", 2.5], ["place", place], ["fetch", 2.3], ["hook", 2.2], ["rope", 7.6]]).at;

/** Only the hand comes: the piece is there. */
const carried = (m: Moment, off: Vec3): Moment => ({ ...m, grips: movedGrips(m.grips, off) });

export function protection(id: WallSiteId): Stop {
  const { piece: make, draw } = PIECES[id]!;
  const piece = make();
  // A screw takes the longest to go in, and is in the ice before the hand comes to it.
  const screwed = WALL_SITES[id].suits[0] === "ice-screw";
  const phases = timed(screwed ? 16.8 : 7);
  const { eye } = eyeAt(id);
  const upper = eye[2] < -20;
  const room = (p: Vec3) => p[2] - rockUnder(p, upper);
  const hip = hipOf(eye, 0);
  const out: Vec3 = [0, 0, 1];
  // The way on is up and to the right of the crack, where the climber is: gates face left.
  const facing = eye[0] >= piece.clip[0] ? -1 : 1, runner = draw === "draped" ? drapedDraw("draw", piece, facing, room) : hangDraw("draw", draw, piece, facing, room);
  const seat = runner.seat, gate = eye[0] >= piece.clip[0] ? -1 : 1;
  /** Up from the harness, clear of what bulges between. */
  const carry = (t: number): Vec3 => vAdd(bring(hip, piece.clip, t), [0, 0, 0.12 * Math.sin(Math.PI * smoothstep(0, 1, t) ** 1.6)]);
  const hang = runner.hangs((p) => {
    const on = phases(p), { push, slack } = clipLoad(on("rope"));
    return { t: on("hook"), off: carry(on("fetch")), push: -gate * push, slack };
  });
  const at = (progress: number): Moment => {
    const on = phases(progress);
    const p = piece.at(on("place"), runner.pull?.(on("hook")));
    const m: Moment = { items: { ...p.items }, strands: { ...p.strands, rope: null }, grips: p.grips, ropeIn: null, ropeOut: null };
    for (const k in runner.items) m.items[k] = null;
    for (const k in runner.strands) m.strands[k] = null;
    if (on("bring") < 1) return (screwed ? carried : moved)(m, bring(hip, p.grips.right?.position ?? piece.fit.at, on("bring")));
    if (on("fetch") <= 0) return m;
    const d = runner.at(on("hook"), clipGate(on("rope")), carry(on("fetch")), hang(progress));
    const rope = on("rope") > 0 ? clipRope(on("rope"), d.low, hip, out, room, { second: id === "p1-protection" ? BELAY.device : undefined }) : null;
    Object.assign(m.items, d.items);
    Object.assign(m.strands, d.strands);
    m.grips = d.grips;
    if (rope) {
      m.strands.rope = { points: rope.points };
      m.grips = rope.grips;
      m.ropeIn = rope.ropeIn;
      m.ropeOut = rope.ropeOut;
    }
    return m;
  };
  return finished({ id, origin: seat, items: { ...piece.items, ...runner.items }, strands: { ...piece.strands, ...runner.strands, rope: { look: "rope" } }, ...(screwed && { already: Object.keys(piece.items) }), at });
}
