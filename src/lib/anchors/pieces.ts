// Piece constructors, qualitative ratings and directional capability.

import { CAM_EXPANSION_BANDS, DIRECTIONAL_TOLERANCE, ICE_RULES, RIGGING_GEOMETRY } from "./rules";
import type {
  BoltKind,
  BoltPiece,
  CamPiece,
  CrackOrientation,
  Directionality,
  HornSlingPiece,
  IceScrewPiece,
  NutPiece,
  Piece,
  Rating,
  VThreadPiece,
} from "./types";
import { angleDeg, vec, type Vec3 } from "./vec";

const RANK: Record<Rating, number> = { good: 2, marginal: 1, poor: 0 };
export const ratingRank = (r: Rating) => RANK[r];
export function worstRating(...rs: Rating[]): Rating {
  return rs.reduce((w, r) => (RANK[r] < RANK[w] ? r : w), "good" as Rating);
}

export const DOWN = vec(0, -1, 0);
export const UP = vec(0, 1, 0);
const OUT = vec(0, 0, 1);

/** True if a piece holds a pull in direction `pull` (unit vector from piece toward the load). */
export function holdsDirection(holds: Directionality, pull: Vec3): boolean {
  switch (holds.kind) {
    case "omni":
      return true;
    case "cone":
      return angleDeg(holds.axis, pull) <= holds.halfAngleDeg + 1e-9;
    case "shear":
      return angleDeg(holds.outAxis, pull) >= holds.minAngleFromOutDeg - 1e-9;
  }
}

// ---- Cam sizing ------------------------------------------------------------

export interface CamSpec {
  id: string;
  label: string;
  /** Fully retracted width (mm). */
  minMm: number;
  /** Fully open width (mm). */
  maxMm: number;
}

export interface CamFit {
  fits: boolean;
  /** 0 = fully retracted, 1 = fully open; may fall outside [0, 1] when it does not fit. */
  expansion: number;
  rating: Rating | null;
}

/**
 * Whether a cam fits a crack of `widthMm`, and how well.
 * Assumptions (see CAM_EXPANSION_BANDS): parallel-sided crack of constant
 * width, expansion linear in width between the cam's retracted and open
 * widths, good in the lower-to-middle part of the range, refused when nearly
 * fully retracted or nearly tipped out.
 */
export function camFitsWidth(cam: CamSpec, widthMm: number): CamFit {
  const e = (widthMm - cam.minMm) / (cam.maxMm - cam.minMm);
  const b = CAM_EXPANSION_BANDS;
  if (e < b.min || e > b.max) return { fits: false, expansion: e, rating: null };
  const rating: Rating = e >= b.goodLow && e <= b.goodHigh ? "good" : "marginal";
  return { fits: true, expansion: e, rating };
}

// ---- Constructors -----------------------------------------------------------

interface Common {
  id: string;
  position: Vec3;
  featureId: string;
}

export function makeCam(
  o: Common & { cam: CamSpec; widthMm: number; crackOrientation: CrackOrientation; crackQuality: Rating; crackDepthMm: number },
): CamPiece | null {
  const fit = camFitsWidth(o.cam, o.widthMm);
  if (!fit.fits || !fit.rating) return null;
  const reasons: string[] = [`cam ${fit.rating === "good" ? "well within" : "near the edge of"} its range (${Math.round(fit.expansion * 100)}% open)`];
  let rating = worstRating(fit.rating, o.crackQuality);
  if (o.crackQuality !== "good") reasons.push(`${o.crackQuality} rock in the crack`);
  // Assumption: the lobes need at least the cam's open width of crack depth to sit fully inside.
  if (o.crackDepthMm < o.cam.maxMm) {
    rating = "poor";
    reasons.push("crack too shallow for the lobes to sit fully inside");
  }
  const horizontal = o.crackOrientation === "horizontal";
  const holds: Directionality = horizontal
    ? { kind: "cone", axis: OUT, halfAngleDeg: DIRECTIONAL_TOLERANCE.camHorizontalHalfAngleDeg }
    : { kind: "cone", axis: DOWN, halfAngleDeg: DIRECTIONAL_TOLERANCE.camVerticalHalfAngleDeg };
  return {
    type: "cam",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    sizeLabel: o.cam.label,
    widthMm: o.widthMm,
    expansion: fit.expansion,
    crackOrientation: o.crackOrientation,
    rating,
    ratingReasons: reasons,
    holds,
  };
}

export interface NutSpec {
  id: string;
  label: string;
  minMm: number;
  maxMm: number;
}

export function makeNut(
  o: Common & { nut: NutSpec; widthMm: number; setDirection: "down" | "up"; crackQuality: Rating; crackDepthMm: number },
): NutPiece | null {
  if (o.widthMm < o.nut.minMm || o.widthMm > o.nut.maxMm) return null;
  // Assumption: a nut needs at least its own width of depth to seat fully.
  const shallow = o.crackDepthMm < o.widthMm;
  return {
    type: "nut",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    sizeLabel: o.nut.label,
    widthMm: o.widthMm,
    setDirection: o.setDirection,
    rating: shallow ? "poor" : o.crackQuality,
    ratingReasons: [`set ${o.setDirection === "down" ? "for a downward pull" : "for an upward pull (opposed)"} in a constriction`, shallow ? "crack too shallow for the nut to seat fully" : `${o.crackQuality} rock`],
    holds: { kind: "cone", axis: o.setDirection === "down" ? DOWN : UP, halfAngleDeg: DIRECTIONAL_TOLERANCE.nutHalfAngleDeg },
  };
}

export function makeIceScrew(o: Common & { lengthCm: number; iceThicknessCm: number; iceQuality: Rating }): IceScrewPiece {
  const reasons: string[] = [];
  let rating: Rating = o.iceQuality;
  if (o.iceQuality !== "good") reasons.push(`${o.iceQuality} ice`);
  if (o.iceThicknessCm < o.lengthCm + ICE_RULES.screwThicknessMarginCm) {
    rating = "poor";
    reasons.push("ice thinner than the screw");
  } else if (o.lengthCm < ICE_RULES.minGoodScrewCm) {
    rating = worstRating(rating, "marginal");
    reasons.push("short screw");
  }
  if (rating === "good") reasons.push(`${o.lengthCm} cm screw in good, thick ice`);
  return {
    type: "ice-screw",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    lengthCm: o.lengthCm,
    iceThicknessCm: o.iceThicknessCm,
    iceQuality: o.iceQuality,
    rating,
    ratingReasons: reasons,
    holds: { kind: "shear", outAxis: OUT, minAngleFromOutDeg: DIRECTIONAL_TOLERANCE.screwMinAngleFromOutDeg },
  };
}

export function makeVThread(o: Common & { iceThicknessCm: number; iceQuality: Rating }): VThreadPiece {
  const t = o.iceThicknessCm;
  const thick: Rating = t >= ICE_RULES.vThreadGoodThicknessCm ? "good" : t >= ICE_RULES.vThreadMarginalThicknessCm ? "marginal" : "poor";
  const rating = worstRating(thick, o.iceQuality);
  const reasons = [`${o.iceQuality} ice, ${t} cm thick`];
  return {
    type: "v-thread",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    iceThicknessCm: t,
    iceQuality: o.iceQuality,
    rating,
    ratingReasons: reasons,
    holds: { kind: "cone", axis: DOWN, halfAngleDeg: DIRECTIONAL_TOLERANCE.vThreadHalfAngleDeg },
  };
}

export function makeBolt(o: Common & { boltKind: BoltKind; condition: Rating }): BoltPiece {
  return {
    type: "bolt",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    boltKind: o.boltKind,
    condition: o.condition,
    rating: o.condition,
    ratingReasons: [`${o.boltKind} bolt in ${o.condition} condition`],
    holds: { kind: "omni" },
  };
}

export function makeHornSling(o: Common & { hornQuality: Rating; slingM: number }): HornSlingPiece {
  return {
    type: "horn-sling",
    id: o.id,
    position: o.position,
    featureId: o.featureId,
    hornQuality: o.hornQuality,
    slingM: o.slingM,
    slingReachM: o.slingM - RIGGING_GEOMETRY.hornWrapM,
    rating: o.hornQuality,
    ratingReasons: [`${o.hornQuality} horn, slung with a ${Math.round(o.slingM * 100)} cm sling`],
    holds: { kind: "cone", axis: DOWN, halfAngleDeg: DIRECTIONAL_TOLERANCE.hornHalfAngleDeg },
  };
}

export const isIce = (p: Piece) => p.type === "ice-screw" || p.type === "v-thread";
