/** Where the climbing gives way to the glacier: the progress capture on the bolt, and the rope running through to the leader. */

import { quatFromBasis, vCross, vNorm } from "@/lib/gear/math";
import { PULLEY_PHASES, pulleyPlacement, type PulleyPhase } from "@/lib/gear/progressCapture";
import type { Vec3 } from "@/lib/gear/types";
import { getFace } from "@/lib/scene/climbView";
import { onStage } from "@/lib/scene/face";
import { wallFeatures } from "@/lib/scene/placements";
import { frameAt, type Moment, type Stop } from "../model";
import { along, around, bring, fallingAway, finished, hipOf, moved, phasesOf } from "./common";
import { eyeAt } from "./eyes";

const { at: phases } = phasesOf<PulleyPhase | "bring">([["bring", 0.8], ["open", 1.2], ["rope", 1.8], ["close", 1.2], ["clip", 4], ["lock", 1], ["release", 0.9], ["run", 3.6]]);

export function glacierBolt(): Stop {
  const bolt = wallFeatures(getFace(), "simul-glacier")[0];
  const z = vNorm(bolt.normal as Vec3), x = vNorm(vCross([0, 1, 0], z));
  const rock = frameAt(onStage([bolt.position[0], bolt.position[1], bolt.position[2]]), quatFromBasis(x, vCross(z, x), z));
  const { eye, yaw } = eyeAt("simul-glacier");
  const hip = hipOf(eye, yaw);
  const held = rock.point([0, 0, 0.13]);
  const at = (progress: number): Moment => {
    const on = phases(progress);
    const { state: s, grips } = pulleyPlacement(along(PULLEY_PHASES, on));
    const body = rock.place(s.pulley), inside = frameAt(body.position, body.orientation);
    // The rope is laid in the pulley at the harness: it comes up with it.
    const rope = fallingAway(around(s.rope.map(inside.point), Math.floor(s.rope.length / 2), 0.3, 0.26, 80), 0.18, hip);
    const m: Moment = {
      items: { pulley: { pose: body, params: [s.plate, s.sheave, s.cam] }, locker: { pose: rock.place(s.carabiner), params: [s.gateOpen, s.locked] } },
      strands: { rope: { points: rope, slide: -s.run } },
      grips: rock.grips(grips),
      ropeIn: rope[0],
      ropeOut: rope[rope.length - 1],
    };
    const off = moved(m, bring(hip, held, on("bring")));
    return { ...off, items: { ...off.items, hanger: { pose: rock.pose } } };
  };
  return finished({
    id: "simul-glacier",
    origin: rock.pose.position,
    already: ["hanger"],
    items: { hanger: { kind: "hanger" }, pulley: { kind: "pulley" }, locker: { kind: "carabiner", biner: "offset-d", gate: "screwgate" } },
    strands: { rope: { look: "rope" } },
    at,
  });
}
