// Public surface of the anchor model (SPEC §6). Pure data and geometry: no
// React, no three.js. Show DISCLAIMER wherever a rig is shown.

export * from "./types";
export type { Vec3 } from "./vec";
export { DEFAULT_RULES, LONE_FEATURE_MIN_KN, type AnchorRules } from "./rules";
export { camFitsWidth, hexFitsWidth, isBomberFlake, isBomberStone, tricamFitsWidth, type CamFit, type CamSpec, type HexSpec, type NutSpec, type TricamSpec } from "./pieces";
export { hornFromSize, hornSize, slingChockstone, slingFlake, slingHorn, type FlakeShape, type HornShape, type StoneShape, type Wrap } from "./features";
export { CORDS, NOMINAL_KN, STRENGTH_SOURCES, slungFeatureKn, type CordId, type StrengthBasis, type StrengthSource } from "./strengths";
export { analyseAnchor, breakPiece, LOAD_MODEL_NOTE, type AnalysisOptions, type AnchorAnalysis, type BreakResult, type PieceStrength, type StrengthSummary } from "./analysis";
export type { ArmState, LoadedState } from "./mechanics";
export { tieRig, type RigRequest } from "./rigging";
export { crackDirection, pointOnCrack, randomFace, DEFAULT_RACK, type Crack, type Face, type FaceBolt, type FaceFlake, type FaceStone, type Horn, type IcePatch, type Rack, type Terrain } from "./face";
export { generateAnchor, type GeneratedAnchor, type GenerateOptions, type Strategy } from "./generator";
export { buildSteps, type BuildStep, type BuildStepKind } from "./steps";
export { DISCLAIMER, PRESETS, presetById, type Preset, type PresetId } from "./presets";
