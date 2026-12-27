/** The ridge is gained: a sling cinched round the waisted boulder, the progress capture on it, and the rope drawn through along the crest. */

import { CINCH_PULLEY_PHASES, cinchPulleyPlacement, type CinchPulleyPhase } from "@/lib/gear/cinchPulley";
import { easeInOut, lerp, quatAxisAngle, quatFromBasis, quatRotate, smoothstep, vAdd, vCross, vDist, vNorm, vScale, vSub } from "@/lib/gear/math";
import { sewnOverlap } from "@/lib/gear/sling";
import { grip } from "@/lib/gear/timeline";
import { swingTowards } from "@/lib/gear/ridgeRope";
import type { GripPoint, Pose, Vec3 } from "@/lib/gear/types";
import { journeyAt } from "@/lib/scene/journey";
import { captureBoulder, getRidge } from "@/lib/scene/placements";
import { frameAt, type ItemState, type Moment, type Stop } from "../model";
import { along, bring, falling, finished, hipOf, moved, movedGrips, onTheRope, phasesOf, throughPulley, turningTo } from "./common";
import { LAYOUT, RANGES, eyeAt } from "./eyes";
import { lattice } from "./palms";

/** The crest under the sling: worked out afresh each time it takes most of the time there is. */
const crest = lattice((x, z) => getRidge().heightAt(x, z), 0.01);

const { at: phases, table } = phasesOf<Exclude<CinchPulleyPhase, "open" | "rope" | "close"> | "bring" | "fetch">([
  ["bring", 3.3], ["pass", 4.6], ["girth", 2.9], ["cinch", 3], ["fetch", 3.1], ["clip", 4], ["lock", 1.2], ["release", 3], ["draw", 3.8], ["run", 4.7],
]);

/** Where the hand pulls on the second's strand, from where it leaves the wheel, to see that it holds, metres. */
const PULLS = 0.12;
/** Which way it pulls: down, this much towards the second, and this much out from the rock. */
const TOWARDS = 0.3, OUT = 0.3;
/** What there is of that pull when the hand takes hold, and when it lets go: limp, the strand is too near the boulder to get a glove round. */
const TAKEN = 0.36, LET = 0.2;
/** Points of the pulley's rope before the wheel, and the second's strand put in their place: spacing, metres, and how flat it falls away below the hand. */
const BEFORE = 40, STEPS = Array.from({ length: 80 }, () => 0.01), FALLS = { bend: 0.035, heavy: 0.3 };

/** Where the eye is by then: over the boulder, not where the climber stands when it is done. */
function leaning(progress: number): Vec3 {
  const { from, to } = RANGES.find((r) => r.id === "simul-ridge")!;
  return journeyAt(from + (to - from) * progress, LAYOUT).eye;
}

/** How far off from the eye a hand still takes hold, metres. */
const FURTHEST = 0.85;

/** Rope drawn by the rig either side of the pulley, metres. */
const SECOND = 0.7, LEADER = 0.34;

/** A straight rod between two points, as a pose of one that lies along +Y from the origin. */
function rodPose(from: Vec3, to: Vec3): Pose {
  const y = vNorm(vSub(to, from)), x = vNorm(vCross(y, Math.abs(y[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  return { position: from, orientation: quatFromBasis(x, y, vCross(x, y)) };
}

export function ridgeCapture(): Stop {
  const { shape, position, turn, line } = captureBoulder();
  const rock = frameAt(position, quatAxisAngle([0, 1, 0], turn));
  const { eye, yaw } = eyeAt("simul-ridge");
  const hip = hipOf(eye, yaw);
  const sewnOf = ({ sling, slingAcross, sewn }: { sling: readonly Vec3[]; slingAcross: readonly Vec3[]; sewn: number }) => sewnOverlap(sling, slingAcross, sewn);
  const [a, b] = sewnOf(cinchPulleyPlacement(1, { boulder: shape, line }).state.sling).rows[0];
  const level = (v: Vec3) => vNorm([v[0], 0, v[2]]);
  const { fit } = cinchPulleyPlacement(1, { boulder: shape, line }).state.sling, bearing = fit.fits ? fit.bearing : 0;
  const tugged = vNorm(vAdd([0, -1, 0], vAdd(vScale(level(line.from), TOWARDS), vScale([Math.sin(bearing), 0, Math.cos(bearing)], OUT))));
  const second = rock.point(line.from);
  const ground = (p: Vec3) => {
    const q = rock.point(p);
    return crest(q[0], q[2]) - rock.pose.position[1];
  };
  // The other hand steadies the end of the sling while the locker goes in.
  const bar = cinchPulleyPlacement(CINCH_PULLEY_PHASES.find((p) => p.name === "clip")!.end, { boulder: shape, line, fitted: true }).state.pulley!.carabiner.position;
  // The rope runs through the pulley on the harness from the start, as it does the moment that comes up.
  let onHarness: Pick<Moment, "ropeIn" | "ropeOut"> | undefined;
  const harness = () => {
    if (!onHarness) {
      const { ropeIn, ropeOut } = at(table.find((p) => p.name === "fetch")!.start + 1e-6);
      onHarness = { ropeIn, ropeOut };
    }
    return onHarness;
  };
  const at = (progress: number): Moment => {
    const on = phases(progress);
    // It hangs limp but for the hand that pulls on the second's strand, to see that it holds, and lets it back down.
    const pull = lerp(lerp(TAKEN * easeInOut(on("release")), 1, easeInOut(on("draw") / 0.35)), LET, easeInOut((on("draw") - 0.6) / 0.4)) * (1 - easeInOut(on("run") / 0.3));
    const f = cinchPulleyPlacement(along(CINCH_PULLEY_PHASES, onTheRope(on, on("cinch") >= 1)), { boulder: shape, line, tug: { way: tugged, by: pull }, fitted: true, ground });
    const { sling, pulley } = f.state;
    const sewn = sewnOf(sling);
    const m: Moment = {
      items: { ...Object.fromEntries(sewn.rows.map(([p, q], i): [string, ItemState] => [`stitch${i}`, { pose: rock.place(rodPose(p, q)) }])), pulley: null, locker: null },
      strands: {
        sling: { points: sling.sling.map(rock.point), across: sling.slingAcross.map(rock.turn) },
        overlap: { points: sewn.ply.map(rock.point), across: sewn.across.map(rock.turn) },
        rope: null,
      },
      grips: rock.grips(f.grips),
      ropeIn: null,
      ropeOut: null,
    };
    // The end that goes round behind is passed on: nobody reaches after it past the boulder.
    if (m.grips.left && on("pass") < 1 && vDist(m.grips.left.position, leaning(progress)) > FURTHEST) m.grips = m.grips.right ? { right: m.grips.right } : {};
    if (on("bring") < 1) return { ...moved(m, vAdd(bring(hip, rock.point([0, 0, 0.3]), on("bring")), [0, 0.12 * Math.sin(Math.PI * easeInOut(on("bring"))), 0])), ...harness() };
    if (!pulley || on("fetch") <= 0) return { ...m, ...harness() };
    // The pulley is on the rope already: it comes up from the harness by its own locker.
    const body = rock.place(pulley.pulley), locker = rock.place(pulley.carabiner);
    const off = bring(hip, body.position, on("fetch"));
    const inPulley = (q: Vec3) => rock.point(vAdd(pulley.pulley.position, quatRotate(pulley.pulley.orientation, q)));
    const path = pulley.rope.map(inPulley), axis = quatRotate(body.orientation, [0, -1, 0]);
    // The second's strand: straight on from the wheel to where the hand pulls, slack from there. In the hands, before, it only hangs.
    const free = on("release") >= 1, taut = swingTowards([0, -1, 0], axis, smoothstep(0.75, 1, on("release"))), strand = turningTo(path[BEFORE], axis, STEPS, (q, d) => (d < PULLS + 0.03 ? taut : falling(q, second, FALLS.heavy)), FALLS.bend);
    const more = strand.length - BEFORE;
    const rope = throughPulley([...strand.reverse(), ...path.slice(BEFORE)], 53 + more, 66 + more, SECOND, LEADER, 120, hip).map((q) => vAdd(q, off));
    // Let down by the hand on the device; then that goes to the second's strand.
    const pulling = free && on("draw") < 1;
    const held: { left?: GripPoint; right?: GripPoint } = pulling ? { right: { ...grip(vAdd(path[BEFORE], vScale(axis, PULLS)), vNorm(vSub(rock.pose.position, eye)), axis, "pull-rope"), phase: "pull to test" } } : m.grips;
    if (on("fetch") >= 1 && on("clip") < 1) {
      const end = sling.sling.reduce((p, q) => (vDist(q, bar) < vDist(p, bar) ? q : p));
      held.left = { ...grip(vSub(rock.point(end), off), vNorm(vSub(rock.pose.position, eye)), [0, 1, 0], "grip"), phase: "hold the sling" };
    }
    return {
      items: {
        ...m.items,
        pulley: { pose: { ...body, position: vAdd(body.position, off) }, params: [pulley.plate, pulley.sheave, pulley.cam] },
        locker: { pose: { ...locker, position: vAdd(locker.position, off) }, params: [pulley.gateOpen, pulley.locked] },
      },
      strands: { ...m.strands, rope: { points: rope, slide: -pulley.run } },
      grips: movedGrips(held, off),
      ropeIn: rope[0],
      ropeOut: rope[rope.length - 1],
    };
  };
  return finished({
    id: "simul-ridge",
    origin: position,
    items: {
      pulley: { kind: "pulley" },
      locker: { kind: "carabiner", biner: "offset-d", gate: "screwgate" },
      ...Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`stitch${i}`, { kind: "stitch", length: vDist(a, b) } as const])),
    },
    strands: { sling: { look: "dyneema", closed: true }, overlap: { look: "dyneema" }, rope: { look: "rope" } },
    at,
  });
}
