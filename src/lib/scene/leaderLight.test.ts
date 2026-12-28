import { describe, expect, it } from "vitest";
import { createFace } from "./face";
import { LEADER_POOL, drawHeadlamp } from "./headlamp";
import { iconAt } from "./icon";
import { CLIMBER_HEIGHT } from "./climberModel";
import { STAGE_SCALE, type Viewport, cameraPoseAt, figureAlpha, iconScale, journeyAt, progressionAt, scheduleOf } from "./journey";
import { gazeLampAt, leaderLightAt, levelRight, pxPerUnit } from "./leaderLight";
import { lightAlong } from "./light";
import { type Vec3, normalize3 } from "./math";
import { cross, dot } from "./figureKit";
import { drawnTerrain, surveyTerrain } from "./survey";
import { walkPage } from "./testPage";
import { createTerrain } from "./terrain";
import { createTrail, keyOf } from "./trail";

const trail = createTrail(drawnTerrain(surveyTerrain(createTerrain(), 1.7)));

/** Where a point is in the window, CSS px from its middle. */
function project(p: Vec3, pose: ReturnType<typeof cameraPoseAt>, { width, height }: Viewport): [number, number] {
  const ahead = normalize3(pose.target.map((v, i) => v - pose.position[i]) as Vec3);
  const right = levelRight(pose);
  const up = cross(right, ahead);
  const d = p.map((v, i) => v - pose.position[i]) as Vec3;
  const f = height / 2 / Math.tan((pose.fov * Math.PI) / 360) / dot(d, ahead);
  return [dot(d, right) * f + (pose.shift * width) / 2, -dot(d, up) * f];
}

/** How wide the pool is where it is half as bright as in its middle, metres. */
const pool = (() => {
  const { position, cover } = drawHeadlamp(createFace());
  let most = 0;
  for (let i = 1; i < cover.length; i += 3) most = Math.max(most, cover[i]);
  let [from, to] = [Infinity, -Infinity];
  for (let i = 0; i < cover.length; i += 3) if (cover[i + 1] > most / 2) [from, to] = [Math.min(from, position[i]), Math.max(to, position[i])];
  return to - from;
})();

describe.each([[1614, 1030], [1440, 900], [2560, 1080], [390, 844]])("the leader's light on the way in at %i x %i", (width, height) => {
  const view = { width, height };
  const { layout, scrollMax } = walkPage(height);
  const { flyIn } = scheduleOf(layout);
  const tod = lightAlong(layout);
  const at = (px: number) => {
    const p = px / scrollMax;
    const j = journeyAt(p, layout);
    const pose = cameraPoseAt(j, trail, view);
    const light = leaderLightAt(j, pose, trail, height, tod(p));
    const k = pxPerUnit(pose, height);
    const spot = LEADER_POOL.map((v, i) => light.origin[i] + v * light.scale) as Vec3;
    return { j, pose, light, spot: project(spot, pose, view), size: Math.hypot(2 * light.core * (1 + light.coreSoft) * light.coreAlpha, pool) * light.scale * k };
  };

  it("is one light, from the icon to the drawn climbers, that moves and grows without a jump", () => {
    let last: ReturnType<typeof at> | undefined;
    for (let px = flyIn[0] * scrollMax; px < flyIn[1] * scrollMax; px += 30) {
      const now = at(px);
      if (now.pose.distance / STAGE_SCALE < 3) break;
      const where = `${Math.round(px)} px, ${(now.pose.distance / STAGE_SCALE).toFixed(1)} m`;
      // There all the time, at full strength: the icon comes and goes
      // around it, and as its core goes the leader is in front of it.
      expect(now.light.strength, where).toBe(1);
      expect(now.light.coreAlpha + now.pose.climber, where).toBeCloseTo(1, 6);
      expect(now.light.belayer).toBe(now.pose.climber);
      expect(figureAlpha(now.pose) * now.pose.climber, `${where}: icon and climbers at once`).toBe(0);
      expect(now.size, where).toBeGreaterThan(5);
      if (figureAlpha(now.pose) > 0) {
        // On the head of the icon.
        const icon = iconAt(now.j, trail, levelRight(now.pose));
        const size = CLIMBER_HEIGHT * STAGE_SCALE * iconScale(now.pose.distance / STAGE_SCALE);
        const [hx, hy] = icon.limbs[icon.limbs.length - 1].from;
        const [x, y] = project(icon.feet.map((v, i) => v + (icon.right[i] * hx + (i === 1 ? hy : 0)) * size) as Vec3, now.pose, view);
        expect(Math.hypot(x - now.spot[0], y - now.spot[1]), `${where}: off the icon's head`).toBeLessThan(4);
        expect(now.size).toBeLessThan(18);
      }
      if (last) {
        const nearer = last.pose.distance / now.pose.distance;
        expect(now.size / last.size, where).toBeGreaterThan(0.99);
        expect(now.size / last.size, where).toBeLessThan(nearer * 1.03);
        const moved = Math.hypot(now.spot[0] - last.spot[0], now.spot[1] - last.spot[1]);
        expect(moved, where).toBeLessThan(0.035 * Math.max(width, height));
      }
      last = now;
    }
    expect(last!.pose.climber).toBe(1);
  });

  it("starts from the lamp the icon carries on its way to the wall", () => {
    let last: ReturnType<typeof at> | undefined;
    for (let px = 0.8 * flyIn[0] * scrollMax; px <= flyIn[0] * scrollMax + 30; px += 5) {
      const now = at(px);
      if (now.light.strength === 0) continue;
      if (now.j.trail < keyOf("foot") && now.light.strength < 1) {
        const icon = iconAt(now.j, trail, levelRight(now.pose));
        const size = CLIMBER_HEIGHT * STAGE_SCALE * iconScale(now.pose.distance / STAGE_SCALE);
        const [hx, hy] = icon.limbs[icon.limbs.length - 1].from;
        const [x, y] = project(icon.feet.map((v, i) => v + (icon.right[i] * hx + (i === 1 ? hy : 0)) * size) as Vec3, now.pose, view);
        expect(Math.hypot(x - now.spot[0], y - now.spot[1])).toBeLessThan(1.5);
      }
      if (last) expect(Math.hypot(now.spot[0] - last.spot[0], now.spot[1] - last.spot[1]), `${px}`).toBeLessThan(5);
      last = now;
    }
    expect(last!.light.strength).toBe(1);
  });

  it("shines where the leader looks from inside, until it is light", () => {
    let lit = 0;
    for (let p = flyIn[0]; p < 1; p += 0.002) {
      const j = journeyAt(p, layout), pose = cameraPoseAt(j, trail, view);
      const lamp = gazeLampAt(pose, tod(p));
      if (pose.wide) expect(lamp.strength).toBe(0);
      if (!lamp.strength) continue;
      lit++;
      expect(j.ground).toBe("lower-wall");
      // On the rock in front of them it is where the middle of their view is.
      const ahead = normalize3(pose.target.map((v, i) => v - pose.position[i]) as Vec3);
      const seen = pose.position.map((v, i) => v + ahead[i] * 0.6 * STAGE_SCALE) as Vec3;
      const off = cross(seen.map((v, i) => v - lamp.at[i]) as Vec3, lamp.to);
      expect(Math.hypot(...off) / STAGE_SCALE, "metres beside it").toBeLessThan(0.005);
    }
    expect(lit).toBeGreaterThan(20);
  });

  it("is not there in progression, nor on the way out", () => {
    const { pullOut } = scheduleOf(layout);
    for (let i = 0; i <= 100; i++) {
      const p = pullOut[0] + ((1 - pullOut[0]) * i) / 100;
      for (const [j, q] of [[journeyAt(p, layout), p], [progressionAt(i / 100, layout), i / 100]] as const)
        expect(leaderLightAt(j, cameraPoseAt(j, trail, view), trail, height, tod(q)).strength).toBe(0);
    }
  });
});
