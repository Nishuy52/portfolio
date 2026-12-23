/** Where the climbing gives way to the glacier: the progress capture, on the rope already, goes from the harness onto the bolt, and the rope running through to the leader. */

import { quatFromBasis, smoothstep, vAdd, vCross, vNorm } from "@/lib/gear/math";
import { PULLEY_PHASES, pulleyPlacement, type PulleyPhase } from "@/lib/gear/progressCapture";
import { grip } from "@/lib/gear/timeline";
import type { Vec3 } from "@/lib/gear/types";
import { getFace } from "@/lib/scene/climbView";
import { onStage } from "@/lib/scene/face";
import { wallFeatures } from "@/lib/scene/placements";
import { frameAt, type Moment, type Stop } from "../model";
import { along, around, bring, fallingAway, finished, hipOf, moved, onTheRope, phasesOf, pointAlong } from "./common";
import { eyeAt } from "./eyes";

const { at: phases } = phasesOf<Exclude<PulleyPhase, "open" | "rope" | "close"> | "bring" | "pull">([["bring", 2.4], ["clip", 4.6], ["lock", 1.4], ["release", 0.9], ["pull", 2.6], ["run", 3.4]]);

/** Rope drawn by the rig either side of the pulley, and where a hand pulls on the second's strand to see that it holds, metres. */
const SECOND = 0.3, LEADER = 0.26, PULLS = 0.15;

export function glacierBolt(): Stop {
  const bolt = wallFeatures(getFace(), "simul-glacier")[0];
  const z = vNorm(bolt.normal as Vec3), x = vNorm(vCross([0, 1, 0], z));
  const rock = frameAt(onStage([bolt.position[0], bolt.position[1], bolt.position[2]]), quatFromBasis(x, vCross(z, x), z));
  const { eye, yaw } = eyeAt("simul-glacier");
  const hip = hipOf(eye, yaw);
  const held = rock.point([0, 0, 0.13]);
  const at = (progress: number): Moment => {
    const on = phases(progress);
    const { state: s, grips } = pulleyPlacement(along(PULLEY_PHASES, onTheRope(on)), { fitted: true });
    const body = rock.place(s.pulley), inside = frameAt(body.position, body.orientation);
    // It is on the rope already, on the harness: it comes up from there by its own locker.
    const rope = fallingAway(around(s.rope.map(inside.point), Math.floor(s.rope.length / 2), SECOND, LEADER, 80), 0.18, hip);
    const pull = smoothstep(0, 0.5, on("pull"));
    const pulling = on("lock") >= 1 && on("pull") < 1;
    const m: Moment = {
      items: { pulley: { pose: body, params: [s.plate, s.sheave, s.cam] }, locker: { pose: rock.place(s.carabiner), params: [s.gateOpen, s.locked] } },
      strands: { rope: { points: rope, slide: -s.run } },
      grips: pulling ? { right: { ...grip(vAdd(pointAlong(rope, SECOND - PULLS), [0, -0.02 * pull, 0]), rock.turn([0, 0, -1]), [0, -1, 0], "pull-rope"), phase: "pull to test" } } : rock.grips(grips),
      ropeIn: rope[0],
      ropeOut: rope[rope.length - 1],
    };
    // Out round the rock between, not along it.
    const way = on("bring");
    const off = moved(m, vAdd(bring(hip, held, way), rock.turn([0, 0, 0.09 * Math.sin(Math.PI * smoothstep(0, 1, way))])));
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
