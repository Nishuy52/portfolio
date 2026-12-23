/** The ridge is gained: a sling cinched round the waisted boulder, the progress capture on it, and the rope drawn through along the crest. */

import { CINCH_PULLEY_PHASES, cinchPulleyPlacement, type CinchPulleyPhase } from "@/lib/gear/cinchPulley";
import { easeInOut, quatAxisAngle, quatFromBasis, quatRotate, vAdd, vCross, vDist, vNorm, vSub } from "@/lib/gear/math";
import { sewnOverlap } from "@/lib/gear/sling";
import { grip } from "@/lib/gear/timeline";
import type { GripPoint, Pose, Vec3 } from "@/lib/gear/types";
import { journeyAt } from "@/lib/scene/journey";
import { captureBoulder, getRidge } from "@/lib/scene/placements";
import { frameAt, type ItemState, type Moment, type Stop } from "../model";
import { along, bring, finished, hipOf, moved, movedGrips, onTheRope, phasesOf, pointAlong, settled, throughPulley } from "./common";
import { LAYOUT, RANGES, eyeAt } from "./eyes";

const { at: phases, table } = phasesOf<Exclude<CinchPulleyPhase, "open" | "rope" | "close"> | "bring" | "fetch" | "sink">([
  ["bring", 3.3], ["pass", 4.6], ["girth", 2.9], ["cinch", 3], ["fetch", 3.1], ["clip", 4], ["lock", 1.2], ["release", 1.5], ["draw", 4.8], ["sink", 2.8], ["run", 2.4],
]);

/** How far the weight of the rope through it turns the rig towards the line, with nobody pulling. */
const RESTING = 0.1;
/** Where the hand pulls on the second's strand, from the pulley, to see that it holds, metres. */
const PULLS = 0.2;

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
  const ground = (p: Vec3) => {
    const q = rock.point(p);
    return getRidge().heightAt(q[0], q[2]) - rock.pose.position[1];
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
    // The sling lifts into line only while the second's strand is pulled tight, to see that it holds; then it sinks back.
    const pull = easeInOut(on("draw") / 0.6) * (1 - (1 - RESTING) * settled(on("sink")));
    const f = cinchPulleyPlacement(along(CINCH_PULLEY_PHASES, onTheRope(on, on("cinch") >= 1)), { boulder: shape, line, drawn: pull, fitted: true, ground });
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
    // Forty points before the sheave.
    const rope = throughPulley(pulley.rope.map(inPulley), 53, 66, SECOND, LEADER, 120, hip).map((q) => vAdd(q, off));
    // Clipped and locked, the hand goes from the locker to the second's strand while the rig sinks.
    const pulling = on("lock") >= 1 && on("draw") < 1;
    const held: { left?: GripPoint; right?: GripPoint } = pulling ? { right: { ...grip(pointAlong(rope, SECOND - PULLS), vNorm(vSub(rock.pose.position, eye)), [0, -1, 0], "pull-rope"), phase: "pull to test" } } : m.grips;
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
