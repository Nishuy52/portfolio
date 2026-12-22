// Public surface of the anchor model (SPEC §6). Pure data and geometry: no
// React, no three.js. Show DISCLAIMER wherever a rig is shown.

export * from "./types";
export type { Vec3 } from "./vec";
export { DEFAULT_RULES, type AnchorRules } from "./rules";
export { camFitsWidth, type CamFit, type CamSpec, type NutSpec } from "./pieces";
export { analyseAnchor, breakPiece, LOAD_MODEL_NOTE, type AnalysisOptions, type AnchorAnalysis, type BreakResult } from "./analysis";
export type { ArmState, LoadedState } from "./mechanics";
export { tieRig, type RigRequest } from "./rigging";
export { crackDirection, pointOnCrack, randomFace, DEFAULT_RACK, type Crack, type Face, type FaceBolt, type Horn, type IcePatch, type Rack, type Terrain } from "./face";
export { generateAnchor, type GeneratedAnchor, type GenerateOptions, type Strategy } from "./generator";
export { buildSteps, type BuildStep, type BuildStepKind } from "./steps";
export { DISCLAIMER, PRESETS, presetById, type Preset, type PresetId } from "./presets";
