import { describe, expect, it } from "vitest";
import { loadRig, sampleRig } from "@/lib/rigs/sample";
import { FACE_PITCHES, WALL_BREAK, faceTerrainAt } from "./face";
import { CLIMBER_HEIGHT } from "./climberModel";
import { FIGURE_LIMBS, climbPose, walkPose } from "./figure";
import { CREVASSES, GLACIER_WAY, SIDE_TRAIL, clearOf } from "./glacier";
import { CHUNK_HEIGHT } from "./faceMesh";
import { groundInView, shows } from "./inView";
import { PARTS, middleOfChunk } from "./jobs";
import { type CameraPose, LATE_CARD, STAGE_SCALE, STEPS_LAYOUT, cameraPoseAt, clearForWork, figureAlpha, iconScale, isReadable, itemPlacementAt, journeyAt, lensShift, progressionAt, scheduleOf, standOf, stepOf } from "./journey";
import { SCRAMBLE, wayHeightAt } from "./massif";
import { SECOND_PATH, SECOND_WAY, ridgePlan } from "./placements";
import { SEGMENT_IDS } from "./route";
import { createTerrain } from "./terrain";
import { cardPage, walkPage } from "./testPage";
import { createTestView } from "./testView";
import { createTrail, keyOf } from "./trail";

const terrain = createTerrain();
const trail = createTrail(terrain);
const VIEW = { width: 1440, height: 900 };

/** Change of apparent size per screen of scroll, as a logarithm. */
const LIMIT = { in: 4.5, out: 4.7 };

describe.each([800, 900, 1150, 2000])("the walk, in a window %i px high", (vh) => {
  const { layout } = walkPage(vh);
  const view = { width: 1440, height: vh };
  const s = scheduleOf(layout);
  const j = (p: number) => journeyAt(p, layout);
  const poseAt = (p: number) => cameraPoseAt(j(p), trail, view);

  it("is wide at either end and first person all the way between", () => {
    for (const p of [0, s.flyIn[0], s.pullOut[1], 1]) expect(j(p).firstPerson, `wide at ${p}`).toBe(0);
    for (let p = s.flyIn[1]; p <= s.pullOut[0]; p += 0.002) expect(j(p).firstPerson, `first person at ${p}`).toBe(1);
  });

  it("does everything in order: no two stops, looks or moves overlap", () => {
    const { p1, p2, p3, p4, p5 } = s.cards;
    const at = (id: string) => {
      const { from, to } = s.placements.find((q) => q.id === id)!;
      return [from, to];
    };
    const card = (c: typeof p1) => [c.out, c.read, c.leave, c.back];
    const order = [
      ...s.flyIn, ...at("p1-protection"), ...at("p2-protection"), ...card(p1), ...at("p2-belay"), ...card(p2), ...at("p3-protection"), ...at("p3-protection-2"), ...card(p3),
      ...at("simul-glacier"), ...s.topOuts[0], ...s.items.flat(), s.atScramble, s.midScramble, s.atUpperWall, ...at("p4-protection"), ...at("p4-protection-2"),
      ...card(p4), ...at("p5-protection"), ...card(p5), ...s.topOuts[1], s.turned, ...at("simul-ridge"), ...s.leads.flat(), ...at("last-belay"), ...s.lookUp, ...s.pullOut,
    ];
    for (let i = 1; i < order.length; i++) expect(order[i], `step ${i}`).toBeGreaterThanOrEqual(order[i - 1]);
    expect(order[order.length - 1]).toBeLessThan(1);
  });

  it("reads each card on rock, on the mixed ground or on ice, as its pitch is", () => {
    for (const { pitch, terrain } of FACE_PITCHES) {
      const card = s.cards[`p${pitch}` as keyof typeof s.cards];
      const { eye, ground } = j((card.read + card.leave) / 2);
      const v = eye[1] - (ground === "upper-wall" ? WALL_BREAK.rise : 0);
      // (The head is a good way above the feet.)
      expect([faceTerrainAt(v), faceTerrainAt(v - 1)], `P${pitch}`).toContain(terrain);
    }
  });

  /** The eye, but for leaning in to the work. */
  const standing = ({ eye, leaning }: ReturnType<typeof j>) => eye.map((v, i) => v - leaning[i]);

  it("only ever moves the climber on, to the last belay and no further", () => {
    let prev = j(0);
    for (let i = 1; i <= 2000; i++) {
      const next = j(i / 2000);
      expect(next.trail).toBeGreaterThanOrEqual(prev.trail);
      if (next.ground === prev.ground && next.ground !== "ridge") expect(standing(next)[1], `at ${i / 2000}`).toBeGreaterThanOrEqual(standing(prev)[1] - 0.02);
      prev = next;
    }
    expect(prev.trail).toBe(keyOf("last-belay"));
  });

  it("holds still while a wall card is read, and places gear without moving", () => {
    for (const { read, leave } of Object.values(s.cards)) {
      expect(j(read).turn).toBeCloseTo(j(leave).turn, 5);
      expect(Math.abs(j(read).turn)).toBe(1);
      expect(Math.abs(j(leave).eye[1] - j(read).eye[1])).toBeLessThan(0.5);
    }
    for (const { id, from, to } of s.placements.filter((q) => q.id !== "last-belay" && q.id !== "simul-ridge")) {
      const [a, b] = [standing(j(from)), standing(j(to))];
      expect(Math.hypot(...a.map((v, i) => v - b[i])), id).toBeLessThan(0.35);
    }
  });

  it("leans in at the stops only, and is upright to read", () => {
    for (const { read, leave } of Object.values(s.cards)) for (const p of [read, leave]) expect(Math.hypot(...j(p).leaning)).toBe(0);
    expect(Math.hypot(...j(s.lookUp[1]).leaning)).toBe(0);
    // Slower than the climb itself.
    for (let i = 1; i <= 4000; i++) {
      const [a, b] = [j((i - 1) / 4000).leaning, j(i / 4000).leaning];
      expect((Math.hypot(...a.map((v, k) => v - b[k])) * 4000) * layout.screen, `at ${i / 4000}`).toBeLessThan(8);
    }
  });

  it("keeps both climbers in the picture for about a screen on the way out", () => {
    const seen = createTestView(layout, view, undefined, 120);
    const n = 80;
    const both = Array.from({ length: n + 1 }, (_, i) => s.pullOut[0] + ((s.pullOut[1] - s.pullOut[0]) * i) / n).filter((p) => {
      const foot = SECOND_PATH.at(j(p).second! - SECOND_WAY.from).position;
      const picture = seen.picture(p);
      const [low, high] = [picture.project(...foot), picture.project(foot[0], foot[1] + 1.7, foot[2])];
      return low[2] > 0 && low[0] > 0 && low[0] < picture.W && (low[1] - high[1]) / picture.H > 0.05;
    });
    // (A window taller than wide has less room beside the leader.)
    expect((both.length * (s.pullOut[1] - s.pullOut[0])) / n / layout.screen).toBeGreaterThan(view.width > vh ? 0.85 : 0.35);
  });

  it("closes in and pulls out at an even pace, never rushing", () => {
    // How large things look, as a logarithm: 0.69 is twice the size.
    const size = (p: number) => {
      const { distance, fov } = poseAt(p);
      // Closer than a hand's width it is all helmet.
      return -Math.log((distance / STAGE_SCALE + 0.15) * Math.tan((fov * Math.PI) / 360));
    };
    const fastest = (from: number, to: number) => {
      const n = 400;
      const screens = (to - from) / layout.screen / n;
      let most = 0;
      for (let i = 0; i < n; i++) most = Math.max(most, Math.abs(size(from + ((to - from) * (i + 1)) / n) - size(from + ((to - from) * i) / n)) / screens);
      return most;
    };
    expect(fastest(...s.flyIn), "in").toBeLessThan(LIMIT.in);
    expect(fastest(...s.pullOut), "out").toBeLessThan(LIMIT.out);
    // A last wide look before the page ends, and time at the summit first.
    expect((1 - s.pullOut[1]) / layout.screen).toBeGreaterThan(0.28);
    expect((s.pullOut[0] - s.lookUp[1]) / layout.screen).toBeGreaterThan(0.6);
  });

  it("changes from the wide mountain to first person only behind the climber's helmet", () => {
    for (const [from, to] of [s.flyIn, s.pullOut]) {
      for (let i = 0; i <= 600; i++) {
        const pose = poseAt(from + ((to - from) * i) / 600);
        const metres = pose.distance / STAGE_SCALE;
        // The helmet is some 0.24 m across, just behind the eye.
        if (!pose.wide) expect(metres).toBeLessThanOrEqual(0.26);
        if (pose.wide && metres < 1) expect(pose.climber).toBe(1);
        expect(pose.near).toBeLessThan(Math.max(pose.distance, 0.06));
        // On the way in the icon goes before it gets big: then their dark
        // shapes are there, until the climbers are drawn.
        if (pose.wide) expect(figureAlpha(pose) + Math.max(pose.climber, pose.shade), "someone is there").toBeGreaterThan(0.45);
        if (from === s.pullOut[0]) expect(pose.shade).toBe(0);
      }
    }
  });

  it("keeps the icon small, and never larger than life close by", () => {
    const px = (pose: CameraPose) => (CLIMBER_HEIGHT * iconScale(pose.distance / STAGE_SCALE) * STAGE_SCALE * 855) / (2 * pose.distance * Math.tan((pose.fov * Math.PI) / 360));
    for (let i = 0; i <= 600; i++) {
      for (const [from, to] of [[0, s.flyIn[1]], [s.pullOut[0], 1]]) {
        const pose = poseAt(from + ((to - from) * i) / 600);
        if (figureAlpha(pose) < 0.1) continue;
        expect(px(pose)).toBeGreaterThan(14);
        expect(px(pose)).toBeLessThan(pose.climber > 0 ? 30 : 27);
      }
    }
    for (const p of [0, s.flyIn[0], 1]) expect(px(poseAt(p))).toBeLessThan(18);
  });

  it("shows the second on the ridge only as the view pulls out", () => {
    expect(j(s.lookUp[0]).second).toBeNull();
    expect(j(s.pullOut[1]).second).toBeGreaterThan(j(s.pullOut[0]).second!);
  });
});

describe("the cards that are walked past", () => {
  const { layout } = walkPage(900);
  const s = scheduleOf(layout);
  const width = 480;
  const stands = (["glacier", "ridge"] as const).flatMap((group) => {
    const times = group === "glacier" ? s.items : s.reads;
    return times.map((time, i) => ({ group, i, time, stand: standOf(group, i, times.length) }));
  });
  const at = (p: number, q: (typeof stands)[number]) => itemPlacementAt(journeyAt(p, layout), q.group, q.stand, VIEW, width);

  it("are full size, solid and still while they are read, inside the frame", () => {
    for (const q of stands) {
      const [from, to] = q.time;
      const spot = at((from + to) / 2, q);
      for (let k = 0; k <= 10; k++) {
        const now = at(from + ((to - from) * (0.5 + k)) / 11, q);
        expect(now.scale, `${q.group} ${q.i}`).toBeCloseTo(1, 2);
        expect(now.opacity, `${q.group} ${q.i}`).toBeGreaterThan(0.99);
        expect(Math.hypot(now.x - spot.x, now.y - spot.y)).toBeLessThan(6);
      }
      expect(Math.abs(spot.x) + width / 2).toBeLessThan(VIEW.width / 2);
    }
  });

  it("can be clicked and tabbed to only where they are in sight", () => {
    for (let p = 0; p <= 1; p += 1 / 2000) for (const q of stands) if (at(p, q).opacity === 0) expect(isReadable(at(p, q)), `${q.group} ${q.i} at ${p}`).toBe(false);
    for (const q of stands) expect(isReadable(at((q.time[0] + q.time[1]) / 2, q))).toBe(true);
  });

  it("never show two at once", () => {
    for (let p = s.items[0][0]; p < s.lookUp[0]; p += 4 / 32000) {
      const seen = stands.map((q) => at(p, q).opacity).filter((o) => o > 0.25);
      expect(seen.length, `at ${p}`).toBeLessThanOrEqual(1);
    }
  });

  it("come one soon after another, and the last Detour is gone before the scramble", () => {
    for (const group of ["glacier", "ridge"] as const) {
      const mine = stands.filter((q) => q.group === group);
      for (let i = 1; i < mine.length; i++) {
        const [a, b] = [mine[i - 1].time[1], mine[i].time[0]];
        let empty = 0;
        for (let k = 0; k < 100; k++) if (mine.every((q) => at(a + ((b - a) * k) / 100, q).opacity < 0.05)) empty++;
        expect(((empty / 100) * (b - a)) / layout.screen, `${group} before ${i}`).toBeLessThan(0.75);
      }
    }
    expect(at(s.midScramble, stands[s.items.length - 1]).opacity).toBe(0);
  });

  it("leave the work at a stop on the ridge clear", () => {
    for (const site of ridgePlan(3).sites) {
      const { index, side } = site.card!;
      const q = stands.find((c) => c.group === "ridge" && c.i === index)!;
      const [left, right] = clearForWork(site, VIEW, width);
      const { x } = at((q.time[0] + q.time[1]) / 2, q);
      const edges = [0.5 + (x - width / 2) / VIEW.width, 0.5 + (x + width / 2) / VIEW.width];
      if (side > 0) expect(edges[0]).toBeGreaterThanOrEqual(right - 1e-6);
      else expect(edges[1]).toBeLessThanOrEqual(left + 1e-6);
      expect(right - left).toBeGreaterThan(0.45);
    }
  });
});

describe.each([{ width: 1254, height: 792 }, { width: 1614, height: 1030 }])("the card at the slung block, at $width x $height", (view) => {
  const { layout } = walkPage(view.height);
  const s = scheduleOf(layout);
  const { from, to } = s.placements.find((q) => q.id === LATE_CARD.stop)!;
  const stand = standOf("ridge", 0, s.leads.length);
  const at = (p: number) => itemPlacementAt(journeyAt(p, layout), "ridge", stand, view, 480);
  const STEP = layout.screen / 200;

  it("is not in the picture until the hitch is drawn tight", async () => {
    await loadRig(LATE_CARD.stop);
    let tight = 0;
    for (let k = 0; k <= 1000; k++) {
      const { left, right } = sampleRig(LATE_CARD.stop, k / 1000).grips;
      if ([left, right].some((g) => g?.phase === "pass" || g?.phase === "girth" || g?.phase === "cinch")) tight = k / 1000;
    }
    expect(tight).toBeGreaterThan(0.5);
    expect(LATE_CARD.comes[0]).toBeGreaterThanOrEqual(tight);
    for (let p = from - layout.screen; p <= from + (to - from) * tight; p += STEP) expect(at(p).opacity, `at ${(p - from) / (to - from)}`).toBe(0);
  });

  it("then comes without a jump, and can be read for 0.8 screens", () => {
    let read = 0, was = at(from);
    for (let p = from; p < s.leads[1][0]; p += STEP) {
      const now = at(p);
      if (now.opacity > 0.99 && now.scale > 0.8 && now.scale < 1.25) read += STEP;
      expect(Math.abs(now.opacity - was.opacity)).toBeLessThan(0.15);
      if (was.opacity > 0) expect(Math.hypot(now.x - was.x, now.y - was.y) / view.width).toBeLessThan(0.02);
      was = now;
    }
    expect(read / layout.screen).toBeGreaterThanOrEqual(0.8);
  });
});

describe("the way over the glacier", () => {
  const steps = Array.from({ length: 420 }, (_, i) => 3 + i * 0.1).filter((d) => d < SCRAMBLE.from);

  it("has a side trail that leaves it and keeps clear of the crevasses", () => {
    const [x, d] = SIDE_TRAIL.at(0);
    expect(Math.abs(x - GLACIER_WAY.x(d))).toBeLessThan(0.15);
    for (const c of CREVASSES) for (let s = 0; s <= SIDE_TRAIL.long; s += 0.25) expect(clearOf(c, ...SIDE_TRAIL.at(s)), `${s} m along, crevasse at ${c.x}, ${c.z}`).toBeGreaterThan(0.35);
  });

  it("keeps clear of every open crevasse, but for the bridge", () => {
    for (const c of CREVASSES) {
      const least = Math.min(...steps.map((d) => clearOf(c, GLACIER_WAY.x(d), d)));
      expect(least, `the one at ${c.x.toFixed(1)}, ${c.z.toFixed(1)}`).toBeGreaterThan(c.bridge ? 0.3 : 0.5);
    }
  });

  it("always gains height and turns gently", () => {
    for (let i = 1; i < steps.length; i++) {
      expect(wayHeightAt(-steps[i])).toBeGreaterThan(wayHeightAt(-steps[i - 1]));
      expect(Math.abs(GLACIER_WAY.turn(steps[i]) - GLACIER_WAY.turn(steps[i - 1])) / 0.1, `at ${steps[i]}`).toBeLessThan(0.35);
    }
  });
});

describe("what is in view", () => {
  const { layout } = walkPage(900);
  const s = scheduleOf(layout);
  const seen = (p: number) => groundInView(journeyAt(p, layout));

  it("has both sides of a hand-over drawn before and after it", () => {
    const [[a0, a1], [c0, c1]] = s.topOuts;
    for (const p of [a0, (a0 + a1) / 2, a1]) expect(seen(p), `onto the glacier, ${p}`).toMatchObject({ "ridge-far": true, glacier: true, massif: true, scenery: true });
    for (const d of [-0.01, 0.01]) expect(seen(s.atUpperWall + d * layout.screen), "onto the upper wall").toMatchObject({ glacier: true, massif: true });
    for (const p of [c0, (c0 + c1) / 2, c1]) expect(seen(p), `onto the ridge, ${p}`).toMatchObject({ ridge: true, massif: true, scenery: true });
  });

  it("draws the wall the climber is on, all the way up it", () => {
    for (let p = s.flyIn[1]; p < s.topOuts[1][0]; p += 0.001) {
      const { ground } = journeyAt(p, layout);
      if (ground !== "lower-wall" && ground !== "upper-wall") continue;
      const { wallFrom, wallTo } = seen(p);
      expect(wallTo).toBeGreaterThan(wallFrom);
    }
  });

  it("draws the rock in front of the climber close up, to the very top", () => {
    for (let p = s.flyIn[1]; p < s.topOuts[1][0]; p += 0.001) {
      const now = journeyAt(p, layout);
      if (now.ground !== "lower-wall" && now.ground !== "upper-wall") continue;
      const v = now.eye[1] - (now.ground === "upper-wall" ? WALL_BREAK.rise : 0);
      const shown = shows(now, () => true);
      const chunk = PARTS.find((q) => "chunk" in q && !q.far && Math.abs(middleOfChunk(q.chunk) - v) <= CHUNK_HEIGHT / 2);
      if (chunk && v < WALL_BREAK.v - 0.6 === (now.ground === "lower-wall")) expect(shown(chunk), `at ${p}, v ${v}`).toBe(true);
    }
  });
});

describe("progression and the steps", () => {
  const j = (p: number) => progressionAt(p, cardPage());

  it("keeps the whole mountain in view, and the climber moving up it", () => {
    let prev = j(0);
    for (let i = 0; i <= 500; i++) {
      const now = j(i / 500);
      const pose = cameraPoseAt(now, trail, VIEW);
      expect(now.firstPerson).toBe(0);
      expect(pose.stageAlpha).toBe(0);
      expect(now.trail).toBeGreaterThanOrEqual(prev.trail);
      prev = now;
    }
    expect(prev.trail).toBe(keyOf("last-belay"));
  });

  it("gives every section a view of its own, in order", () => {
    const at = SEGMENT_IDS.map(stepOf);
    for (let i = 1; i < at.length; i++) expect(at[i], SEGMENT_IDS[i]).toBeGreaterThan(at[i - 1]);
    for (const id of ["p1", "p2", "p3", "p4", "p5", "glacier", "on-lead"] as const) expect(journeyAt(stepOf(id), STEPS_LAYOUT).firstPerson, id).toBe(1);
    for (const id of ["approach", "base", "still-climbing"] as const) expect(journeyAt(stepOf(id), STEPS_LAYOUT).firstPerson, id).toBe(0);
  });
});

describe("framing", () => {
  it("keeps the eye above the ground in the wide frames", () => {
    const { layout } = walkPage(900);
    for (let i = 0; i <= 400; i++) {
      const pose = cameraPoseAt(journeyAt(i / 400, layout), trail, VIEW);
      if (pose.distance < 40) continue;
      const [x, y, z] = pose.position;
      expect(y - terrain.heightAt(x, z), `at ${i / 400}`).toBeGreaterThan(1);
    }
  });

  it("moves the subject right of the text only where there is room", () => {
    expect(lensShift(375)).toBe(0);
    expect(lensShift(768)).toBe(0);
    expect(lensShift(1440)).toBeGreaterThan(0.5);
  });

  it("steps back on narrow screens so the mountain fits", () => {
    const j = journeyAt(0, walkPage(900).layout);
    const phone = cameraPoseAt(j, trail, { width: 375, height: 812 });
    expect(phone.distance).toBeGreaterThan(cameraPoseAt(j, trail, VIEW).distance * 1.3);
  });
});

describe("climber figure", () => {
  it("has the limbs the shader expects, finite, in both gaits", () => {
    for (let phase = 0; phase < 2; phase += 0.05) {
      for (const pose of [walkPose(phase), climbPose(phase)]) {
        expect(pose).toHaveLength(FIGURE_LIMBS);
        for (const l of pose) expect([...l.from, ...l.to, ...l.radius].every(Number.isFinite)).toBe(true);
      }
    }
  });

  it("repeats every stride, so scrolling back retraces the same steps", () => {
    expect(walkPose(1.25)[5].to[0]).toBeCloseTo(walkPose(0.25)[5].to[0]);
    expect(climbPose(1.25)[7].to[1]).toBeCloseTo(climbPose(0.25)[7].to[1]);
  });
});
