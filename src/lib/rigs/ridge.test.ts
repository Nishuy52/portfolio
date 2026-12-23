import { expect, it } from "vitest";
import { vAdd } from "@/lib/gear/math";
import { belayFlake, captureBoulder } from "@/lib/scene/placements";
import { checkRigs, inRidge } from "./checks";

it("knows the inside of a block from the outside", () => {
  for (const { position } of [captureBoulder(), belayFlake()]) {
    expect(inRidge(position)).toBeGreaterThan(0.05);
    expect(inRidge(vAdd(position, [0, 5, 0]))).toBeLessThan(0);
  }
});

checkRigs(["simul-ridge", "ridge-placement-1", "ridge-placement-2", "last-belay"]);
