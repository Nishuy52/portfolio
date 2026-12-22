// Data model for belay anchors (SPEC §6 "Anchors as data plus rules").
//
// Units: positions and lengths of rigging in metres; crack widths and cam/nut
// ranges in millimetres; ice thickness and screw lengths in centimetres.
//
// Face frame: the rock or ice surface is the z = 0 plane, x to the climber's
// right, y up, z out of the face toward the climber. Gravity is -y.
//
// Strength is QUALITATIVE (good / marginal / poor). No kN figures are encoded
// anywhere: we cannot source rated strengths for an illustrated placement, and
// a number would look more authoritative than the model is.

import type { Vec3 } from "./vec";

export type Rating = "good" | "marginal" | "poor";

/**
 * Which pull directions a placed piece holds. A pull direction is the unit
 * vector from the piece toward whatever is loading it (here, the master point).
 *  - omni: holds any direction (bolts).
 *  - cone: holds directions within halfAngleDeg of `axis` (nuts, cams, horns,
 *    V-threads).
 *  - shear: holds any direction at least minAngleFromOutDeg away from
 *    `outAxis`, i.e. anything except being pulled out along its own axis
 *    (ice screws loaded in shear).
 */
export type Directionality =
  | { kind: "omni" }
  | { kind: "cone"; axis: Vec3; halfAngleDeg: number }
  | { kind: "shear"; outAxis: Vec3; minAngleFromOutDeg: number };

export type CrackOrientation = "vertical" | "horizontal" | "diagonal";
export type BoltKind = "expansion" | "glue-in";

interface PieceBase {
  id: string;
  /** Where the piece meets the face, and so where its arm starts (for a horn sling: the horn itself). */
  position: Vec3;
  /** The face feature it sits in (crack id, bolt id, horn id, ice patch id). */
  featureId: string;
  rating: Rating;
  /** Why the rating is what it is, for the Lab's explanations. */
  ratingReasons: string[];
  holds: Directionality;
}

export type NutPiece = PieceBase & { type: "nut"; sizeLabel: string; widthMm: number; setDirection: "down" | "up" };
export type CamPiece = PieceBase & {
  type: "cam";
  sizeLabel: string;
  widthMm: number;
  /** 0 = fully retracted (narrowest), 1 = fully open (tipped out). */
  expansion: number;
  crackOrientation: CrackOrientation;
};
export type IceScrewPiece = PieceBase & { type: "ice-screw"; lengthCm: number; iceThicknessCm: number; iceQuality: Rating };
export type BoltPiece = PieceBase & { type: "bolt"; boltKind: BoltKind; condition: Rating };
export type HornSlingPiece = PieceBase & { type: "horn-sling"; hornQuality: Rating; slingM: number; slingReachM: number };
export type VThreadPiece = PieceBase & { type: "v-thread"; iceThicknessCm: number; iceQuality: Rating };

export type Piece = NutPiece | CamPiece | IceScrewPiece | BoltPiece | HornSlingPiece | VThreadPiece;
export type PieceType = Piece["type"];

/**
 * Role of a fixed arm:
 *  - loaded: tied to share the expected load.
 *  - backup: deliberately slack, comes tight only if a loaded piece fails.
 *  - opposed: a piece BELOW the master point, tied down to it with its own
 *    sling, that only comes tight on an upward pull.
 */
export type ArmRole = "loaded" | "backup" | "opposed";

export interface FixedArm {
  pieceId: string;
  /** Straight-line length from the piece to the master point (m). */
  lengthM: number;
  role: ArmRole;
}

/**
 * The sling or cord a rig is tied from.
 *  - sling: `lengthM` is the nominal size, i.e. the sewn loop laid flat
 *    (a "120 cm sling" is a 240 cm circumference loop).
 *  - cordelette: `lengthM` is the untied cord; the loop laid flat is about
 *    half of that, less the joining knot.
 */
export interface SoftGood {
  kind: "sling" | "cordelette";
  lengthM: number;
}

export type Rigging =
  | {
      /** Pre-equalised cordelette (or long sling), knotted on a bight at the master point. */
      kind: "cordelette";
      arms: FixedArm[];
      material: SoftGood;
      masterPointKnot: "overhand" | "figure-eight";
    }
  | {
      /** Quad on two pieces: four strands, a limiter knot each side, master point clipped into 2 or 3 strands. */
      kind: "quad";
      pieceIds: [string, string];
      material: SoftGood;
      /** Strand path piece -> master point -> piece when both arms are taut (m). */
      spanM: number;
      /**
       * Longest each arm can get before a limiter knot stops the carabiner (m).
       * (The knot that stops it is the one on the other, failed, side.)
       */
      limitersM: [number, number];
      strandsClipped: 1 | 2 | 3;
    }
  | {
      /** Self-equalising sliding-X on two pieces, with a limiter knot in each leg, or (badly) none. */
      kind: "sliding-x";
      pieceIds: [string, string];
      material: SoftGood;
      spanM: number;
      limitersM: [number, number] | null;
    }
  | {
      /** V-thread plus an ice screw. Both loaded for a belay; the screw may instead be a slack backup (rappel style). */
      kind: "v-thread-screw";
      arms: FixedArm[];
      material: SoftGood;
    }
  | {
      /** Slung horn plus a bolt, pre-equalised to a master-point knot. */
      kind: "horn-bolt";
      arms: FixedArm[];
      material: SoftGood;
    };

export type RiggingKind = Rigging["kind"];

export interface Carabiner {
  locking: boolean;
}

export interface MasterPoint {
  carabiners: Carabiner[];
  /** For two non-lockers: gates opposed and reversed. */
  gatesOpposed: boolean;
}

export interface Anchor {
  pieces: Piece[];
  rigging: Rigging;
  masterPoint: MasterPoint;
  /** Expected load on the master point (usually down the fall line). */
  expectedLoadDirection: Vec3;
}

// ---- Findings -------------------------------------------------------------

export type SereneLetter = "Solid" | "Equalised" | "Redundant" | "Efficient" | "NoExtension";
export type ErnestLetter = "Equalised" | "Redundant" | "NoExtension" | "Strong" | "Timely";
export type Severity = "pass" | "info" | "warn" | "fail";

export type CheckId =
  | "geometry"
  | "material"
  | "ledge"
  | "equilibrium"
  | "arm-angle"
  | "direction"
  | "piece-strength"
  | "upward-pull"
  | "load-share"
  | "redundancy"
  | "rigging-redundancy"
  | "master-point"
  | "spacing"
  | "single-feature"
  | "break"
  | "extension"
  | "efficiency";

export interface Finding {
  check: CheckId;
  severity: Severity;
  message: string;
  serene: SereneLetter[];
  ernest: ErnestLetter[];
  pieceIds?: string[];
}

/**
 * pass = no warnings and no failures: the ONLY verdict to present as good.
 * warn = usable in some settings but not something to copy. fail = do not use.
 */
export type Verdict = "pass" | "warn" | "fail";
