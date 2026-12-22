// Fixed inputs for the Anchor Lab. The good presets are ordinary generator
// runs on hand-made faces; the bad rigs start from a sound two-bolt stance and
// make exactly one mistake each, so the analysis has one thing to teach.

import { analyseAnchor } from "./analysis";
import type { Face } from "./face";
import { generateAnchor, type GeneratedAnchor, type Strategy } from "./generator";
import { makeBolt } from "./pieces";
import { tieRig, type RigRequest } from "./rigging";
import { buildSteps } from "./steps";
import { vec } from "./vec";

export const DISCLAIMER = "Illustrative, not instruction. Learn anchors from a qualified instructor.";

export type PresetId = "trad-3" | "bolts-quad" | "ice-thread-screw" | "horn-bolt" | "bad-wide-angle" | "bad-no-limiters" | "bad-non-locker";

export interface Preset {
  id: PresetId;
  title: string;
  /** Bad rigs are shown to be criticised, and always fail. */
  intent: "good" | "bad";
  /** The mistake a bad rig makes. */
  mistake?: string;
  face: Face;
  build: () => GeneratedAnchor;
}

const NO_FEATURES: Face = { cracks: [], horns: [], bolts: [], ice: [], ledgeY: 0 };

const TRAD_FACE: Face = {
  ...NO_FEATURES,
  cracks: [
    { id: "hand-crack", start: vec(-0.22, 0.5, 0), lengthM: 1.6, widthMm: 45, orientation: "vertical", depthMm: 150, quality: "good", constriction: "none" },
    { id: "finger-crack", start: vec(0.12, 0.4, 0), lengthM: 1.7, widthMm: 13, orientation: "vertical", depthMm: 60, quality: "good", constriction: "both" },
  ],
};
const BOLT_FACE: Face = {
  ...NO_FEATURES,
  bolts: [
    { id: "bolt-left", position: vec(-0.15, 1.8, 0), boltKind: "expansion", condition: "good" },
    { id: "bolt-right", position: vec(0.15, 1.84, 0), boltKind: "expansion", condition: "good" },
  ],
};
const ICE_FACE: Face = { ...NO_FEATURES, ice: [{ id: "ice", center: vec(0, 1.7, 0), widthM: 1.4, heightM: 1.2, thicknessCm: 35, quality: "good" }] };
const HORN_FACE: Face = {
  ...NO_FEATURES,
  horns: [{ id: "horn", position: vec(-0.18, 1.85, 0), quality: "good" }],
  bolts: [{ id: "bolt", position: vec(0.18, 1.75, 0), boltKind: "expansion", condition: "good" }],
};
const WIDE_BOLT_FACE: Face = {
  ...NO_FEATURES,
  bolts: [
    { id: "bolt-left", position: vec(-0.45, 1.8, 0), boltKind: "expansion", condition: "good" },
    { id: "bolt-right", position: vec(0.45, 1.8, 0), boltKind: "expansion", condition: "good" },
  ],
};

function good(id: PresetId, title: string, face: Face, strategy: Strategy): Preset {
  return { id, title, intent: "good", face, build: () => generateAnchor({ face, strategy, seed: 1 }) };
}

function bad(id: PresetId, title: string, mistake: string, face: Face, rig: Partial<RigRequest>): Preset {
  return {
    id,
    title,
    intent: "bad",
    mistake,
    face,
    build: () => {
      const anchor = tieRig({
        pieces: face.bolts.map((b, i) => makeBolt({ ...b, id: `bolt-${i + 1}`, featureId: b.id })),
        kind: "quad",
        material: { kind: "sling", lengthM: 2.4 },
        masterPoint: { carabiners: [{ locking: true }], gatesOpposed: false },
        targetAngleDeg: 40,
        ...rig,
      });
      if (!anchor) throw new Error(`Preset ${id} cannot be tied`);
      const analysis = analyseAnchor(anchor, { ledgeY: face.ledgeY });
      return { verdict: analysis.verdict, strategy: "bolts", anchor, analysis, findings: analysis.findings, steps: buildSteps(anchor) };
    },
  };
}

export const PRESETS: readonly Preset[] = [
  good("trad-3", "Three-piece trad, cordelette", TRAD_FACE, "mixed"),
  good("bolts-quad", "Two bolts, quad", BOLT_FACE, "bolts"),
  good("ice-thread-screw", "V-thread and ice screw", ICE_FACE, "ice"),
  good("horn-bolt", "Slung horn and bolt", HORN_FACE, "horn-bolt"),
  bad("bad-wide-angle", "Too wide", "The arms meet at about 100°, so each piece takes far more than half the load.", WIDE_BOLT_FACE, {
    kind: "cordelette",
    material: { kind: "cordelette", lengthM: 7 },
    targetAngleDeg: 100,
  }),
  bad("bad-no-limiters", "Sliding-X without limiter knots", "If one bolt fails, the master point runs to the end of the sling and shock-loads the other.", BOLT_FACE, {
    kind: "sliding-x",
    material: { kind: "sling", lengthM: 1.2 },
    omitLimiters: true,
  }),
  bad("bad-non-locker", "Non-locking master point", "Everything hangs from one carabiner whose gate can open.", BOLT_FACE, {
    masterPoint: { carabiners: [{ locking: false }], gatesOpposed: false },
  }),
];

export function presetById(id: PresetId): Preset {
  return PRESETS.find((p) => p.id === id)!;
}
