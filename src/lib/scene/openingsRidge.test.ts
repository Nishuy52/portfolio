import { describe, expect, it } from "vitest";
import { openingsAlong } from "./testView";

/** The mixed wall, the ridge and the way out: from the climber's own eye no surface may end
 *  in the open or be seen from behind (see testView.ts). */
describe("the mixed wall and the ridge, as seen on the way", () => {
  it.each([[1440, 900], [1614, 1030]])("is closed at %i x %i", (width, height) => {
    expect(openingsAlong({ width, height }, 0.47, 1)).toEqual([]);
  }, 120_000);
});
