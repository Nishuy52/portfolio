// Tying a rig: from placed pieces and a sling or cord to arm lengths, limiter
// knots and a master point, plus the check that the material is long enough.

import { mechanismOf, solveLoaded, widestAngleAt } from "./mechanics";
import { DOWN } from "./pieces";
import { flatLengthM, masterKnotM } from "./features";
import { RIGGING_GEOMETRY } from "./rules";
import type { Anchor, ArmRole, FixedArm, MasterKnot, MasterPoint, Piece, Rigging, RiggingKind, SoftGood } from "./types";
import { add, centroid, distance, dot, normalize, scale, sub, type Vec3 } from "./vec";

const G = RIGGING_GEOMETRY;

/** Longest strand path piece -> master point -> piece this material allows (m). */
export function maxSpanM(kind: "quad" | "sliding-x", m: SoftGood, limiters: boolean): number {
  const flat = kind === "quad" ? flatLengthM(m) / 2 : flatLengthM(m);
  return flat - (limiters ? 2 * G.limiterKnotM : 0);
}

/** Reach of a slung feature's own sling, which makes up the first part of its arm. */
const ownReachM = (p: Piece) => ("slingReachM" in p ? p.slingReachM : 0);

/** Loop length (laid flat) a pre-equalised rig uses. Opposed arms have their own sling. */
function flatNeededM(arms: FixedArm[], pieces: Piece[], knotM: number): number {
  return arms
    .filter((a) => a.role !== "opposed")
    .reduce((s, a) => s + Math.max(0, a.lengthM - ownReachM(pieces.find((p) => p.id === a.pieceId)!)) + knotM, 0);
}

/** Why this rig cannot be tied from its sling or cord, or null if it can. */
export function materialProblem(anchor: Anchor): string | null {
  const r = anchor.rigging;
  const name = `${r.material.kind === "sling" ? `${Math.round(r.material.lengthM * 100)} cm sling` : `${r.material.lengthM} m of ${r.material.cord === "8mm" ? 8 : 7} mm cord`}`;
  if (r.kind === "slung-feature") {
    const feature = anchor.pieces.find((p) => p.id === r.arms[0]?.pieceId);
    if ((feature?.type !== "chockstone" && feature?.type !== "flake") || r.arms.length !== 1) return "This rig is only for a chockstone or flake on its own.";
    return r.arms[0].lengthM > feature.slingReachM + 1e-6 ? `The ${name} does not reach round the ${feature.type} to the master point.` : null;
  }
  if ("arms" in r) {
    for (const a of r.arms) {
      const p = anchor.pieces.find((q) => q.id === a.pieceId)!;
      if (ownReachM(p) > a.lengthM + 1e-6) return `The sling on ${p.id} already hangs below the master point: use a shorter one.`;
    }
    if (flatNeededM(r.arms, anchor.pieces, masterKnotM(r.material, r.masterPointKnot)) > flatLengthM(r.material) + 1e-6) return `The ${name} is too short for these arms and the master-point knot.`;
    return null;
  }
  return r.spanM > maxSpanM(r.kind, r.material, r.limitersM !== null) + 1e-6 ? `The ${name} is too short for this ${r.kind === "quad" ? "quad" : "sliding-X"}.` : null;
}

/**
 * Point below the pieces (along the load direction from their centroid) where
 * the widest arm angle is `angle` degrees and every arm has room for its knots
 * (and is at least as long as a slung feature's own sling).
 */
export function aimMasterPoint(pieces: Piece[], loadDirection: Vec3, angle: number): Vec3 {
  const points = pieces.map((p) => p.position);
  const d = normalize(loadDirection);
  const c = centroid(points);
  // Start clear of the lowest piece: below there the angle only narrows.
  let lo = Math.max(...points.map((p) => dot(sub(p, c), d))) + 1e-3;
  const at = (h: number) => add(c, scale(d, h));
  const ok = (h: number) => widestAngleAt(points, at(h)) <= angle && pieces.every((p) => distance(p.position, at(h)) >= Math.max(G.minArmM, ownReachM(p)));
  if (ok(lo)) return at(lo);
  let hi = lo + 1;
  while (!ok(hi)) hi += hi - lo;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) hi = mid;
    else lo = mid;
  }
  return at(hi);
}

export interface RigRequest {
  pieces: Piece[];
  kind: RiggingKind;
  /** Not used for "slung-feature": the feature's own cord is the rig. */
  material: SoftGood;
  /** Default straight down. */
  loadDirection?: Vec3;
  masterPoint: MasterPoint;
  /** Widest arm angle to aim for (degrees); material may force a wider one. */
  targetAngleDeg: number;
  /** Pieces that are not simply loaded. */
  roles?: Record<string, ArmRole>;
  /** Sliding-X only: leave the limiter knots out (a mistake, for teaching). */
  omitLimiters?: boolean;
  strandsClipped?: 1 | 2 | 3;
  /** Default figure-eight. */
  masterPointKnot?: MasterKnot;
  belay?: Anchor["belay"];
}

/**
 * Tie the requested rig. Null if the pieces do not suit that rigging or the
 * material cannot join them at all. It does NOT judge the result: a rig from
 * here is only good if analyseAnchor says so.
 */
export function tieRig(req: RigRequest): Anchor | null {
  const { pieces, kind, material, masterPoint } = req;
  const load = normalize(req.loadDirection ?? DOWN);
  const roleOf = (p: Piece): ArmRole => req.roles?.[p.id] ?? "loaded";
  const main = pieces.filter((p) => roleOf(p) !== "opposed");
  if (!main.length) return null;
  const make = (rigging: Rigging): Anchor => ({ pieces, rigging, masterPoint, expectedLoadDirection: load, ...(req.belay ? { belay: req.belay } : {}) });

  if (kind === "quad" || kind === "sliding-x") {
    if (pieces.length !== 2 || main.length !== 2) return null;
    const [a, b] = pieces;
    const limited = kind === "quad" || !req.omitLimiters;
    const separation = distance(a.position, b.position);
    const wanted = Math.max(2 * G.minArmM, separation / Math.sin((req.targetAngleDeg * Math.PI) / 360));
    const spanM = Math.min(wanted, maxSpanM(kind, material, limited));
    if (spanM <= separation + 1e-6) return null;
    const pieceIds: [string, string] = [a.id, b.id];
    const free: Rigging = { kind: "sliding-x", pieceIds, material, spanM, limitersM: null };
    if (!limited) return make(free);
    // Tie each limiter knot just past where the carabiner sits when equalised.
    const settled = solveLoaded(mechanismOf(make(free)), load);
    if (!settled) return null;
    const limitersM = settled.arms.map((arm) => Math.min(spanM, arm.lengthM + G.limiterAllowanceM)) as [number, number];
    return make(
      kind === "quad"
        ? { kind, pieceIds, material, spanM, limitersM, strandsClipped: req.strandsClipped ?? 2 }
        : { kind, pieceIds, material, spanM, limitersM },
    );
  }

  const masterPointKnot = req.masterPointKnot ?? "figure-eight";
  if (kind === "slung-feature") {
    const [feature] = pieces;
    if (pieces.length !== 1 || (feature.type !== "chockstone" && feature.type !== "flake")) return null;
    return make({ kind, arms: [{ pieceId: feature.id, role: "loaded", lengthM: feature.slingReachM }], material: feature.sling, masterPointKnot });
  }

  const is = (type: Piece["type"]) => main.some((p) => p.type === type);
  if (kind === "v-thread-screw" && !(main.length === 2 && is("v-thread") && is("ice-screw"))) return null;
  if (kind === "horn-bolt" && !(main.length === 2 && is("horn-sling") && is("bolt"))) return null;
  // Backups are measured from where the loaded pieces alone put the master point.
  const loadedPieces = main.filter((p) => roleOf(p) === "loaded");
  if (!loadedPieces.length) return null;
  const mp = aimMasterPoint(loadedPieces, load, req.targetAngleDeg);
  const arms: FixedArm[] = pieces.map((p) => {
    const role = roleOf(p);
    return { pieceId: p.id, role, lengthM: distance(p.position, mp) + (role === "backup" ? G.backupSlackM : 0) };
  });
  return make({ kind, arms, material, masterPointKnot });
}
