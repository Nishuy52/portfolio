"use client";

/**
 * The climber's own hands over the whole journey, from the first hold to the
 * Munter at the last belay. Mount it in a group at the climber's eye that is
 * in stage metres and not turned, drawn after the rest of the scene in the
 * same depth. What the hands do is a pure function of the journey
 * (lib/hands/journey), so scrolling back retraces it. Nothing is drawn until
 * the small file with the holds has loaded.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { type PerspectiveCamera, Vector3 } from "three";
import { type HandInput, type HandQuality, type Side, applyHandPalette, createHandPair, handPaletteFor, setHandLight, setHandViewport } from "@/lib/hands";
import type { HandsPlan } from "@/lib/hands/journey/plan";
import { sampleRig as theRig } from "@/lib/hands/journey/rigs";
import { routeAt } from "@/lib/hands/journey/route";
import { type JourneyHand, handsAt, progressAt, spansOf, stopNear } from "@/lib/hands/journey/sample";
import type { SampleRig, StopId } from "@/lib/rigs/contract";
import { type Journey, turnFor } from "@/lib/scene/journey";
import { scenePaletteAt } from "@/lib/scene/scenePalette";
import { VALLEY_SUNRISE, sunAt } from "@/lib/scene/sun";
import { getTimeOfDay } from "@/lib/timeOfDay";

export interface JourneyHandsProps {
  /** Read every frame. The hands know from the journey where a card is, and
   *  leave its side of the frame; `clearLeftOf` is not needed for it. */
  frame: () => { journey: Readonly<Journey>; stop: StopId | null; stopProgress: number; clearLeftOf?: number };
  quality: HandQuality;
  /** For tests and previews: other gear than the real. */
  rig?: SampleRig;
  /** For previews: what was drawn. */
  onUpdate?: (hands: Record<Side, JourneyHand>) => void;
}

/** Seconds for a hand to come to gear that loaded while the climber waited. */
const COMING = 0.6;

async function loadPlan(): Promise<HandsPlan> {
  const [{ PLAN }, { unpackPlan }] = await Promise.all([import("@/lib/hands/journey/planData"), import("@/lib/hands/journey/plan")]);
  return unpackPlan(PLAN);
}

export function JourneyHands({ frame, quality, rig = theRig, onUpdate }: JourneyHandsProps) {
  const invalidate = useThree((s) => s.invalidate);
  const pair = useMemo(() => createHandPair(quality), [quality]);
  useEffect(() => () => pair.dispose(), [pair]);

  const [plan, setPlan] = useState<HandsPlan | null>(null);
  useEffect(() => {
    let live = true;
    void loadPlan().then((p) => {
      if (!live) return;
      setPlan(p);
      invalidate();
    });
    return () => {
      live = false;
    };
  }, [invalidate]);

  const coming = useRef(new Map<StopId, number>());
  const light = useRef({ tod: -1, towards: new Vector3(), inView: new Vector3() });

  useFrame(({ camera, size, viewport }, delta) => {
    if (!plan) return;
    const { journey, stop, stopProgress } = frame();

    const near = stopNear(plan, routeAt(journey));
    if (near) {
      // Gear that was there before the climber is simply there; gear that
      // comes later is reached for.
      const seen = coming.current.get(near.id);
      const there = spansOf(rig, near.id) !== null;
      const ready = !there ? 0 : seen === undefined ? 1 : Math.min(1, seen + Math.min(delta, 0.1) / COMING);
      coming.current.set(near.id, ready);
      if (there && ready < 1) invalidate();
    }

    const hands = handsAt(
      {
        journey,
        turnYaw: turnFor(size, journey.ground).yaw,
        progress: progressAt(journey, stop, stopProgress),
        rig,
        ready: (id) => coming.current.get(id) ?? 1,
      },
      plan,
    );
    const input = ({ placement, pose, tool, thing }: JourneyHand): HandInput => ({ placed: placement, pose, tool, thing });
    pair.update({ left: input(hands.left), right: input(hands.right) });

    const tod = getTimeOfDay();
    const l = light.current;
    if (tod !== l.tod) {
      l.tod = tod;
      applyHandPalette(pair.materials, handPaletteFor(scenePaletteAt(tod)));
      l.towards.set(...sunAt(tod, VALLEY_SUNRISE, 0).direction);
    }
    const cam = camera as PerspectiveCamera;
    setHandLight(pair.materials, l.inView.copy(l.towards).transformDirection(cam.matrixWorldInverse));
    setHandViewport(pair.materials, cam.fov, size.height, viewport.dpr);
    onUpdate?.(hands);
  });

  return <primitive object={pair.object} visible={plan !== null} dispose={null} />;
}
