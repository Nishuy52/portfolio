/**
 * What the drawing worker can be asked for. Generating the mountain and the
 * wall takes seconds of pure computation, so none of it runs on the main
 * thread where workers exist (draftsman.ts has the fallback).
 */

import { type Face, createFace } from "./face";
import { type FaceChunk, type FaceDetail, buildFaceChunk } from "./faceMesh";
import { type MountainDrawing, drawMountain } from "./mountain";
import type { InkDetail } from "./mountainInk";

export interface DrawJobs {
  mountain: { ask: { terrainStep: number; ink: InkDetail }; answer: MountainDrawing };
  chunk: { ask: { chunk: number; detail: FaceDetail }; answer: FaceChunk };
}
export type DrawKind = keyof DrawJobs;
export type DrawRequest = { [K in DrawKind]: { id: number; kind: K; ask: DrawJobs[K]["ask"] } }[DrawKind];
export interface DrawReply {
  id: number;
  answer: DrawJobs[DrawKind]["answer"];
}

let face: Face | undefined;

export function draw(request: DrawRequest): DrawReply {
  const { id } = request;
  if (request.kind === "mountain") return { id, answer: drawMountain(request.ask.terrainStep, request.ask.ink) };
  face ??= createFace();
  return { id, answer: buildFaceChunk(face, request.ask.chunk, request.ask.detail) };
}

/** Every typed-array buffer in a reply: moved to the page, not copied. */
export function buffersOf(value: unknown): ArrayBuffer[] {
  if (ArrayBuffer.isView(value)) return [value.buffer as ArrayBuffer];
  if (Array.isArray(value) || value === null || typeof value !== "object") return [];
  return Object.values(value).flatMap(buffersOf);
}
