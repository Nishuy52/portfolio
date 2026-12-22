import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { encodeFrames } from "./munterFormat";
import { packFrame, simulateMunter } from "./munterSim";

/** Works the hitch out again and rewrites munterFrames.ts. A few minutes: run with BAKE_MUNTER=1 after changing munterSim or ropeSolver. */
it.runIf(process.env.BAKE_MUNTER)("bakes the Munter", { timeout: 900_000 }, () => {
  const frames = simulateMunter().map(packFrame);
  writeFileSync("src/lib/gear/munterFrames.ts", `/** Written by munterBake.test.ts from munterSim.ts: do not edit. */\nexport const MUNTER_FRAMES =\n  "${encodeFrames(frames)}";\n`);
});
