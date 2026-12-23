import { describe, expect, it } from "vitest";
import { openingsAlong } from "./testView";

/** The wall and the glacier: from the climber's own eye no surface may end
 *  in the open or be seen from behind (see testView.ts). */
describe("the wall and the glacier, as seen on the way", () => {
  it.each([[1440, 900], [1614, 1030]])("is closed at %i x %i", (width, height) => {
    expect(openingsAlong({ width, height }, 0.08, 0.47)).toEqual([]);
  }, 120_000);
});
