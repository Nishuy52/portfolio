/**
 * What the drawing worker can be asked for. Generating the mountain and the
 * wall takes seconds of pure computation, so none of it runs on the main
 * thread where workers exist (draftsman.ts has the fallback).
 */

import type { ClimberPose } from "./climberModel";
import { type Face, createFace } from "./face";
import { type FaceChunk, type FaceDetail, buildFaceChunk } from "./faceMesh";
import { drawFlanks } from "./flanks";
import { drawFoot } from "./foot";
import { drawGlacier } from "./glacier";
import { drawHeadlamp } from "./headlamp";
import { drawMassif } from "./massif";
import { type LandmarkId, drawLandmark } from "./landmarks";
import { type MountainDrawing, type Surface, drawMountain } from "./mountain";
import type { InkDetail } from "./mountainInk";
import { type Party, drawParty } from "./party";
import { createRidge, drawRidge } from "./ridge";
import { type Drawing, drawScenery } from "./scenery";
import { type SecondRig, drawSecond } from "./second";

export interface DrawJobs {
  mountain: { ask: { terrainStep: number; ink: InkDetail }; answer: MountainDrawing };
  chunk: { ask: { chunk: number; detail: FaceDetail }; answer: FaceChunk };
  /** First-person ground besides the wall. `coarse`: 1 = full detail. */
  scenery: { ask: { coarse: number }; answer: Drawing };
  foot: { ask: { coarse: number }; answer: Drawing };
  /** The cliff beside the first pitch, for the way in. */
  flanks: { ask: { coarse: number }; answer: Drawing };
  glacier: { ask: { coarse: number }; answer: Drawing };
  massif: { ask: { coarse: number }; answer: Drawing };
  ridge: { ask: { coarse: number }; answer: Drawing };
  climber: { ask: { pose: ClimberPose }; answer: Party };
  /** The second on the ridge, in pieces to be posed. */
  second: { ask: Record<string, never>; answer: SecondRig };
  /** The rock lit by the headlamps at the foot of the wall. */
  headlamp: { ask: Record<string, never>; answer: Surface };
  landmark: { ask: { id: LandmarkId; coarse: number }; answer: Drawing };
}
export type DrawKind = keyof DrawJobs;
export type DrawRequest = { [K in DrawKind]: { id: number; kind: K; ask: DrawJobs[K]["ask"]; /** Where it can be downloaded. */ file?: string } }[DrawKind];
export interface DrawReply {
  id: number;
  answer: DrawJobs[DrawKind]["answer"];
}

let face: Face | undefined;

export function draw(request: DrawRequest): DrawReply {
  const { id } = request;
  if (request.kind === "mountain") return { id, answer: drawMountain(request.ask.terrainStep, request.ask.ink) };
  if (request.kind === "scenery") return { id, answer: drawScenery(request.ask.coarse) };
  if (request.kind === "landmark") return { id, answer: drawLandmark(request.ask.id, request.ask.coarse) };
  if (request.kind === "climber") return { id, answer: drawParty(request.ask.pose) };
  if (request.kind === "second") return { id, answer: drawSecond() };
  if (request.kind === "flanks") return { id, answer: drawFlanks(request.ask.coarse) };
  if (request.kind === "massif") return { id, answer: drawMassif(request.ask.coarse) };
  if (request.kind === "ridge") return { id, answer: drawRidge(createRidge(), request.ask.coarse) };
  face ??= createFace();
  if (request.kind === "headlamp") return { id, answer: drawHeadlamp(face) };
  if (request.kind === "foot") return { id, answer: drawFoot(face, request.ask.coarse) };
  if (request.kind === "glacier") return { id, answer: drawGlacier(face, request.ask.coarse) };
  return { id, answer: buildFaceChunk(face, request.ask.chunk, request.ask.detail) };
}

/** Every typed-array buffer in a reply: moved to the page, not copied. */
export function buffersOf(value: unknown): ArrayBuffer[] {
  if (ArrayBuffer.isView(value)) return [value.buffer as ArrayBuffer];
  if (Array.isArray(value) || value === null || typeof value !== "object") return [];
  return Object.values(value).flatMap(buffersOf);
}
