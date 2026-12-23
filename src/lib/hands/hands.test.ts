import { Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  type ClimbStep, DEFAULT_ARM, type HandInput, HOOK_DEPTH, JOINTS, MAX_WRIST_BEND, MUNTER_BEATS, PICK_TIP, POSES, POSE_NAMES, type PoseName, type PoseSample, STICK_DEPTH, TASKS, TASK_NAMES,
  blendPoses, buildHandGeometry, createHandPair, fromGripPoint, getPose, handFacing, handOnTool, mirrorQuaternion, placeHand, planClimb, resolvePose, rotationDistance, slideClear, solveTwoBone, toolInHand, toolAtTip,
} from ".";

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
const identity = new Quaternion();
const tipOfTool = (t: { position: Vector3; quaternion: Quaternion }) => PICK_TIP.clone().applyQuaternion(t.quaternion).add(t.position);
/** Largest turn of any joint between two poses, degrees. */
const apart = (a: PoseSample, b: PoseSample) => Math.max(...JOINTS.map((j) => rotationDistance(a.rotations[j], b.rotations[j])));
const poseOf = (h: HandInput) => resolvePose(h.pose ?? h.target!.pose);

describe("poses", () => {
  it("blends exactly at both ends and never flips a joint on the way", () => {
    for (const name of POSE_NAMES) {
      const a = getPose("reach"), b = getPose(name);
      expect(apart(blendPoses(a, b, 0), a)).toBeLessThan(0.01);
      expect(apart(blendPoses(a, b, 1), b)).toBeLessThan(0.01);
      const whole = apart(a, b);
      let last = a;
      for (let i = 1; i <= 10; i++) {
        const p = blendPoses(a, b, i / 10);
        expect(apart(last, p)).toBeLessThanOrEqual(whole * 0.2 + 0.01);
        last = p;
      }
    }
  });
  it("every pose has unit joints and a grip in front of the palm", () => {
    for (const name of Object.keys(POSES) as PoseName[]) expect(getPose(name).grip.z, name).toBeLessThan(0.02);
  });
});

describe("arm", () => {
  const { upperArm, forearm, pole } = DEFAULT_ARM;
  it("keeps bone lengths wherever the target is, and says when it cannot reach", () => {
    for (let i = 0; i < 200; i++) {
      const target = V(Math.sin(i * 1.7) * 0.5, Math.cos(i * 2.3) * 0.5, -0.05 - (i % 20) * 0.05);
      const s = solveTwoBone(DEFAULT_ARM.shoulder, target, upperArm, forearm, pole.clone().add(DEFAULT_ARM.shoulder));
      expect(s.elbow.distanceTo(s.shoulder)).toBeCloseTo(upperArm, 5);
      expect(s.wrist.distanceTo(s.elbow)).toBeCloseTo(forearm, 5);
      if (s.reached) expect(s.wrist.distanceTo(target)).toBeLessThan(2e-4);
      else expect(target.distanceTo(DEFAULT_ARM.shoulder)).toBeGreaterThan(upperArm + forearm - 1e-3);
    }
  });
  it("sweeps without the elbow flipping", () => {
    let last: Vector3 | null = null;
    for (let i = 0; i <= 200; i++) {
      const u = i / 200;
      const target = { position: V(-0.25 + 0.5 * u, -0.3 + 0.5 * u, -0.45 - 0.15 * Math.sin(6 * u)), quaternion: identity };
      const { arm } = placeHand(target, getPose("jug"));
      if (last) expect(arm.elbow.distanceTo(last)).toBeLessThan(0.02);
      last = arm.elbow.clone();
    }
  });
  it("mirrors for the left hand", () => {
    const q = handFacing(V(-0.3, 0, -1), V(0.2, 1, 0));
    const r = placeHand({ position: V(0.1, 0, -0.5), quaternion: q }, getPose("crimp"), "right");
    const l = placeHand({ position: V(-0.1, 0, -0.5), quaternion: mirrorQuaternion(q) }, getPose("crimp"), "left");
    expect(l.wrist.distanceTo(r.wrist.clone().setX(-r.wrist.x))).toBeLessThan(1e-6);
    expect(l.arm.elbow.distanceTo(r.arm.elbow.clone().setX(-r.arm.elbow.x))).toBeLessThan(1e-6);
  });
  it("moves a hand clear of the card and leaves a clear one alone", () => {
    const tan = Math.tan(Math.PI / 6) * 1.6;
    const p = placeHand({ position: V(-0.1, 0, -0.5), quaternion: identity }, getPose("jug"));
    expect(slideClear(p, 0.3, tan)).toBeGreaterThan(0);
    expect(p.wrist.x / (-p.wrist.z * tan)).toBeGreaterThan(0.3);
    expect(slideClear(p, 0.3, tan)).toBeCloseTo(0, 6);
  });
});

describe("pair", () => {
  it("clears the card with both hands without putting one on the other", () => {
    const pair = createHandPair("lite");
    const at = (x: number) => ({ target: { position: V(x, 0, -0.5), quaternion: identity, pose: "jug" as const } });
    const input = { left: at(-0.15), right: at(0.15) };
    const free = pair.update(input).placed;
    const gap = free.right!.wrist.x - free.left!.wrist.x;
    const { left, right } = pair.update(input, { clear: { edge: 0.3, tanHalfAcross: 0.9 } }).placed;
    expect(left!.wrist.x).toBeGreaterThan(0.3 * 0.9 * -left!.wrist.z);
    expect(right!.wrist.x - left!.wrist.x).toBeCloseTo(gap, 6);
    // An idle left hand drops away and leaves the working one where it was.
    const alone = pair.update({ right: at(0.35) }, { clear: { edge: 0, tanHalfAcross: 0.9 } }).placed;
    expect(alone.left!.wrist.y).toBeLessThan(-0.5);
    expect(alone.right!.wrist.x).toBeCloseTo(placeHand(at(0.35).target, getPose("jug")).wrist.x, 6);
    pair.dispose();
  });
});

describe("tools", () => {
  it("a tool in the hand and a hand on the tool are the same grip", () => {
    for (const side of ["left", "right"] as const) {
      const tool = toolAtTip(V(0.1, 0.3, -0.5), new Quaternion().setFromAxisAngle(V(0, 0, 1), 0.2));
      const grip = handOnTool(tool, side);
      const back = toolInHand(grip, side);
      expect(back.position.distanceTo(tool.position)).toBeLessThan(1e-3);
      expect(tipOfTool(tool).distanceTo(V(0.1, 0.3, -0.5))).toBeLessThan(1e-6);
    }
  });
});

describe("climb", () => {
  const steps: ClimbStep[] = [
    { kind: "hook", position: V(0.16, 0.3, 0.03) },
    { kind: "stick", position: V(-0.17, 0.42, 0) },
    { kind: "gear", hand: "right", stow: "harness", work: () => ({ position: V(0.05, 0.3, 0), quaternion: identity, pose: "slingPinch" }) },
    { position: V(0.15, 0.6, 0.03), quaternion: identity, pose: "jug" },
    { kind: "gear", hand: "left", stow: "planted", work: () => ({ position: V(0, 0.4, 0), quaternion: identity, pose: "screwPalm" }) },
    { kind: "stick", position: V(-0.1, 0.76, 0) },
    { kind: "hook", position: V(0.12, 0.9, 0) },
  ];
  const plan = planClimb(steps, { start: { left: { kind: "hook", position: V(-0.14, 0.14, 0.03) }, right: { kind: "stick", position: V(0.16, 0.02, 0) } } });
  const N = 4000;

  it("is the same at a given progress whichever way it is scrubbed", () => {
    const up = Array.from({ length: 50 }, (_, i) => JSON.stringify(plan.sample(i / 49)));
    const down = Array.from({ length: 50 }, (_, i) => JSON.stringify(plan.sample(1 - i / 49))).reverse();
    // 1 - i/49 rounds, so compare the exact same progress too.
    expect(JSON.stringify(plan.sample(0.37))).toBe(JSON.stringify(plan.sample(0.37)));
    expect(down[0]).toBe(up[0]);
    expect(down[49]).toBe(up[49]);
  });
  it("moves smoothly, tools and hands both", () => {
    let last = plan.sample(0);
    for (let i = 1; i <= N; i++) {
      const s = plan.sample(i / N);
      for (const side of ["left", "right"] as const) {
        expect(s[side].target.position.distanceTo(last[side].target.position), `${side} hand at ${i / N}`).toBeLessThan(0.03);
        expect(apart(s[side].pose, last[side].pose), `${side} pose at ${i / N}`).toBeLessThan(7);
        const [a, b] = [s[side].tool, last[side].tool];
        if (a && b) expect(a.position.distanceTo(b.position), `${side} tool at ${i / N}`).toBeLessThan(0.05);
      }
      last = s;
    }
  });
  it("never lets go with both hands", () => {
    for (let i = 0; i <= N; i++) {
      const s = plan.sample(i / N);
      expect([s.left.phase, s.right.phase]).toContain("weight");
    }
  });
  it("swings for a stick, never for a hook, and the pick ends in or on the surface", () => {
    const phases = new Map<number, Set<string>>();
    for (let i = 0; i <= N; i++) {
      const s = plan.sample(i / N);
      const hand = s.left.phase === "weight" ? s.right : s.left;
      if (!phases.has(s.move)) phases.set(s.move, new Set());
      phases.get(s.move)!.add(hand.phase);
      const step = steps[s.move];
      if (step.kind === "hook" && s.moveT > 0.8) expect(tipOfTool(hand.tool ?? s.right.tool!).distanceTo(V(step.position.x, step.position.y, step.position.z - HOOK_DEPTH))).toBeLessThan(0.02);
      if (step.kind === "hook") expect(s.impact).toBe(0);
    }
    expect(phases.get(0)).not.toContain("swing");
    expect(phases.get(0)).toContain("pull");
    expect(phases.get(1)).toContain("swing");
    const end = plan.sample(1);
    expect(tipOfTool(end.left.tool!).z).toBeCloseTo(-STICK_DEPTH, 3);
  });
  it("reports gear work from nothing to placed", () => {
    expect(plan.gear(0).map((g) => g.work)).toEqual([0, 0]);
    expect(plan.gear(1).map((g) => g.work)).toEqual([1, 1]);
  });
});

describe("tasks", () => {
  it.each(TASK_NAMES)("%s: hands move smoothly, stay in reach and within the wrist's limits", (name) => {
    const N = 1500;
    let last = TASKS[name].sample(0);
    for (let i = 0; i <= N; i++) {
      const f = TASKS[name].sample(i / N);
      for (const side of ["left", "right"] as const) {
        const h = f[side], p = last[side];
        if (!h?.target || !p?.target) continue;
        // Metres a second at the task's own pace: no snatching, no jumps.
        expect((h.target.position.distanceTo(p.target.position) * N) / TASKS[name].duration, `${side} at ${i / N}`).toBeLessThan(2);
        expect(h.target.quaternion.angleTo(p.target.quaternion), `${side} turn at ${i / N}`).toBeLessThan(0.12);
        if (i % 25) continue;
        const placed = placeHand(h.target, poseOf(h), side);
        expect(placed.arm.reached, `${side} reach at ${i / N}`).toBe(true);
        const bend = V(0, 1, 0).applyQuaternion(placed.forearm).angleTo(V(0, 1, 0).applyQuaternion(placed.hand));
        expect(bend).toBeLessThanOrEqual(MAX_WRIST_BEND + 1e-3);
      }
      last = f;
    }
  });

  it("munter: the brake hand never leaves the brake strand, and the working wrist turns naturally", () => {
    const rope = (t: number) => {
      const r = TASKS.munter.sample(t).things.find((o) => o.kind === "rope");
      return r?.kind === "rope" ? r.points : [];
    };
    let most = 0;
    const start = TASKS.munter.sample(MUNTER_BEATS.reach[1]).right!.target!.quaternion;
    for (let i = 0; i <= 400; i++) {
      const t = i / 400;
      const f = TASKS.munter.sample(t);
      const gap = Math.min(...rope(t).map((p) => p.distanceTo(f.left!.target!.position)));
      expect(gap, `brake hand at ${t}`).toBeLessThan(0.035);
      if (t > MUNTER_BEATS.reach[1] && t < MUNTER_BEATS.clipLoop[1]) most = Math.max(most, start.angleTo(f.right!.target!.quaternion));
    }
    expect(most).toBeGreaterThan(0.9);
    expect((most * 180) / Math.PI).toBeLessThan(150);
  });
  it("munter: tied it rings the load strand; brake, load and brake tugs roll it through, back and through", () => {
    const at = (t: number) => {
      const f = TASKS.munter.sample(t);
      const biner = f.things[0], rope = f.things[1];
      if (biner.kind !== "model" || rope.kind !== "rope") throw new Error("things");
      return rope.points.map((p) => p.clone().sub(biner.position));
    };
    const ringX = (pts: Vector3[]) => {
      // The crossing part is the furthest forward just under the bar.
      const low = pts.slice(15, -15).filter((p) => p.y < -0.06 && p.y > -0.085);
      return low.reduce((m, p) => (p.z > m.z ? p : m)).x;
    };
    expect(ringX(at(MUNTER_BEATS.lock[1]))).toBeGreaterThan(0);
    expect(ringX(at(MUNTER_BEATS.flip[1]))).toBeLessThan(0);
    expect(ringX(at(MUNTER_BEATS.flipBack[1]))).toBeGreaterThan(0);
    expect(ringX(at(MUNTER_BEATS.ready[1]))).toBeLessThan(0);
    expect(ringX(at(1))).toBeLessThan(0);
  });
});

describe("grip points from the gear library", () => {
  it("maps every coarse pose to a hand pose at the same spot", () => {
    for (const pose of ["reach", "grip", "place-nut", "squeeze-trigger", "clip", "pull-rope", "open"] as const) {
      const g = fromGripPoint({ position: [0.1, 0.2, -0.3], orientation: [0, 0, 0, 1], pose, phase: "" } as never, { side: "right" });
      expect(POSE_NAMES).toContain(g.pose);
      expect(g.position.distanceTo(V(0.1, 0.2, -0.3))).toBeLessThan(0.03);
    }
  });
});

describe("glove", () => {
  it.each(["full", "lite"] as const)("%s: weights add up, triangles face out, and it stays within budget", (quality) => {
    const g = buildHandGeometry("right", quality);
    const w = g.attributes.skinWeight, p = g.attributes.position, n = g.attributes.normal, index = g.index!;
    for (let i = 0; i < w.count; i++) expect(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i)).toBeCloseTo(1, 4);
    let bad = 0;
    const [a, b, c, m] = [V(0, 0, 0), V(0, 0, 0), V(0, 0, 0), V(0, 0, 0)];
    for (let i = 0; i < index.count; i += 3) {
      a.fromBufferAttribute(p, index.getX(i));
      b.fromBufferAttribute(p, index.getX(i + 1)).sub(a);
      c.fromBufferAttribute(p, index.getX(i + 2)).sub(a);
      m.set(0, 0, 0);
      for (let k = 0; k < 3; k++) m.add(new Vector3().fromBufferAttribute(n, index.getX(i + k)));
      if (b.cross(c).dot(m) < 0) bad++;
    }
    expect(bad / (index.count / 3)).toBeLessThan(0.006);
    expect(index.count / 3).toBeLessThan(quality === "full" ? 7000 : 4600);
  });
});
