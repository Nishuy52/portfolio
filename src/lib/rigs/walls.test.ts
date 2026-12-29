import { describe, expect, it } from "vitest";
import { vDist, vDot, vNorm } from "@/lib/gear/math";
import type { Vec3 } from "@/lib/gear/types";
import { bowOf, checkRigs, stopOf } from "./checks";
import type { StopId } from "./contract";
import { PIECES } from "./stops/protection";

const DRAWS = ["p1-protection", "p2-protection", "p3-protection", "p3-protection-2", "p4-protection", "p4-protection-2", "p5-protection"] as const satisfies readonly StopId[];
checkRigs([...DRAWS, "simul-glacier"]);

it.each(DRAWS)("fits its placement at %s, and is pulled the way it is set for", (id) => {
  const { fit, holds } = PIECES[id]!.piece();
  expect(fit.good, `${fit.size} in ${(fit.width * 1000).toFixed(1)} mm`).toBe(true);
  expect(Math.acos(vDot(vNorm(holds.along), [0, -1, 0]))).toBeLessThan(holds.within);
});

/** The runs of a draw's sling from one carabiner to the other, clear of the bends round them. */
function runs(points: readonly Vec3[], from: Vec3, to: Vec3): Vec3[][] {
  const long = vDist(from, to), way = to.map((v, i) => (v - from[i]) / long);
  const middle = points.map((p) => {
    const t = p.reduce((s, v, i) => s + (v - from[i]) * way[i], 0) / long;
    return t > 0.32 && t < 0.68;
  });
  const first = middle.indexOf(false), out: Vec3[][] = [];
  for (let i = 0, on = false; i < points.length; i++) {
    const j = (first + i) % points.length;
    if (middle[j]) (on ? out[out.length - 1] : (out[out.length] = [])).push(points[j]);
    on = middle[j];
  }
  return out;
}

describe.each(DRAWS)("the draw at %s", (id) => {
  const look = (progress: number) => {
    const m = stopOf(id).at(progress), [top, low] = [m.items.drawTop!.pose.position, m.items.drawBottom!.pose.position];
    return { top, low, bows: runs(m.strands.drawSling!.points, top, low).map(bowOf).sort((a, b) => a - b) };
  };
  const limp = stopOf(id).strands.drawSling.look === "alpine";

  it("hangs loose until the rope is in it, then draws straight and longer", () => {
    // A screw takes longer to place: its draw is on later.
    const [loose, loaded] = [look(stopOf(id).at(0.7).items.drawTop ? 0.7 : 0.83), look(1)];
    expect(loose.bows.length).toBe(limp ? 6 : 2);
    expect(loose.bows[limp ? 1 : 0]).toBeGreaterThan(limp ? 0.002 : 0.0003);
    // Tripled, two of the strands cross over between the others on their way down.
    for (const bow of loaded.bows.slice(0, limp ? 4 : 2)) expect(bow).toBeLessThan(0.003);
    expect(vDist(loaded.top, loaded.low)).toBeGreaterThan(vDist(loose.top, loose.low) + (limp ? 0.003 : 0.0004));
  });

  it("hangs down, and swings no further than it would", () => {
    for (let p = 0.56; p <= 1; p += 0.01) {
      // Not out yet: a screw takes longer to place.
      if (!stopOf(id).at(p).items.drawTop) continue;
      const { top, low } = look(p);
      expect((top[1] - low[1]) / vDist(top, low), `at ${p}`).toBeGreaterThan(Math.cos(0.75));
    }
  });
});
