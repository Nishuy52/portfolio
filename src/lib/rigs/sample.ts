/**
 * What the scene and the hands read of a stop: where the hands hold and where
 * the rope comes in and goes out, in stage metres. Played back from the baked
 * file; pure, and nothing is worked out on the page.
 *
 * Each stop's file is loaded by `loadRig`. Until then, `sampleRig` has empty
 * hands and no rope (`{ grips: {}, ropeIn: null, ropeOut: null }`), exactly as
 * at progress 0.
 */

import type { RigFrame, SampleRig, StopId } from "./contract";
import { fromBytes, fromText, handPlayer, slideOf, type Baked, type HandTrack, type StopFile } from "./pack";

type File = { HEAD: StopFile; DATA: string };
export const BAKED: Partial<Record<StopId, () => Promise<File>>> = {
  "simul-ridge": () => import("./baked/simul-ridge"),
  "last-belay": () => import("./baked/last-belay"),
  "simul-glacier": () => import("./baked/simul-glacier"),
  "ridge-placement-1": () => import("./baked/ridge-placement-1"),
  "ridge-placement-2": () => import("./baked/ridge-placement-2"),
  "p2-belay": () => import("./baked/p2-belay"),
  "p1-protection": () => import("./baked/p1-protection"),
  "p1-protection-2": () => import("./baked/p1-protection-2"),
  "p2-protection": () => import("./baked/p2-protection"),
  "p3-protection": () => import("./baked/p3-protection"),
  "p3-protection-2": () => import("./baked/p3-protection-2"),
  "p4-protection": () => import("./baked/p4-protection"),
  "p4-protection-2": () => import("./baked/p4-protection-2"),
  "p5-protection": () => import("./baked/p5-protection"),
  "p5-protection-2": () => import("./baked/p5-protection-2"),
  "p5-protection-3": () => import("./baked/p5-protection-3"),
};

async function inflate(text: string): Promise<Uint8Array> {
  const stream = new Blob([fromText(text)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** One stop's file, unpacked. */
export async function loadStop(id: StopId): Promise<{ baked: Baked; hands: HandTrack }> {
  const file = BAKED[id];
  if (!file) throw new Error(`No baked rig for ${id}`);
  const { HEAD, DATA } = await file();
  return fromBytes(await inflate(DATA), HEAD);
}

interface Loaded {
  taken: (progress: number) => number;
  baked: Baked;
  sample: (progress: number) => RigFrame;
}
const loaded = new Map<StopId, Loaded>();
const loading = new Map<StopId, Promise<void>>();

/** Loads a stop's file, once. Safe to call at any time; one that failed is tried again. */
export function loadRig(id: StopId): Promise<void> {
  let p = loading.get(id);
  if (!p) {
    p = loadStop(id).then(
      ({ baked, hands }) => void loaded.set(id, { baked, sample: handPlayer(hands), taken: slideOf(baked, "rope") }),
      (e) => {
        loading.delete(id);
        throw e;
      },
    );
    loading.set(id, p);
  }
  return p;
}

/** Metres of rope that have gone past its brake end so far, where the rope is taken in: what the heap grows by. 0 until it is loaded. */
export const ropeTaken = (id: StopId, progress: number): number => loaded.get(id)?.taken(progress) ?? 0;

/** A loaded stop's frames, or null. For `<StopRig>`. */
export const loadedStop = (id: StopId): Baked | null => loaded.get(id)?.baked ?? null;

const NOTHING: RigFrame = { grips: {}, ropeIn: null, ropeOut: null };
export const sampleRig: SampleRig = (id, progress) => loaded.get(id)?.sample(progress) ?? NOTHING;
