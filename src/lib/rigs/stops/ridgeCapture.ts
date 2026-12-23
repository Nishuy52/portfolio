/** The ridge is gained: a sling cinched round the waisted boulder, the progress capture on it, and the rope drawn through along the crest. */

import { CINCH_PULLEY_PHASES, cinchPulleyPlacement, type CinchPulleyPhase } from "@/lib/gear/cinchPulley";
import { quatAxisAngle, quatFromBasis, quatRotate, vAdd, vCross, vDist, vNorm, vSub } from "@/lib/gear/math";
import { sewnOverlap } from "@/lib/gear/sling";
import type { Pose, Vec3 } from "@/lib/gear/types";
import { captureBoulder } from "@/lib/scene/placements";
import { frameAt, type ItemState, type Moment, type Stop } from "../model";
import { along, around, bring, fallingAway, finished, hipOf, moved, movedGrips, phasesOf } from "./common";
import { eyeAt } from "./eyes";

const { at: phases } = phasesOf<CinchPulleyPhase | "bring" | "fetch">([
  ["bring", 1.2], ["pass", 4.2], ["girth", 2.6], ["cinch", 3], ["fetch", 1.4], ["open", 1.1], ["rope", 1.8], ["close", 1.1], ["clip", 3.6], ["lock", 1], ["release", 0.9], ["draw", 2.6], ["run", 2.5],
]);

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
  const at = (progress: number): Moment => {
    const on = phases(progress);
    const f = cinchPulleyPlacement(along(CINCH_PULLEY_PHASES, on), { boulder: shape, line });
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
    if (on("bring") < 1) return moved(m, bring(hip, rock.point([0, 0, 0.3]), on("bring")));
    if (!pulley || on("fetch") <= 0) return m;
    // Pulley, locker and rope come up from the harness together.
    const body = rock.place(pulley.pulley), locker = rock.place(pulley.carabiner);
    const off = bring(hip, body.position, on("fetch"));
    const inPulley = (q: Vec3) => rock.point(vAdd(pulley.pulley.position, quatRotate(pulley.pulley.orientation, q)));
    // Forty points before the sheave.
    const rope = fallingAway(around(pulley.rope.map(inPulley), 53, SECOND, LEADER, 90), LEADER - 0.08, hip).map((q) => vAdd(q, off));
    return {
      items: {
        ...m.items,
        pulley: { pose: { ...body, position: vAdd(body.position, off) }, params: [pulley.plate, pulley.sheave, pulley.cam] },
        locker: { pose: { ...locker, position: vAdd(locker.position, off) }, params: [pulley.gateOpen, pulley.locked] },
      },
      strands: { ...m.strands, rope: { points: rope, slide: -pulley.run } },
      grips: movedGrips(m.grips, off),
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
