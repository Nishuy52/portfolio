/**
 * What the home page asks the draftsman for. The opening of the climb, and
 * what takes longest to draw, are drawn when the site is built
 * (scripts/bake.mjs).
 */

import type { DrawJobs, DrawKind } from "./drawing";
import { FACE_V, WALL_BREAK } from "./face";
import { CHUNK_COUNT, CHUNK_HEIGHT, type FaceDetail } from "./faceMesh";
import type { GroundSet } from "./inView";
import { LANDMARKS, type LandmarkId } from "./landmarks";
import { DETAIL, type SceneDetail } from "./sceneMode";

/** One drawing, by what it takes to draw it. */
export type Job = { [K in DrawKind]: { kind: K; ask: DrawJobs[K]["ask"] } }[DrawKind];

/** From across the glacier the upper wall is drawn from coarser chunks. */
const FAR_WALL = { step: 0.1, hatch: 0.07, grain: 40 } as const;
/** And the ridge, as a skyline, this much coarser. */
const FAR_RIDGE = 2.4;

/** Height on the wall of the middle of a chunk. */
export const middleOfChunk = (i: number) => FACE_V.from + (i + 0.5) * CHUNK_HEIGHT;
/** On the upper wall, which is seen from afar as well. */
export const isUpper = (i: number) => middleOfChunk(i) > WALL_BREAK.v;

export function faceDetail({ face }: SceneDetail, far: boolean): FaceDetail {
  return far ? { step: Math.max(face.step, FAR_WALL.step), hatch: Math.max(face.hatch, FAR_WALL.hatch), grain: Math.min(face.grain, FAR_WALL.grain) } : face;
}

const isLandmark = (set: GroundSet): set is LandmarkId => LANDMARKS.some((l) => l.id === set);

/** A part of the first-person ground: a set, or a piece of the wall, close to
 *  or from afar. */
export type Part = { set: GroundSet } | { chunk: number; far: boolean };
export const partName = (part: Part): string => ("set" in part ? part.set : `${part.far ? "far" : "near"}-${part.chunk}`);

/** All the parts, in the order the climb comes to them. */
export const PARTS: readonly Part[] = (() => {
  const wall = (from: number, to: number, far = false) => Array.from({ length: to - from }, (_, i): Part => ({ chunk: from + i, far }));
  const sets = (...ids: GroundSet[]) => ids.map((set): Part => ({ set }));
  const upper = Array.from({ length: CHUNK_COUNT }, (_, i) => i).findIndex(isUpper);
  return [
    ...wall(0, 4),
    ...sets("foot", "flanks", "scenery", "aiguille"),
    ...wall(4, upper),
    ...sets("glacier", "massif"),
    ...wall(upper, CHUNK_COUNT, true),
    ...sets("ridge-far"),
    ...wall(upper, CHUNK_COUNT),
    ...sets("ice-dagger", "serac", "ridge"),
  ];
})();
export function groundJob(set: GroundSet, { ground: coarse }: SceneDetail): Extract<Job, { ask: { coarse: number } }> {
  if (isLandmark(set)) return { kind: "landmark", ask: { id: set, coarse } };
  if (set === "ridge-far") return { kind: "ridge", ask: { coarse: Math.max(coarse, FAR_RIDGE) } };
  return { kind: set, ask: { coarse } };
}

export const jobOf = (part: Part, detail: SceneDetail): Job =>
  "set" in part ? groundJob(part.set, detail) : { kind: "chunk", ask: { chunk: part.chunk, detail: faceDetail(detail, part.far) } };

/** The first part of the climb: what is in sight from the top of the page to
 *  the foot of P2, in the order it is wanted. These are drawn when the site
 *  is built, and downloaded; the rest is drawn while the reader is here. */
export function openingJobs(detail: SceneDetail): Job[] {
  return [
    mountainJob(detail),
    { kind: "climber", ask: { pose: "reach" } },
    { kind: "headlamp", ask: {} },
    ...[0, 1, 2, 3].map((chunk): Job => ({ kind: "chunk", ask: { chunk, detail: faceDetail(detail, false) } })),
    groundJob("foot", detail),
    groundJob("flanks", detail),
    // On a phone's connection the valley can wait.
    ...(detail === DETAIL.full ? [groundJob("scenery", detail)] : []),
  ];
}
/** Of the rest, what takes longest to draw for its size: also drawn when the
 *  site is built, and downloaded when it is wanted. The upper wall from afar
 *  is the same at either quality. A phone draws its own ridge and wall, which
 *  are coarser, on the way there. */
export const laterJobs = (detail: SceneDetail): Job[] => {
  const full = detail === DETAIL.full;
  const sets: GroundSet[] = full ? ["glacier", "massif", "ridge"] : ["glacier", "massif"];
  const isSlow = (part: Part) => ("set" in part ? sets.includes(part.set) : part.far || (full && SLOW_CHUNKS.includes(part.chunk)));
  return PARTS.filter(isSlow).map((part) => jobOf(part, detail));
};
/** The third pitch, near to. */
const SLOW_CHUNKS = [5, 6];
export const mountainJob = (detail: SceneDetail): Extract<Job, { kind: "mountain" }> => ({ kind: "mountain", ask: { terrainStep: detail.terrainStep, ink: detail.mountain } });

/** Its file, without the ending: what was asked, spelt out. */
export function nameOf({ kind, ask }: { kind: DrawKind; ask: object }): string {
  const values = (o: object): unknown[] => Object.values(o).flatMap((v) => (typeof v === "object" ? values(v) : [v]));
  return [kind, ...values(ask)].join("-");
}

/** The files there are, at either quality. */
const baked = new Set(Object.values(DETAIL).flatMap((detail) => [...openingJobs(detail), ...laterJobs(detail)]).map(nameOf));
/** Where a drawing can be downloaded; undefined if it has to be drawn here,
 *  or if this build has none. */
export function fileOf(job: { kind: DrawKind; ask: object }): string | undefined {
  const version = process.env.JOURNEY_DRAWINGS;
  const name = nameOf(job);
  return version && baked.has(name) ? `/journey/${version}/${name}.bin` : undefined;
}
