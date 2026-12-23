// Data model for belay anchors (SPEC §6 "Anchors as data plus rules").
//
// Units: positions and lengths of rigging in metres; crack widths and cam/nut
// ranges in millimetres; ice thickness and screw lengths in centimetres.
//
// Face frame: the rock or ice surface is the z = 0 plane, x to the climber's
// right, y up, z out of the face toward the climber. Gravity is -y.
//
// Every piece has a placement rating (good / marginal / poor) AND a nominal
// strength in kN. The strength is what the gear is marked or certified to, with
// its source in strengths.ts; it only counts when the placement is good.

import type { FlakeShape, HornShape, StoneShape } from "./features";
import type { CordId, StrengthBasis } from "./strengths";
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
  /** Where the piece meets the face, and so where its arm starts (for a slung feature: the feature itself). */
  position: Vec3;
  /** The face feature it sits in (crack id, bolt id, horn id, ice patch id). */
  featureId: string;
  rating: Rating;
  /** Why the rating is what it is, for the Lab's explanations. */
  ratingReasons: string[];
  holds: Directionality;
  /** Marked or standard-minimum strength in a sound placement; see STRENGTH_SOURCES. */
  nominalKn: number;
  strengthBasis: StrengthBasis;
}

/** A feature with its own sling or cord round it. */
interface SlungPiece extends PieceBase {
  sling: SoftGood;
  /** From the feature to where its sling's strands meet (m). */
  slingReachM: number;
  strandAngleDeg: number;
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
export type HexPiece = PieceBase & {
  type: "hex";
  sizeLabel: string;
  /** Which pair of faces bears on the rock, and the width it seats at. */
  side: "narrow" | "wide";
  seatMm: number;
  widthMm: number;
};
export type TricamPiece = PieceBase & {
  type: "tricam";
  sizeLabel: string;
  widthMm: number;
  /** 0 = smallest crack it spans, 1 = largest. */
  used: number;
  crackOrientation: CrackOrientation;
};
export type HornSlingPiece = SlungPiece & { type: "horn-sling"; hornQuality: Rating; shape: HornShape };
export type ChockstonePiece = SlungPiece & {
  type: "chockstone";
  shape: StoneShape;
  /** How firmly it is wedged between the walls. */
  wedging: Rating;
  rockQuality: Rating;
};
export type VThreadPiece = PieceBase & { type: "v-thread"; iceThicknessCm: number; iceQuality: Rating };

export type FlakePiece = SlungPiece & {
  type: "flake";
  shape: FlakeShape;
  /** How solidly its foot is joined to the wall. */
  attachment: Rating;
  rockQuality: Rating;
};

export type Piece = NutPiece | CamPiece | HexPiece | TricamPiece | ChockstonePiece | FlakePiece | IceScrewPiece | BoltPiece | HornSlingPiece | VThreadPiece;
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
  /** Which cord a cordelette is made of; default 7 mm. */
  cord?: CordId;
}

/** Figure-eight on a bight is the default (SPEC 14 item 5). */
export type MasterKnot = "figure-eight" | "overhand";

export type Rigging =
  | {
      /** Pre-equalised cordelette (or long sling), knotted on a bight at the master point. */
      kind: "cordelette";
      arms: FixedArm[];
      material: SoftGood;
      masterPointKnot: MasterKnot;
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
      masterPointKnot: MasterKnot;
    }
  | {
      /** Slung horn plus a bolt, pre-equalised to a master-point knot. */
      kind: "horn-bolt";
      arms: FixedArm[];
      material: SoftGood;
      masterPointKnot: MasterKnot;
    }
  | {
      /** The cord round a chockstone or flake tied off as the master point: the one rig allowed on a single piece. */
      kind: "slung-feature";
      arms: FixedArm[];
      material: SoftGood;
      masterPointKnot: MasterKnot;
    };

export type RiggingKind = Rigging["kind"];

export interface Carabiner {
  locking: boolean;
  /** Pear-shaped HMS, needed for a Munter hitch. */
  hms?: boolean;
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
  /** How the second is belayed, when that is part of the rig. */
  belay?: "munter";
}

// ---- Findings -------------------------------------------------------------

export type SereneLetter = "Solid" | "Equalised" | "Redundant" | "Efficient" | "NoExtension";
export type ErnestLetter = "Equalised" | "Redundant" | "NoExtension" | "Strong" | "Timely";
/**
 * accepted = the principle is NOT met, and that is tolerated by a named
 * exception (a lone chockstone or flake is not redundant). Never show it as met.
 */
export type Severity = "pass" | "info" | "accepted" | "warn" | "fail";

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
  | "strength"
  | "belay"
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
 * pass = no warnings and no failures: the ONLY verdict to present as good
 * (with AnchorAnalysis.reliesOn beside it when that is set).
 * warn = usable in some settings but not something to copy. fail = do not use.
 */
export type Verdict = "pass" | "warn" | "fail";
