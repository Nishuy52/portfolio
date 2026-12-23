/**
 * Where the hands read the gear at a stop. A stand-in with nothing to hold
 * until the rigs are here; then this file is only
 *   export { sampleRig } from "@/lib/rigs/sample";
 */

import type { SampleRig } from "@/lib/rigs/contract";

export const sampleRig: SampleRig = () => ({ grips: {}, ropeOut: null, ropeIn: null });
