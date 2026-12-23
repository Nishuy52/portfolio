// The ordered steps that build a rig, for the placement animation. Each step
// names the pieces it touches; the text is a plain caption.

import type { Anchor, Piece } from "./types";

export type BuildStepKind =
  | "place-piece"
  | "clip-piece"
  | "tie-limiters"
  | "attach-rigging"
  | "add-twist"
  | "equalise"
  | "tie-master-point"
  | "clip-master-point"
  | "tension-opposed"
  | "clip-belay"
  | "thread-chockstone"
  | "sling-flake"
  | "tie-munter"
  | "lock-gate"
  | "flip-check"
  | "take-in-rope";

export interface BuildStep {
  index: number;
  kind: BuildStepKind;
  /** Pieces this step acts on, in the order to animate them. */
  pieceIds: string[];
  text: string;
  /**
   * The part of the gear library's timeline that shows this step, for rigs
   * that have one: phase names from CHOCKSTONE_PHASES, FLAKE_PHASES or
   * MUNTER_PHASES in src/lib/gear, in order.
   */
  motion?: { timeline: "chockstone" | "flake" | "munter"; phases: readonly string[] };
}

const SLING_FLAKE = "Thump the flake and check it is solid, then drop the doubled cord over it and seat it at the bottom of the notch behind.";
const THREAD_STONE = "Check the stone is wedged solid, then push a bight down behind it and bring both ends together in front.";

function placeText(p: Piece): string {
  switch (p.type) {
    case "nut":
      return p.setDirection === "down" ? `Seat a ${p.sizeLabel} above the constriction and set it with a downward tug.` : `Seat a ${p.sizeLabel} for an upward pull and set it with an upward tug.`;
    case "cam":
      return `Place a ${p.sizeLabel} with the lobes evenly retracted and the stem toward the load.`;
    case "ice-screw":
      return `Clear to solid ice and drive a ${p.lengthCm} cm screw.`;
    case "bolt":
      return `Check the ${p.boltKind} bolt and hanger.`;
    case "horn-sling":
      return `Test the horn, then drop a ${Math.round(p.sling.lengthM * 100)} cm sling over it.`;
    case "hex":
      return `Seat a ${p.sizeLabel} above the constriction on its ${p.side} faces and set it with a downward tug.`;
    case "tricam":
      return `Set a ${p.sizeLabel} with its point in a dimple or edge and tug the sling so it cams.`;
    case "chockstone":
      return THREAD_STONE;
    case "flake":
      return SLING_FLAKE;
    case "v-thread":
      return "Drill two holes that meet in solid ice, thread the cord and tie it.";
  }
}

export function buildSteps(anchor: Anchor): BuildStep[] {
  const steps: BuildStep[] = [];
  const step = (kind: BuildStepKind, pieceIds: string[], text: string, motion?: BuildStep["motion"]) => steps.push({ index: steps.length, kind, pieceIds, text, ...(motion ? { motion } : {}) });
  const r = anchor.rigging;
  const opposed = "arms" in r ? r.arms.filter((a) => a.role === "opposed").map((a) => a.pieceId) : [];
  const main = anchor.pieces.filter((p) => !opposed.includes(p.id));
  const ids = main.map((p) => p.id);

  const lone = r.kind === "slung-feature" ? main[0]?.type : null;
  if (lone === "flake") step("sling-flake", ids, SLING_FLAKE, { timeline: "flake", phases: ["raise", "drop", "settle"] });
  else if (lone === "chockstone") step("thread-chockstone", ids, THREAD_STONE, { timeline: "chockstone", phases: ["offer", "thread", "gather"] });
  else for (const p of main) {
    step("place-piece", [p.id], placeText(p));
    step("clip-piece", [p.id], "Clip a carabiner to it.");
  }

  if ("arms" in r) {
    if (!lone) {
      const soft = r.material.kind === "sling" ? "sling" : "cordelette";
      step("attach-rigging", ids, `Clip the ${soft} through every piece.`);
      const equalised = r.arms.filter((a) => a.role === "loaded").map((a) => a.pieceId);
      if (equalised.length > 1) step("equalise", equalised, "Pull the strands down between the pieces, toward the expected load.");
    }
    step("tie-master-point", ids, `Tie ${r.masterPointKnot === "overhand" ? "an overhand" : "a figure-eight"} on a bight${lone ? ", with both loops in it" : ""}: this ${lone ? "" : "loop "}is the master point.`, lone === "flake" || lone === "chockstone" ? { timeline: lone, phases: ["tie", "tension"] } : undefined);
  } else if (r.kind === "quad") {
    step("tie-limiters", ids, "Double the loop into four strands and tie an overhand near each end.");
    step("attach-rigging", ids, "Clip one end to each piece.");
  } else {
    if (r.limitersM) step("tie-limiters", ids, "Tie a limiter knot in each leg of the sling.");
    step("attach-rigging", ids, "Clip the sling to both pieces.");
    step("add-twist", ids, "Put a half twist in one strand to make the X.");
  }

  const biners = anchor.masterPoint.carabiners;
  if (biners.length) {
    const what = biners.some((c) => c.locking)
      ? biners.some((c) => c.locking && c.hms)
        ? "a locking HMS carabiner"
        : "a locking carabiner"
      : biners.length === 1
        ? "a non-locking carabiner"
        : anchor.masterPoint.gatesOpposed
          ? "two carabiners, gates opposed and reversed,"
          : `${biners.length} non-locking carabiners`;
    const where = r.kind === "quad" ? `${r.strandsClipped} of the four strands, between the knots` : r.kind === "sliding-x" ? "the X" : "the master point";
    step("clip-master-point", [], `Clip ${what} into ${where}.`);
  }

  for (const id of opposed) {
    step("place-piece", [id], placeText(anchor.pieces.find((p) => p.id === id)!));
    step("clip-piece", [id], "Clip a carabiner to it.");
    step("tension-opposed", [id], "Tie it snugly up to the master point so it holds an upward pull.");
  }

  if (anchor.belay === "munter" && biners.length) {
    step("tie-munter", [], "Tie a Munter hitch on it one-handed: clip the rope, flick a loop into the strand behind, turn it and clip it.", { timeline: "munter", phases: ["clip", "reach", "loop", "turn", "clipLoop", "dress"] });
    step("lock-gate", [], "Lock the gate, with the brake strand on the spine side.", { timeline: "munter", phases: ["lock"] });
    step("flip-check", [], "Pull each strand in turn: the hitch should roll through the carabiner and back.", { timeline: "munter", phases: ["flip", "flipBack"] });
    step("take-in-rope", [], "Take in the slack until the second is tight, never letting go of the brake strand.", { timeline: "munter", phases: ["ready", "takeIn"] });
  } else if (biners.length) step("clip-belay", [], "Clip in, check the whole anchor, then set up the belay.");
  return steps;
}
