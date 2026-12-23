"use client";

/**
 * The visitor's own gloved hands in first person, with their ice tools.
 * Parent it to a camera-relative rig: the eye at the origin, -Z towards the
 * wall, +Y up. With no target a hand idles low at its side of the frame.
 *
 * Driving it:
 *   left / right   static HandInputs; the hands ease over to a new one
 *   drive          called every frame, for scroll-scrubbed timelines. Its
 *                  result is followed exactly, so scrubbing back retraces
 *                  scrubbing forward.
 * Targets are in world space by default, or rig space (`targetSpace="rig"`).
 *
 * The hands are in metres. In a scaled stage put this inside the scaled
 * group; `scale` is for a scene that has none.
 *
 * With frameloop="demand" it asks for frames only while hands are easing;
 * a driven pose is redrawn when the scene redraws.
 */

import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { type Group, Matrix4, type PerspectiveCamera, Quaternion, Vector3 } from "three";
import {
  type ArmSpec,
  type HandInput,
  type HandPalette,
  type HandPlacement,
  type HandQuality,
  type HandsInput,
  type PoseName,
  type Side,
  applyHandPalette,
  createHandPair,
  setHandLight,
  setHandViewport,
} from "@/lib/hands";

export interface FirstPersonHandsProps extends HandsInput {
  drive?: (elapsed: number, delta: number) => HandsInput | undefined;
  /** "lite": fewer triangles, no hatching. */
  quality?: HandQuality;
  /** One static pose at the idle position; ignores targets and `drive`. */
  reducedMotion?: boolean;
  reducedMotionPose?: PoseName;
  palette?: Partial<HandPalette>;
  /** Light direction in world space (towards the light). */
  light?: Vector3;
  targetSpace?: "world" | "rig";
  scale?: number;
  /** Easing rate for static targets (1/s). Low is weighty. */
  responsiveness?: number;
  arm?: ArmSpec;
  /** During a card: keep the hands right of this, -1 (left edge of the
   *  frame) to 1 (right edge). */
  clearLeftOf?: number;
  /** Rig-space placements after each update (dev tools). */
  onUpdate?: (placed: Record<Side, HandPlacement | null>) => void;
}

export function FirstPersonHands(props: FirstPersonHandsProps) {
  const { quality = "full", palette, scale = 1, left, right, reducedMotion, clearLeftOf } = props;
  const group = useRef<Group>(null);
  const invalidate = useThree((s) => s.invalidate);
  const pair = useMemo(() => createHandPair(quality), [quality]);
  useEffect(() => () => pair.dispose(), [pair]);

  useEffect(() => {
    applyHandPalette(pair.materials, palette ?? {});
    invalidate();
  }, [pair, palette, invalidate]);

  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  useEffect(() => invalidate(), [left, right, reducedMotion, clearLeftOf, quality, invalidate]);

  const scratch = useMemo(() => ({ q: new Quaternion(), qInv: new Quaternion(), v: new Vector3(), toView: new Matrix4() }), []);

  useFrame((state, delta) => {
    const g = group.current;
    if (!g) return;
    const p = latest.current;
    const cam = state.camera as PerspectiveCamera;
    setHandViewport(pair.materials, cam.fov ?? 50, state.size.height, state.viewport.dpr);
    if (p.light) setHandLight(pair.materials, scratch.v.copy(p.light).transformDirection(cam.matrixWorldInverse));

    let input: HandsInput;
    let follow = 1;
    if (p.reducedMotion) {
      const still = { pose: p.reducedMotionPose ?? "rest" } as const;
      input = { left: still, right: still };
    } else {
      const driven = p.drive?.(state.clock.elapsedTime, delta);
      input = driven ?? { left: p.left, right: p.right };
      if (!driven) follow = 1 - Math.exp(-(p.responsiveness ?? 7) * Math.min(delta, 0.1));
      if ((p.targetSpace ?? "world") === "world") {
        g.updateWorldMatrix(true, false);
        g.getWorldQuaternion(scratch.q);
        scratch.qInv.copy(scratch.q).invert();
        input = { left: toRig(input.left, g, scratch.qInv), right: toRig(input.right, g, scratch.qInv) };
      }
    }

    let clear = null;
    if (p.clearLeftOf !== undefined) {
      g.updateWorldMatrix(true, false);
      const e = cam.projectionMatrix.elements;
      // Works with setViewOffset: the projection already has the shift in it.
      clear = { edge: p.clearLeftOf, tanHalfAcross: 1 / e[0], shift: -e[8], toView: rigToView(cam, g, scratch.toView) };
    }
    const { placed, moving } = pair.update(input, { arm: p.arm, clear, follow });
    p.onUpdate?.(placed);
    if (moving) invalidate();
  });

  return (
    <group ref={group} scale={scale} dispose={null}>
      <primitive object={pair.object} />
    </group>
  );
}

/** Rig metres to camera space, with any stage scale divided out. */
function rigToView(cam: PerspectiveCamera, rig: Group, out: Matrix4): Matrix4 {
  out.multiplyMatrices(cam.matrixWorldInverse, rig.matrixWorld);
  const s = out.getMaxScaleOnAxis();
  return out.premultiply(new Matrix4().makeScale(1 / s, 1 / s, 1 / s));
}

function toRig(h: HandInput | null | undefined, rig: Group, inverse: Quaternion): HandInput | null | undefined {
  if (!h) return h;
  const move = <T extends { position: Vector3; quaternion: Quaternion }>(a: T): T => ({
    ...a,
    position: rig.worldToLocal(a.position.clone()),
    quaternion: inverse.clone().multiply(a.quaternion),
  });
  return { ...h, target: h.target && move(h.target), tool: h.tool && h.tool !== "held" ? move(h.tool) : h.tool };
}

