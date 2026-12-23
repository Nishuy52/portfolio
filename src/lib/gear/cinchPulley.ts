/**
 * Progress capture on a waisted boulder: a sling girth-hitched round the waist
 * and drawn tight, with the pulley on its locker hanging from it. The boulder
 * holds the sling by its shape (see cinch), so neither the second's fall nor
 * the leader climbing past can pull it off.
 *
 * THE HITCH. The sling goes round the rock doubled. One end, the eye, stays in
 * front; the other, the tail, comes round to meet it, goes through and hangs
 * down over the eye's lower strand. Weight on the tail draws the loop shut.
 *
 * METHOD. The doubled sling slides along one track: in from the climber, round
 * the rock from right to left, through the eye and down. Whatever the loop
 * around the rock gives up goes into the tail, so the sling keeps its length.
 *
 * Same frame as the horn: origin at the sling line, the hitch in front (+Z).
 */

import { carabinerPoints } from "./carabiner";
import { CINCH_LIFT, cinchHold, RIDGE_BOULDER, waistedBoulder, type CinchHold } from "./cinch";
import { narrowWrap } from "./draw";
import type { Horn } from "./horn";
import { bisect, clamp, easeInOut, lerp, smoothstep, spans, vAdd, vCross, vDot, vLerp, vNorm, vScale, vSub } from "./math";
import { PULLEY_PHASES, pulleyPlacement, type PulleyPhase, type PulleyState, type Threading } from "./progressCapture";
import { WEBBING } from "./sling";
import { lengths } from "./taut";
import { grip, timelineFrame } from "./timeline";
import type { PhaseSpan, PlacementFrame, Vec2, Vec3 } from "./types";
import { convexHull, growOutline, wrapOutline } from "./wrap";

export const CINCH_BOULDER: Horn = waistedBoulder(RIDGE_BOULDER);
export const CINCH_SLINGS = [0.6, 1.2, 1.8, 2.4] as const;

const STRIP = WEBBING.dyneema;
/** The two strands lie edge to edge round the rock: half the distance between them. */
const PAIR = STRIP.a + 0.0004;
const BAR_R = narrowWrap(STRIP);
/** The eye round the tail: how far past the hitch it reaches, how far it stands open and how far off the rock. */
const EYE = { past: 0.009, open: 0.0118, over: 0.0036 };
/** How far the weight draws the hitch down below the waist. */
const DIP = 0.012;
/** The tail from the hitch down to the locker: long enough for the gate, short enough for nothing to swing. */
const TAIL = { least: 0.05, most: 0.7 };
/** How far short of the eye the tail's end is when it has come all the way round. */
const SHORT = 0.022;

const UP: Vec3 = [0, 1, 0];
const mix = (a: Vec3, b: Vec3, t: number) => vNorm(vLerp(a, b, t));

/** Path of the tail through the eye, from the hitch: across, up, off the rock. */
const THROUGH: readonly Vec3[] = [[0, 0, 0], [0.004, -0.0005, 0.0025], [0.0075, -0.004, 0.0068], [0.0085, -0.011, 0.009], [0.0075, -0.021, 0.0088], [0.005, -0.034, 0.0075]];
const THROUGH_AT = lengths(THROUGH);
const THROUGH_LENGTH = THROUGH_AT.at(-1)!;

interface Track {
  /** Round the rock, hitch to hitch. */
  loop: number;
  /** Middle of the doubled sling, and which way is off the rock, at `s` from the hitch round to the hitch and on down the tail. */
  at(s: number): { p: Vec3; out: Vec3 };
}

/** The sling's way round the rock, standing `open` off it. */
function track(boulder: Horn, open: number): Track {
  const outline = growOutline(convexHull(boulder.outline), CINCH_LIFT + open);
  const front = Math.max(...outline.map((p) => p[1]));
  const opening = (z: number) => {
    const { points } = wrapOutline(outline, [0, z]);
    const [a, b] = [points[0], points[points.length - 1]].map((p) => vNorm([p[0], 0, p[1] - z]));
    return Math.acos(clamp(vDot(a, b), -1, 1));
  };
  // The strands pull evenly on the hitch at 120 degrees to one another and to the tail.
  const z = bisect((d) => (2 * Math.PI) / 3 - opening(front + d), 0.0005, 0.3, 24);
  const hitch: Vec3 = [0, -DIP, front + z];
  const { points, normals } = wrapOutline(outline, [0, hitch[2]], [0, hitch[2]], 0.004);
  const solid = (p: Vec2): Vec3 => [p[0], 0, p[1]];
  // To the right first, round the back, and in from the left.
  const right = points[0][0] > 0;
  const order = points.map((_, i) => (right ? i : points.length - 1 - i));
  const line = [hitch, ...order.map((i) => solid(points[i])), hitch];
  const outs: Vec3[] = [[0, 0, 1], ...order.map((i) => solid(normals[i])), [0, 0, 1]];
  const s = lengths(line);
  const loop = s[s.length - 1];
  return {
    loop,
    at(d) {
      if (d < 0) {
        // In from the climber, on a curve that runs into the loop.
        const R = 0.14, a = Math.min(-d / R, Math.PI / 2), rest = -d - a * R;
        const sag = 0.35 * Math.max(0, -d - 0.02);
        return { p: vAdd(hitch, [-R * Math.sin(a), -sag, R * (1 - Math.cos(a)) + rest]), out: [Math.sin(a), 0, Math.cos(a)] };
      }
      if (d > loop) {
        const t = d - loop;
        if (t >= THROUGH_LENGTH) return { p: vAdd(hitch, vAdd(THROUGH[THROUGH.length - 1], [0, THROUGH_LENGTH - t, 0])), out: [0, 0, 1] };
        let k = 1;
        while (THROUGH_AT[k] < t) k++;
        return { p: vAdd(hitch, vLerp(THROUGH[k - 1], THROUGH[k], (t - THROUGH_AT[k - 1]) / (THROUGH_AT[k] - THROUGH_AT[k - 1]))), out: [0, 0, 1] };
      }
      let lo = 0, hi = s.length - 1;
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (s[m] <= d) lo = m;
        else hi = m;
      }
      const t = (d - s[lo]) / (s[hi] - s[lo] || 1);
      return { p: vLerp(line[lo], line[hi], t), out: mix(outs[lo], outs[hi], t) };
    },
  };
}

interface Laid {
  points: Vec3[];
  across: Vec3[];
  length: number;
  /** Middle of the bend at the tail's end: where the locker's bar goes. */
  bar: Vec3;
  /** Middle of the eye's bend. */
  eye: Vec3;
}

const ENDS = 13;

/** The closed sling lying on the track from the eye at `from` to the tail's end at `to`. */
function lay(way: Track, from: number, to: number, fine: number): Laid {
  // Close together through the hitch and at the ends, wider round the back.
  const a = from + 0.06, b = to - fine;
  const spots = [
    ...Array.from({ length: 24 }, (_, i) => lerp(from, a, i / 24)),
    ...Array.from({ length: 110 }, (_, i) => lerp(a, b, i / 110)),
    ...Array.from({ length: 101 }, (_, i) => lerp(b, to, i / 100)),
  ];
  // Only an eye that has reached the hitch is opened round the tail.
  const round = smoothstep(-0.12, -EYE.past, from);
  const side = spots.map((s) => {
    const { p, out } = way.at(s);
    const d = s - from;
    const eye = round * (1 - smoothstep(0.018, 0.046, d));
    // Edge to edge round the rock; face to face, across the locker's bar, down the tail.
    const turn = smoothstep(way.loop - 0.006, way.loop + 0.016, s);
    const apart = mix(UP, out, turn);
    const end = smoothstep(0.03, 0.004, to - s);
    const down = turn > 0 ? lerp(PAIR, STRIP.b + 0.0001, smoothstep(way.loop - 0.012, way.loop + 0.01, s)) : PAIR;
    return {
      p: vAdd(p, vScale(out, EYE.over * eye)),
      out,
      apart,
      half: lerp(lerp(down, BAR_R, end * turn), EYE.open, eye),
      across: turn < 1 ? mix(UP, [1, 0, 0], turn) : ([1, 0, 0] as Vec3),
    };
  });
  const strand = (k: 1 | -1) => side.map((q) => vAdd(q.p, vScale(q.apart, k * q.half)));
  /** Half a turn from one strand to the other, going on past the end by `reach`. */
  const bend = (q: (typeof side)[number], along: Vec3, reach: number, k: 1 | -1) =>
    Array.from({ length: ENDS }, (_, i): Vec3 => {
      const t = (Math.PI * (i + 1)) / (ENDS + 1);
      return vAdd(q.p, vAdd(vScale(q.apart, k * q.half * Math.cos(t)), vScale(along, reach * Math.sin(t))));
    });
  const first = side[0], last = side[side.length - 1];
  const before = vNorm(vSub(side[side.length - 1].p, side[side.length - 3].p)), after = vNorm(vSub(side[0].p, side[1].p));
  const points = [...strand(1), ...bend(last, before, last.half, 1), ...strand(-1).reverse(), ...bend(first, after, lerp(first.half, 0.005, round), -1)];
  const n = points.length;
  const width = (q: (typeof side)[number], i: number, flat: Vec3, soft: number) => {
    const t = Math.sin((Math.PI * (i + 1)) / (ENDS + 1));
    return mix(q.across, flat, t * soft);
  };
  const raw = [
    ...side.map((q) => q.across),
    // A loose end stands on edge to turn; round a bar it lies flat.
    ...Array.from({ length: ENDS }, (_, i) => width(last, i, last.out, Math.abs(vDot(last.across, UP)))),
    ...[...side].reverse().map((q) => q.across),
    // The eye lies flat over the tail.
    ...Array.from({ length: ENDS }, (_, i) => width(first, i, mix(first.out, after, round), 1)),
  ];
  const across = raw.map((w, i) => {
    const d = vNorm(vSub(points[(i + 1) % n], points[(i + n - 1) % n]));
    const flat = vSub(w, vScale(d, vDot(w, d)));
    return Math.hypot(...flat) > 0.05 ? vNorm(flat) : vNorm(vCross(d, side[0].out));
  });
  return { points, across, length: lengths([...points, points[0]]).at(-1)!, bar: last.p, eye: first.p };
}

export type CinchFit =
  | { fits: true; sling: number; /** Hitch to locker, once cinched. */ tail: number; hold: CinchHold }
  | { fits: false; reason: "slides-off" | "too-big" | "too-small"; hold: CinchHold };

const FINE = (tail: number) => 0.05 + tail;

/** Where the tail's end comes to, with the eye at the hitch and the loop `open` off the rock. */
function tailEnd(boulder: Horn, sling: number, open: number, fine: number): { way: Track; to: number } {
  const way = track(boulder, open);
  let to = sling - EYE.past;
  for (let i = 0; i < 12; i++) to += (2 * sling - lay(way, -EYE.past, to, fine).length) / 2;
  return { way, to };
}

const fits = new WeakMap<Horn, Map<string, CinchFit & { slack?: number }>>();

/** The shortest sling that girth-hitches round the waist and leaves a usable tail, if the shape holds it at all. */
export function fitCinch(boulder: Horn, slings: readonly number[] = CINCH_SLINGS): CinchFit & { slack?: number } {
  let known = fits.get(boulder);
  if (!known) fits.set(boulder, (known = new Map()));
  const key = slings.join();
  const hit = known.get(key);
  if (hit) return hit;
  const hold = cinchHold(boulder);
  const solve = (): CinchFit & { slack?: number } => {
    if (!hold.holds) return { fits: false, reason: "slides-off", hold };
    const loop = track(boulder, 0).loop;
    let short = false;
    for (const sling of [...slings].sort((a, b) => a - b)) {
      if (sling - loop < TAIL.least) {
        short = true;
        continue;
      }
      const { to } = tailEnd(boulder, sling, 0, FINE(sling - loop));
      const tail = to - loop;
      if (tail < TAIL.least) short = true;
      else if (tail <= TAIL.most) {
        // Loose enough that the tail's end only just comes round to the eye.
        const slack = bisect((o) => {
          const { way, to: end } = tailEnd(boulder, sling, o, FINE(tail));
          return way.loop - SHORT - end;
        }, 0, tail / 4, 20);
        return { fits: true, sling, tail, hold, slack };
      }
    }
    return { fits: false, reason: short ? "too-big" : "too-small", hold };
  };
  const fit = solve();
  known.set(key, fit);
  return fit;
}

export type CinchPhase = "pass" | "girth" | "cinch";
export type CinchPulleyPhase = CinchPhase | PulleyPhase;
export const CINCH_PHASES = spans<CinchPhase>([["pass", 4], ["girth", 2.5], ["cinch", 3]]);
/** Share of the time spent on the sling. */
const SLINGING = 0.4;
export const CINCH_PULLEY_PHASES: readonly PhaseSpan<CinchPulleyPhase>[] = [
  ...CINCH_PHASES.map((p) => ({ name: p.name, start: p.start * SLINGING, end: p.end * SLINGING })),
  ...PULLEY_PHASES.map((p) => ({ name: p.name, start: SLINGING + p.start * (1 - SLINGING), end: SLINGING + p.end * (1 - SLINGING) })),
];

export interface CinchState {
  /** False if the shape does not hold a sling, or none fits: then nothing is drawn. */
  fit: CinchFit;
  /** Sling centreline, closed, one length throughout, and which way its width lies. */
  sling: Vec3[];
  slingAcross: Vec3[];
  /** How far the loop stands off the rock, in metres: 0 once cinched. */
  slack: number;
}

/** Pass the sling round the waist, put its end through the eye, and draw it tight. */
export function cinchPlacement(progress: number, opts: { boulder?: Horn; sling?: number } = {}): PlacementFrame<CinchPhase, CinchState> {
  const { boulder = CINCH_BOULDER, sling } = opts;
  const { slack: loosest, ...fit } = fitCinch(boulder, sling ? [sling] : CINCH_SLINGS);
  return timelineFrame<CinchPhase, CinchState>(CINCH_PHASES, progress, (at) => {
    if (!fit.fits) return { state: { fit, sling: [], slingAcross: [], slack: 0 } };
    const pass = easeInOut(at("pass")), girth = easeInOut(at("girth")), cinch = easeInOut(at("cinch"));
    const fine = FINE(fit.tail);
    const open = loosest! * lerp(lerp(1, 0.55, girth), 0, cinch);
    let laid: Laid;
    if (pass < 1) {
      const way = track(boulder, open);
      const to = lerp(0.05, way.loop - SHORT, pass);
      let from = to - fit.sling;
      for (let i = 0; i < 5; i++) from += (lay(way, from, to, fine).length - 2 * fit.sling) / 2;
      laid = lay(way, from, to, fine);
    } else {
      const { way, to } = tailEnd(boulder, fit.sling, open, fine);
      laid = lay(way, -EYE.past, to, fine);
    }
    const p = at("pass");
    const eye = (s: 1 | -1) => grip(laid.eye, [s, 0, -0.3], [0, 1, 0], "grip");
    const end = (s: 1 | -1, pose: "grip" | "pull-rope" = "grip") => grip(laid.bar, [s, 0, 0], pose === "grip" ? [0, 0, -1] : [0, -1, 0], pose);
    // The right hand takes the end in behind the rock; the left reaches round and brings it out.
    const passing = p < 0.42 ? { right: end(-1), left: eye(1) } : p < 0.52 ? { right: eye(-1), left: null } : { right: eye(-1), left: end(1) };
    return {
      state: { fit, sling: laid.points, slingAcross: laid.across, slack: open },
      ...(p < 1
        ? passing
        : at("girth") < 1
          ? { right: eye(-1), left: end(1) }
          : // One hand holds the eye against the rock while the other draws the tail down.
            { right: end(-1, "pull-rope"), left: at("cinch") < 1 ? eye(1) : null }),
    };
  });
}

/** Where the locker's wide end bears in the cinched sling, for pulleyHang and pulleyPlacement; null if it does not fit. */
export function cinchSeat(boulder: Horn = CINCH_BOULDER, sling?: number): Vec3 | null {
  const fit = fitCinch(boulder, sling ? [sling] : CINCH_SLINGS);
  if (!fit.fits) return null;
  const { way, to } = tailEnd(boulder, fit.sling, 0, FINE(fit.tail));
  return vSub(way.at(to).p, [0, carabinerPoints("offset-d").rodRadius, 0]);
}

export interface CinchPulleyState {
  sling: CinchState;
  /** Null until the sling is cinched, and for good if it does not fit. */
  pulley: PulleyState | null;
}

/** Cinch the sling round the waist, then rig the pulley on it as on a bolt. */
export function cinchPulleyPlacement(
  progress: number,
  opts: { boulder?: Horn; sling?: number; rope?: number; threading?: Threading; run?: number } = {},
): PlacementFrame<CinchPulleyPhase, CinchPulleyState> {
  const { boulder = CINCH_BOULDER, sling, ...pulleyOpts } = opts;
  const p = clamp(progress);
  const seat = cinchSeat(boulder, sling);
  const first = cinchPlacement(p / SLINGING, { boulder, sling });
  if (p < SLINGING || !seat) return { ...first, progress: p, state: { sling: first.state, pulley: null } };
  const f = pulleyPlacement((p - SLINGING) / (1 - SLINGING), { ...pulleyOpts, seat });
  return { ...f, progress: p, state: { sling: first.state, pulley: f.state } };
}
