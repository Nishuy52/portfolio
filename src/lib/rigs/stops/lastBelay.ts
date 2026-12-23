/** The last belay: the flake slung alone with 7 mm cord, a figure-eight master point, an HMS in it, and a Munter for the second. */

import { carabinerBar, carabinerPoints } from "@/lib/gear/carabiner";
import { FLAKE_CORDS, FLAKE_PHASES, flakePlacement, type FlakePhase } from "@/lib/gear/flake";
import { easeInOut, quatAxisAngle, smoothstep, vAdd, vLerp, vScale, vSub } from "@/lib/gear/math";
import { munterBelay } from "@/lib/gear/munter";
import { grip } from "@/lib/gear/timeline";
import type { Vec3 } from "@/lib/gear/types";
import { belayFlake } from "@/lib/scene/placements";
import { frameAt, type Moment, type Stop } from "../model";
import { along, bring, finished, hipOf, moved, phasesOf } from "./common";
import { eyeAt } from "./eyes";

const { at: phases } = phasesOf<FlakePhase | "bring" | "look" | "fetch" | "hook" | "munter">([
  ["bring", 1.8], ["raise", 2], ["drop", 3], ["settle", 1.6], ["look", 9.2], ["tie", 3], ["tension", 1.2], ["fetch", 1], ["hook", 1.4], ["munter", 19.5],
]);

// The cord on, they look up at the way on past the flake before they tie it.

/** The top of the flake is higher than they reach: the cord is flicked over it from down here, in the flake's frame. */
const TOSS = { hands: [-0.22, -0.2, 0.35] as Vec3 };

/** Rope drawn below the hitch, and how far under the bar the hands stay so that it is seen, metres. */
const TAIL = 0.3, HANDS = 0.11;

/** Way of a strand into a carabiner held still, in its frame, `t` 0 to 1: past the open gate and along to its narrow end. Returns the strand and how far the gate is open. */
export function hookOver(kind: "hms" | "offset-d", t: number): { strand: Vec3; gate: number } {
  const { nose } = carabinerPoints(kind);
  const bar = carabinerBar(kind, "narrow").centre;
  const outside: Vec3 = [nose[0] + 0.045, nose[1] + 0.004, 0], inside: Vec3 = [nose[0] - 0.024, nose[1] + 0.012, 0];
  const through = easeInOut(t / 0.55), up = easeInOut((t - 0.55) / 0.45);
  return { strand: up > 0 ? vLerp(inside, bar, up) : vLerp(outside, inside, through), gate: smoothstep(0, 0.16, t) * (1 - smoothstep(0.55, 0.7, t)) };
}

export function lastBelay(): Stop {
  const { shape, position, turn } = belayFlake();
  const rock = frameAt(position, quatAxisAngle([0, 1, 0], turn));
  const { eye, yaw } = eyeAt("last-belay");
  const hip = hipOf(eye, yaw);
  const { fit, masterPoint } = flakePlacement(1, shape).state;
  if (!fit.fits || !masterPoint) throw new Error("No cord goes round the flake");
  const bar = masterPoint;
  const hms = vSub(bar, carabinerBar("hms", "narrow").centre);
  const at = (progress: number): Moment => {
    const on = phases(progress);
    const f = flakePlacement(along(FLAKE_PHASES, on), shape, FLAKE_CORDS, TOSS);
    const cord = Object.fromEntries([...f.state.strands.map((s, i) => [`round${i}`, s] as const), ...f.state.knot.map((s, i) => [`knot${i}`, s] as const)].map(([k, s]) => [k, { points: s.map(rock.point) }]));
    // The right hand lets the far strand go as the loop comes down, and the left once it is down: it settles by its own weight, and stays while they look.
    const held = on("tie") > 0 || on("drop") <= 0.4 ? f.grips : on("drop") < 1 ? { left: f.grips.left } : {};
    const m: Moment = { items: { hms: null }, strands: { ...cord, rope: null }, grips: rock.grips(held), ropeIn: null, ropeOut: null };
    if (on("bring") < 1) return moved(m, bring(hip, rock.point(TOSS.hands), on("bring")));
    if (on("fetch") <= 0) return m;
    if (on("munter") <= 0) {
      const { strand, gate } = hookOver("hms", on("hook"));
      // The strand stays where it is: the carabiner moves the other way.
      const held = rock.point(vSub(bar, strand));
      const off = bring(hip, held, on("fetch"));
      m.items.hms = { pose: { position: vAdd(held, off), orientation: rock.pose.orientation }, params: [Math.max(gate, 0), 0] };
      m.grips = rock.grips({ right: { ...grip(vAdd(vSub(bar, strand), [-0.02, -0.03, 0.01]), [0.4, 0, -1], [0, 1, 0], "clip"), phase: "hook" } });
      m.grips = { right: { ...m.grips.right!, position: vAdd(m.grips.right!.position, off) } };
      return m;
    }
    const belay = munterBelay(on("munter"), TAIL, HANDS);
    const here = frameAt(rock.point(hms), rock.pose.orientation);
    const s = belay.state;
    // The rope comes up in the hand before it goes over the bar.
    const up = bring([0, -0.36, 0.12], [0, 0, 0], on("munter") / 0.045);
    const rope = s.rope.map((p) => here.point(vAdd(p, up)));
    m.items.hms = { pose: here.pose, params: [s.gateOpen * easeInOut(on("munter") / 0.045), s.locked] };
    m.strands.rope = { points: rope, slide: s.drawn };
    m.grips = here.grips(belay.grips);
    m.grips = Object.fromEntries(Object.entries(m.grips).map(([k, g]) => [k, { ...g, position: vAdd(g.position, here.turn(up)) }]));
    // Brake end first: that is the leader's own side.
    m.ropeOut = rope[0];
    m.ropeIn = rope[rope.length - 1];
    return m;
  };
  const cords = Object.fromEntries(["round0", "round1", "knot0", "knot1", "knot2", "knot3"].map((k) => [k, { look: "cord" } as const]));
  return finished({
    id: "last-belay",
    origin: rock.point(vScale(bar, 0.5)),
    items: { hms: { kind: "carabiner", biner: "hms", gate: "screwgate" } },
    strands: { ...cords, rope: { look: "rope" } },
    at,
  });
}
