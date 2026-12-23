import { expect, it } from "vitest";
import { tilesOf } from "./tiles";

it("tiles hold every triangle once, each inside its own sphere", () => {
  const position = new Float32Array(Array.from({ length: 300 * 3 }, (_, i) => Math.sin(i * 12.9898) * 40));
  const index = new Uint32Array(Array.from({ length: 900 }, (_, i) => (i * 7) % 300));
  const tiles = tilesOf(position, index, 4);
  const triangles = (list: Uint32Array) => Array.from({ length: list.length / 3 }, (_, t) => list.slice(t * 3, t * 3 + 3).join());
  expect(tiles.flatMap((t) => triangles(t.index)).sort()).toEqual(triangles(index).sort());
  for (const { index: list, centre, radius } of tiles) {
    for (const i of list) expect(Math.hypot(...centre.map((c, k) => position[i * 3 + k] - c))).toBeLessThanOrEqual(radius + 1e-4);
  }
});
