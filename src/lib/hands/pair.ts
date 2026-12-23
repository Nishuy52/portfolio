/**
 * Both hands and their tools as one scene object, posed from HandInputs in
 * rig space. Plain three.js: the React component wraps it, and the dev
 * preview draws many of them from one canvas.
 */

import { Group, Matrix4, Mesh, Quaternion, Vector3 } from "three";
import type { HandQuality } from "./geometry";
import { type ArmSpec, DEFAULT_ARM, type HandInput, type HandPlacement, defaultPlacement, placeHand, slideBy, slideClear } from "./ik";
import { type PoseSample, blendPoses, clonePose, getPose, resolvePose } from "./poses";
import { type HandRig, createHandRig } from "./rig";
import type { Side } from "./skeleton";
import { type HandMaterials, createHandMaterials, disposeHandMaterials } from "./style";
import { iceToolGeometry, toolInHand } from "./tool";
import { type CarriedThing, walkingGeometry } from "./walking";

export const SIDES: readonly Side[] = ["left", "right"];
export type HandsInput = Partial<Record<Side, HandInput | null>>;

/** Keep the hands out of part of the frame (the card). */
export interface Clearance {
  /** Left limit for the hands, -1 (left edge) to 1 (right edge). */
  edge: number;
  /** tan of half the horizontal field of view. */
  tanHalfAcross: number;
  /** Horizontal lens shift in the same units (camera.setViewOffset). */
  shift?: number;
  /** Rig space to camera space, when the camera is turned within the rig. */
  toView?: Matrix4;
}

export interface HandsUpdate {
  arm?: ArmSpec;
  clear?: Clearance | null;
  /** 0..1: how far to move towards the input this frame (1 = straight there). */
  follow?: number;
}

export interface HandPair {
  object: Group;
  materials: HandMaterials;
  rigs: Record<Side, HandRig>;
  /** Pose the hands. Returns where each went (null = hidden) and whether
   *  they are still on their way. */
  update(input: HandsInput, opts?: HandsUpdate): { placed: Record<Side, HandPlacement | null>; moving: boolean };
  dispose(): void;
}

interface Live {
  wrist: Vector3;
  forearm: Quaternion;
  hand: Quaternion;
  shoulder: Vector3;
  pose: PoseSample;
  shown: boolean;
}

export function createHandPair(quality: HandQuality = "full"): HandPair {
  const materials = createHandMaterials(quality);
  const object = new Group();
  const make = (side: Side) => {
    const rig = createHandRig(side, quality, materials);
    const tool = new Group();
    tool.name = `${side}-tool`;
    const things = new Map<CarriedThing, Group>();
    /** Show one thing in the tool's place, built when first wanted. */
    const carry = (thing: CarriedThing) => {
      if (!things.has(thing)) {
        const geometry = thing === "tool" ? iceToolGeometry() : walkingGeometry(thing);
        const g = new Group();
        g.name = `${side}-tool`;
        g.add(new Mesh(geometry, materials.prop), new Mesh(geometry, materials.propOutline));
        things.set(thing, g);
        tool.add(g);
      }
      for (const [k, g] of things) g.visible = k === thing;
    };
    carry("tool");
    object.add(rig.object, tool);
    const live: Live = { wrist: new Vector3(), forearm: new Quaternion(), hand: new Quaternion(), shoulder: new Vector3(), pose: clonePose(getPose("rest")), shown: false };
    return { rig, tool, carry, live };
  };
  const hands = { left: make("left"), right: make("right") };

  return {
    object,
    materials,
    rigs: { left: hands.left.rig, right: hands.right.rig },
    update(input, { arm = DEFAULT_ARM, clear = null, follow = 1 } = {}) {
      const placed: Record<Side, HandPlacement | null> = { left: null, right: null };
      let moving = false;
      const poses = {} as Record<Side, PoseSample>;
      const slides = { left: 0, right: 0 };
      for (const side of SIDES) {
        const h = input[side];
        if (h === null) continue;
        const pose = (poses[side] = resolvePose(h?.pose ?? h?.target?.pose ?? "rest"));
        const want = (placed[side] = h?.placed ?? (h?.target ? placeHand(h.target, pose, side, arm) : defaultPlacement(side, arm)));
        if (clear && !h?.placed) slides[side] = slideClear(want, clear.edge, clear.tanHalfAcross, clear.shift, clear.toView);
        // An idle hand in the way drops out of the frame rather than push the busy one along.
        if (slides[side] > 0 && !h?.target) {
          slides[side] = 0;
          slideBy(want, new Vector3(0, -1, 0), 0.4);
        }
      }
      // The pair moves off the card together, so one hand never lands on the other.
      const slid = Math.max(slides.left, slides.right);
      if (slid > 0) {
        const right = new Vector3(1, 0, 0).transformDirection((clear?.toView ?? new Matrix4()).clone().invert());
        for (const side of SIDES) if (placed[side] && input[side]?.target) slideBy(placed[side], right, slid - slides[side]);
      }
      for (const side of SIDES) {
        const { rig, tool, carry, live } = hands[side];
        const h = input[side];
        rig.object.visible = h !== null;
        tool.visible = false;
        const want = placed[side];
        if (h === null || !want) {
          live.shown = false;
          continue;
        }
        const pose = poses[side];

        const k = live.shown ? follow : 1;
        live.shown = true;
        if (k >= 1) {
          live.wrist.copy(want.wrist);
          live.forearm.copy(want.forearm);
          live.hand.copy(want.hand);
          live.shoulder.copy(want.body);
          blendPoses(pose, pose, 0, live.pose);
        } else {
          live.wrist.lerp(want.wrist, k);
          live.forearm.slerp(want.forearm, k);
          live.hand.slerp(want.hand, k);
          live.shoulder.lerp(want.body, k);
          blendPoses(live.pose, pose, k, live.pose);
          const off = live.wrist.distanceTo(want.wrist) + live.hand.angleTo(want.hand) * 0.1 + live.pose.rotations.indexPip.angleTo(pose.rotations.indexPip) * 0.01 + live.pose.rotations.middleMcp.angleTo(pose.rotations.middleMcp) * 0.01;
          moving ||= off > 2e-4;
        }
        rig.setPose(live.pose);
        rig.place(live);

        if (h?.tool) {
          tool.visible = true;
          carry(h.thing ?? "tool");
          // A held tool goes where the hand actually got to.
          const at =
            h.tool === "held" || slid > 0
              ? toolInHand({ position: gripOf(live, side), quaternion: live.hand }, side)
              : h.tool;
          tool.position.copy(at.position);
          tool.quaternion.copy(at.quaternion);
        }
      }
      return { placed, moving };
    },
    dispose() {
      hands.left.rig.dispose();
      hands.right.rig.dispose();
      disposeHandMaterials(materials);
    },
  };
}

/** The grip point of a hand as posed. */
function gripOf(live: Live, side: Side): Vector3 {
  const g = live.pose.grip.clone();
  if (side === "left") g.x = -g.x;
  return g.applyQuaternion(live.hand).add(live.wrist);
}
