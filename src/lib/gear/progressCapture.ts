/**
 * Progress-capture pulley: a small pulley with a toothed cam that lets rope
 * run one way only. Hung from a bolt it holds a falling second in place of the
 * leader, who is climbing on the same rope.
 *
 * FRAME (metres). Sheave axle at the origin, attachment hole above, sheave
 * axis on Z. Rope comes up the -X side (LOAD, under the attachment hole), over
 * the top of the sheave under the cam, and away on the +X side (FREE).
 *
 * WHICH WAY ROUND. Rope pulled towards the load drags the cam's teeth round on
 * to a longer radius, and grips; pulled the other way it lifts the cam and
 * runs. So the LOAD strand must be the second's and the FREE strand the
 * leader's. Threaded the other way it would stop the leader and let the
 * second fall: checkThreading says so.
 *
 * SOURCES. Outline, holes, cam and plate from a maker's own face-on product
 * photos, scaled to a 25 mm sheave; 7 to 11 mm rope is the maker's figure. The
 * maker states that such pulleys are not belay devices and warns that any
 * slack above the device is dangerous; none recommends them for simul-climbing.
 */

import { ExtrudeGeometry, LatheGeometry, Path, Shape, Vector2, type BufferGeometry } from "three";
import { hangerSeat } from "./bolt";
import { carabinerBar, carabinerPoints, carabinerSeat } from "./carabiner";
import { DEG, clamp, easeInOut, lerp, quatAxisAngle, quatRotate, smoothstep, spans, vAdd, vLerp, vSub } from "./math";
import { grip, timelineFrame } from "./timeline";
import type { PlacementFrame, Pose, Vec2, Vec3 } from "./types";

export const PULLEY = {
  sheave: 0.0125, // groove
  flange: 0.0165,
  axle: 0.0044,
  hole: [-0.0172, 0.033] as Vec2,
  holeRadius: 0.0112,
  camPivot: [0.0004, 0.0394] as Vec2,
  catchPin: [-0.0085, 0.0485] as Vec2,
  gap: 0.0125, // between the plates
  plate: 0.0022,
  minRope: 0.007,
  maxRope: 0.011,
  /** How far the teeth sink into the sheath. */
  bite: 0.0006,
} as const;

/** Cam rim about its pivot: radius against angle, piece angle with the arm straight up. */
const CAM = { from: -28 * DEG, to: 64 * DEG, r0: 0.0149, k: 0.345 };
export const camRim = (a: number) => CAM.r0 * Math.exp(CAM.k * (a - CAM.from));

const OUTLINE: readonly Vec2[] = [
  [0, -0.021], [0.012, -0.0172], [0.0195, -0.008], [0.0232, 0.006], [0.0252, 0.024], [0.0262, 0.042],
  [0.023, 0.0492], [0.013, 0.0545], [-0.004, 0.0572], [-0.02, 0.0558], [-0.0315, 0.0492], [-0.0378, 0.038],
  [-0.0372, 0.028], [-0.0305, 0.012], [-0.0225, -0.004], [-0.013, -0.0165],
];

export type RopeEnd = "leader" | "second";
export interface Threading {
  /** Whose strand comes up under the attachment hole. */
  load: RopeEnd;
  free: RopeEnd;
}
export const CORRECT_THREADING: Threading = { load: "second", free: "leader" };

/** Angle of the cam (turn from arm straight up, negative is towards the rope) at which its rim is `reach` below its pivot. */
const camAngleForReach = (reach: number) => -90 * DEG - (CAM.from + Math.log(reach / CAM.r0) / CAM.k);

/** Cam resting on a rope of this diameter. */
export function camAngleOnRope(rope: number, bite: number = PULLEY.bite): number {
  return camAngleForReach(PULLEY.camPivot[1] - PULLEY.sheave - rope + bite);
}

/** Cam held up by its catch. */
export const CAM_LOCKED_OPEN = 0;

/**
 * What the cam does as rope passes under it, worked out from its shape: the
 * rope drags the rim along, which turns the cam, which moves its rim nearer to
 * or further from the sheave. `towards` is the side the rope is moving to.
 */
export function camResponse(towards: "load" | "free", rope = 0.0095): "grips" | "runs" {
  const rest = camAngleOnRope(rope);
  const reach = (turn: number) => camRim(-90 * DEG - turn);
  // Below the pivot, a drag to -X (load) turns the cam clockwise, which is negative.
  const turned = rest + (towards === "load" ? -1 : 1) * 2 * DEG;
  return reach(turned) > reach(rest) ? "grips" : "runs";
}

export type ThreadingCheck = { ok: true } | { ok: false; reason: "same-strand-twice" | "reversed"; holds: RopeEnd | null };

/** Does it hold the second and let the leader go? */
export function checkThreading(t: Threading): ThreadingCheck {
  if (t.load === t.free) return { ok: false, reason: "same-strand-twice", holds: null };
  // The second falling pulls rope towards the second's own strand.
  const pullBy = (who: RopeEnd) => camResponse(t.load === who ? "load" : "free");
  if (pullBy("second") === "grips" && pullBy("leader") === "runs") return { ok: true };
  return { ok: false, reason: "reversed", holds: "leader" };
}

/** Rope centreline: up the load side, over the sheave, and off to the leader. `lift` holds it clear above the sheave. */
export function pulleyRope(rope = 0.0095, load = 0.3, free = 0.26, lift = 0): Vec3[] {
  const r = PULLEY.sheave + rope / 2;
  const out: Vec3[] = [];
  for (let i = 0; i <= 16; i++) out.push([-r, -load * (1 - i / 16) + lift, 0]);
  // Over the top, leaving the sheave part-way down the far side.
  const off = 50 * DEG;
  for (let i = 1; i <= 26; i++) {
    const a = Math.PI - ((Math.PI - off) * i) / 26;
    out.push([r * Math.cos(a), r * Math.sin(a) + lift, 0]);
  }
  // Then its stiffness carries it round in an easy curve, out and up to the leader.
  let [x, y] = [r * Math.cos(off), r * Math.sin(off) + lift];
  let heading = off - Math.PI / 2;
  const step = free / 30;
  for (let i = 0; i < 30; i++) {
    heading = Math.min(84 * DEG, heading + step / 0.045);
    x += step * Math.cos(heading);
    y += step * Math.sin(heading);
    out.push([x, y, 0]);
  }
  return out;
}

const shape = (pts: readonly Vec2[], smooth: boolean) => {
  const s = new Shape();
  const v = pts.map(([x, y]) => new Vector2(x, y));
  s.moveTo(v[0].x, v[0].y);
  if (smooth) s.splineThru([...v.slice(1), v[0]]);
  else v.slice(1).forEach((p) => s.lineTo(p.x, p.y));
  return s;
};
const hole = (x: number, y: number, r: number) => new Path().absarc(x, y, r, 0, Math.PI * 2, true);

/** One side plate, middle of its thickness at z = 0. The swinging one has the slot for the cam's pin. */
export function buildPulleyPlate(swing: boolean): BufferGeometry {
  const s = shape(OUTLINE, true);
  s.holes.push(hole(PULLEY.hole[0], PULLEY.hole[1], PULLEY.holeRadius));
  if (swing) {
    const [px, py] = PULLEY.camPivot;
    const slot = new Path();
    slot.absarc(px, py, 0.0026, Math.PI * 0.4, Math.PI * 1.5, false);
    slot.lineTo(px + 0.018, py - 0.0055);
    slot.absarc(px + 0.0185, py - 0.0026, 0.0029, -Math.PI / 2, Math.PI / 2, false);
    slot.closePath();
    s.holes.push(slot);
  }
  return new ExtrudeGeometry(s, { depth: PULLEY.plate, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, -PULLEY.plate / 2);
}

export function buildSheave(): BufferGeometry {
  const { sheave, flange, axle, gap } = PULLEY;
  const h = gap / 2 - 0.0006;
  const groove = Array.from({ length: 13 }, (_, i) => {
    const t = i / 6 - 1;
    return new Vector2(sheave + (flange - sheave) * (1 - Math.sqrt(1 - (t * 0.98) ** 2)), t * h * 0.94);
  });
  return new LatheGeometry([new Vector2(axle, -h), new Vector2(flange, -h), ...groove, new Vector2(flange, h), new Vector2(axle, h), new Vector2(axle, -h)], 36).rotateX(Math.PI / 2);
}

/** Cam about its own pivot, arm straight up: hub, crescent and teeth. */
export function buildCam(): BufferGeometry {
  const teeth = 9;
  const rim: Vec2[] = [];
  for (let i = 0; i <= teeth * 2; i++) {
    const a = lerp(CAM.from, CAM.to, i / (teeth * 2));
    // Points lean the way that catches rope moving to the load.
    const r = camRim(a) - (i % 2 ? 0.0021 : 0);
    rim.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  const hub: Vec2[] = Array.from({ length: 12 }, (_, i) => {
    const a = 105 * DEG + (i / 11) * 195 * DEG;
    return [0.0062 * Math.cos(a), 0.0062 * Math.sin(a)];
  });
  const back: Vec2[] = [[0.0085, 0.0195], [0.0072, 0.0125], [0.0042, 0.0072]];
  return new ExtrudeGeometry(shape([...rim, ...back, ...hub], false), { depth: 0.0076, bevelEnabled: false }).translate(0, 0, -0.0038);
}

export type PulleyPhase = "open" | "rope" | "close" | "clip" | "lock" | "release" | "run";
export const PULLEY_PHASES = spans<PulleyPhase>([["open", 1.5], ["rope", 2], ["close", 1.5], ["clip", 5], ["lock", 1], ["release", 1], ["run", 5]]);

export interface PulleyState {
  /** Pulley frame in the placement frame of the bolt. */
  pulley: Pose;
  carabiner: Pose;
  gateOpen: number;
  locked: number;
  /** Swing of the side plate, radians: 0 closed. */
  plate: number;
  /** Turn of the cam, radians. */
  cam: number;
  /** Turn of the sheave, radians. */
  sheave: number;
  /** Rope centreline, pulley frame: the second's end first, the leader's last. */
  rope: Vec3[];
  /** Metres run through towards the leader. */
  run: number;
  threading: ThreadingCheck;
}

const LOCKER = "offset-d" as const;
/** Load side towards the rock, so that the leader's strand runs out clear of it. */
const TURNED = quatAxisAngle([0, 1, 0], -90 * DEG);

/** Locker on the hanger, or on whatever it bears on at `seat`, wide end up, and the pulley in its narrow end; the rope runs in the plane square to the rock. */
export function pulleyHang(seat: Vec3 = hangerSeat(0)): { carabiner: Pose; pulley: Pose; toHole: number; toEye: number } {
  const flip = quatAxisAngle([1, 0, 0], Math.PI);
  const bearing = carabinerSeat(LOCKER, "wide", 0);
  const position = vSub(seat, quatRotate(flip, bearing));
  const bar = vAdd(position, quatRotate(flip, carabinerBar(LOCKER, "narrow").centre));
  // The hole rests on the bar, which it is wider than.
  const drop = PULLEY.holeRadius - carabinerPoints(LOCKER).rodRadius - 0.0002;
  const inHole = quatRotate(TURNED, [PULLEY.hole[0], PULLEY.hole[1], 0]);
  const nose = vAdd(position, quatRotate(flip, carabinerPoints(LOCKER).nose));
  return {
    carabiner: { position, orientation: flip },
    pulley: { position: vSub([bar[0], bar[1] - drop, bar[2]], inHole), orientation: TURNED },
    /** How far to raise the locker for its nose to meet the pulley's hole, and the hanger's eye. */
    toHole: bar[1] - drop - nose[1],
    toEye: seat[1] + 0.006 - nose[1],
  };
}

/** Where the clipping is, once the locker is in the pulley: a third of it is over. */
export const clipping = (t: number, fitted: boolean): number => (fitted ? lerp(0.35, 1, t) : t);

/**
 * Open the side plate with the cam held up, lay the rope in, close it, clip
 * locker and pulley to the bolt or sling, lock the gate, let the cam down on to the
 * rope, and climb: rope runs to the leader and the sheave turns.
 *
 * The rope has to go in BEFORE the locker: the carabiner passes through both
 * plates, so once clipped the pulley cannot be opened, or come open.
 */
export function pulleyPlacement(progress: number, opts: { rope?: number; threading?: Threading; run?: number; /** Where the locker bears: the hanger if left out, or the bottom of a sling. */ seat?: Vec3; /** The locker is in the pulley already, as when both hung from the harness: clipping starts with it. */ fitted?: boolean } = {}): PlacementFrame<PulleyPhase, PulleyState> {
  const { rope = 0.0095, threading = CORRECT_THREADING, run: distance = 0.6, fitted = false } = opts;
  const hang = pulleyHang(opts.seat);
  const check = checkThreading(threading);
  return timelineFrame<PulleyPhase, PulleyState>(PULLEY_PHASES, progress, (at) => {
    const open = easeInOut(at("open")), laid = easeInOut(at("rope")), close = easeInOut(at("close")), lock = easeInOut(at("lock")), release = easeInOut(at("release"));
    // Threaded the wrong way round the rope cannot run to the leader.
    const run = check.ok ? easeInOut(at("run")) * distance : 0;
    // The locker goes nose first through the hole in both plates, then the two together through the hanger, and hang.
    const part = (from: number, to: number) => easeInOut(clamp((clipping(at("clip"), fitted) - from) / (to - from)));
    const [on, drop, carry, through, settle] = [part(0, 0.25), part(0.25, 0.35), part(0.35, 0.65), part(0.65, 0.9), part(0.9, 1)];
    const aside = (x: number, y: number): Vec3 => [-0.07 * (1 - x), y, 0];
    const held: Vec3 = [0.02, -0.05, 0.13], atEye = aside(0, hang.toEye);
    const away = carry < 1 ? vLerp(held, atEye, carry) : aside(through, hang.toEye * (1 - settle));
    const pulley: Pose = { ...hang.pulley, position: vAdd(hang.pulley.position, away) };
    const carabiner: Pose = { ...hang.carabiner, position: vAdd(vAdd(hang.carabiner.position, away), aside(on, hang.toHole * (1 - drop))) };
    // The rope lifts the cam a hair as it runs.
    const running = at("run") > 0 && at("run") < 1 ? 1 : 0;
    const cam = lerp(CAM_LOCKED_OPEN, camAngleOnRope(rope, PULLEY.bite * (1 - 0.6 * running)), release);
    // Laid in from the open side, over the flange.
    const side = (1 - laid) * 0.05;
    const path = pulleyRope(rope, 0.3, 0.26, 0).map((p): Vec3 => [p[0], p[1] + 0.02 * Math.sin(Math.PI * laid), p[2] + side]);
    if (threading.load === "leader") path.reverse();
    const at3 = (p: Vec3) => vAdd(pulley.position, quatRotate(pulley.orientation, p));
    const [hx, hy] = PULLEY.hole;
    const plate = 150 * DEG * open * (1 - close);
    const plateTip: Vec3 = [hx * Math.cos(plate) - hy * Math.sin(plate), hx * Math.sin(plate) + hy * Math.cos(plate), PULLEY.gap / 2];
    // Open while the plate or the hanger is going past the gate.
    const pass = (t: number) => smoothstep(0.25, 0.5, t) * (1 - smoothstep(0.85, 1, t));
    const clipped = at("clip") >= 1;
    return {
      state: {
        pulley,
        carabiner,
        gateOpen: Math.max(pass(on), pass(through)),
        locked: lock,
        plate,
        cam,
        // Rope going to +X over the top turns the sheave clockwise.
        sheave: -run / (PULLEY.sheave + rope / 2),
        rope: path,
        run,
        threading: check,
      },
      left: clipped || fitted ? null : grip(at3([0.012, 0.02, -PULLEY.gap / 2]), [-1, 0, 0], [0, 1, 0], "grip"),
      right:
        release >= 1
          ? null
          : at("rope") > 0 && at("rope") < 1
            ? grip(at3(path[30]), [-1, 0, 0], [0, 0, -1], "grip")
            : (at("clip") > 0 || fitted) && !clipped
              ? grip(carabiner.position, [-1, 0, 0], [0, 1, 0], "clip")
              : clipped
                ? grip(at("lock") < 1 ? vAdd(carabiner.position, [0.024, 0.008, 0]) : at3([PULLEY.camPivot[0] + 0.012, PULLEY.camPivot[1], PULLEY.gap / 2]), [-1, 0, 0], [0, 1, 0], "grip")
                : grip(at3(plateTip), [-1, 0, 0], [0, 1, 0], "grip"),
    };
  });
}
