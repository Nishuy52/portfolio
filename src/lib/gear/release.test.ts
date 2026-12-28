import { BoxGeometry } from "three";
import { expect, it, vi } from "vitest";
import { outlineMaterial, releaseSharedGear, sharedGeometry, toonMaterial } from "./style";

it("what is shared between pictures lets go of the renderer it was drawn with, and stays in use", () => {
  const shared = [toonMaterial("#123456"), outlineMaterial(), sharedGeometry("release-test", () => new BoxGeometry())];
  const released = vi.fn();
  for (const s of shared) (s as unknown as { addEventListener(type: string, f: () => void): void }).addEventListener("dispose", released);
  releaseSharedGear();
  expect(released).toHaveBeenCalledTimes(shared.length);
  expect(toonMaterial("#123456")).toBe(shared[0]);
});
