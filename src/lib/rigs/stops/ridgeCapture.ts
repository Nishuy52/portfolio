/** The ridge is gained: a sling cinched round the waisted boulder, the progress capture on it, and the rope drawn through along the crest. */

import { CINCH_PULLEY_PHASES, cinchPulleyPlacement, type CinchPulleyPhase } from "@/lib/gear/cinchPulley";
import { easeInOut, lerp, quatAxisAngle, quatFromBasis, quatRotate, smoothstep, vAdd, vCross, vDist, vNorm, vScale, vSub } from "@/lib/gear/math";
import { sewnOverlap } from "@/lib/gear/sling";
import { grip } from "@/lib/gear/timeline";
import { swingTowards } from "@/lib/gear/ridgeRope";
import { through } from "@/lib/gear/slingOver";
import type { GripPoint, Pose, Vec3 } from "@/lib/gear/types";
import { captureBoulder, getRidge } from "@/lib/scene/placements";
import { frameAt, type ItemState, type Moment, type Stop } from "../model";
import { along, bring, comingUp, falling, finished, fromUnder, hipOf, movedGrips, onTheRope, phasesOf, throughPulley, turningTo, under } from "./common";
import { asDrawn } from "./drawn";
import { eyeAt, slinger } from "./eyes";
import { lattice } from "./palms";

/** The crest under the sling: worked out afresh each time it takes most of the time there is. */
const crest = lattice((x, z) => getRidge().heightAt(x, z), 0.01);

const { at: phases, table } = phasesOf<Exclude<CinchPulleyPhase, "open" | "rope" | "close"> | "fetch">([
  ["pass", 20.5], ["girth", 1.1], ["cinch", 1.1], ["fetch", 4.65], ["clip", 3.8], ["lock", 1.1], ["release", 2.6], ["draw", 3.3], ["run", 4],
]);

/** Where the hand pulls on the second's strand, from where it leaves the wheel, to see that it holds, metres. */
const PULLS = 0.12;
/** Which way it pulls: down, this much towards the second, and this much out from the rock. */
const TOWARDS = 0.3, OUT = 0.3;
/** What there is of that pull when the hand takes hold, and when it lets go: limp, the strand is too near the boulder to get a glove round. */
const TAKEN = 0.36, LET = 0.2;
/** Points of the pulley's rope before the wheel, and the second's strand put in their place: spacing, metres, and how flat it falls away below the hand. */
const BEFORE = 40, STEPS = Array.from({ length: 80 }, () => 0.01), FALLS = { bend: 0.035, heavy: 0.3 };

/** The sling comes up into the picture in both fists: from how far out of it, metres, and over how much of the pass. */
const UNDER = { down: 0.1, back: 0.09 }, COMES_UP = 0.05;
/** The right palm goes round the block on its way up, which takes it longer: how far ahead of an even pace the pass is, so that no part of it is quicker than the rest. */
const AHEAD = through([[0, 0], [0.05, 0.002], [0.1, 0.003], [0.15, 0.004], [0.2, 0.002], [0.25, -0.003], [0.3, -0.004], [0.35, -0.002], [0.4, 0], [0.5, 0.003], [0.6, 0.006], [0.65, 0.009], [0.69, 0.01], [0.74, 0.007], [0.8, 0.004], [0.85, 0], [0.9, 0], [0.95, -0.002], [1, 0]]);

/** Rope drawn by the rig either side of the pulley, metres. */
const SECOND = 0.7, LEADER = 0.34;

/** A straight rod between two points, as a pose of one that lies along +Y from the origin. */
function rodPose(from: Vec3, to: Vec3): Pose {
  const y = vNorm(vSub(to, from)), x = vNorm(vCross(y, Math.abs(y[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  return { position: from, orientation: quatFromBasis(x, y, vCross(x, y)) };
}

export function ridgeCapture(): Stop {
  const { shape: plain, position, turn, line } = captureBoulder();
  const rock = frameAt(position, quatAxisAngle([0, 1, 0], turn)), shape = asDrawn("ridge-horn-0", plain, rock);
  const { eye, yaw } = eyeAt("simul-ridge");
  const hip = hipOf(eye, yaw), below = under(yaw, UNDER);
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
  const climber = slinger("simul-ridge", rock);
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
    const run = phases(progress), { short, over } = comingUp(run("pass"), COMES_UP);
    const on: typeof run = (name) => (name === "pass" ? over + AHEAD(over) : run(name));
    // It hangs limp but for the hand that pulls on the second's strand, to see that it holds, and lets it back down.
    const pull = lerp(lerp(TAKEN * easeInOut(on("release")), 1, easeInOut(on("draw") / 0.35)), LET, easeInOut((on("draw") - 0.6) / 0.4)) * (1 - easeInOut(on("run") / 0.3));
    const f = cinchPulleyPlacement(along(CINCH_PULLEY_PHASES, onTheRope(on, on("cinch") >= 1)), { boulder: shape, line, tug: { way: tugged, by: pull }, fitted: true, ground, climber });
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
    if (!pulley || on("fetch") <= 0) return fromUnder({ ...m, ...harness() }, vScale(below, short));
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
    if (on("clip") < 1) {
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
