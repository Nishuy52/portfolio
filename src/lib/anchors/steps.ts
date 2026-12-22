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
  | "clip-belay";

export interface BuildStep {
  index: number;
  kind: BuildStepKind;
  /** Pieces this step acts on, in the order to animate them. */
  pieceIds: string[];
  text: string;
}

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
      return `Test the horn, then drop a ${Math.round(p.slingM * 100)} cm sling over it.`;
    case "v-thread":
      return "Drill two holes that meet in solid ice, thread the cord and tie it.";
  }
}

export function buildSteps(anchor: Anchor): BuildStep[] {
  const steps: BuildStep[] = [];
  const step = (kind: BuildStepKind, pieceIds: string[], text: string) => steps.push({ index: steps.length, kind, pieceIds, text });
  const r = anchor.rigging;
  const opposed = "arms" in r ? r.arms.filter((a) => a.role === "opposed").map((a) => a.pieceId) : [];
  const main = anchor.pieces.filter((p) => !opposed.includes(p.id));
  const ids = main.map((p) => p.id);

  for (const p of main) {
    step("place-piece", [p.id], placeText(p));
    step("clip-piece", [p.id], "Clip a carabiner to it.");
  }

  if ("arms" in r) {
    const soft = r.material.kind === "sling" ? "sling" : "cordelette";
    step("attach-rigging", ids, `Clip the ${soft} through every piece.`);
    const equalised = r.arms.filter((a) => a.role === "loaded").map((a) => a.pieceId);
    step("equalise", equalised, "Pull the strands down between the pieces, toward the expected load.");
    const knot = r.kind === "cordelette" ? r.masterPointKnot : "overhand";
    step("tie-master-point", ids, `Tie ${knot === "overhand" ? "an overhand" : "a figure-eight"} on a bight: this loop is the master point.`);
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
      ? "a locking carabiner"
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

  if (biners.length) step("clip-belay", [], "Clip in, check the whole anchor, then set up the belay.");
  return steps;
}
