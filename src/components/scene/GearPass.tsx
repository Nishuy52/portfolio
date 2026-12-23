"use client";

import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { createPortal, useFrame, useThree } from "@react-three/fiber";
import { type Group, type Material, type Mesh, Scene } from "three";
import type { StopId } from "@/lib/rigs/contract";
import { getScene } from "@/lib/scene/climbView";
import { LeaderRope } from "./LeaderRope";
import { JourneyHands, StopRig, loadRig } from "./mounts";

/**
 * Gear, rope and hands: drawn after the rest of the scene, in the same depth.
 * The scene itself is built up in layers that wipe the depth between them
 * (DepthBreak), all in the transparent list; ordinary opaque meshes would be
 * drawn before the first of these. This takes over R3F's own render call.
 */
export function GearPass({ stageRef, quality, hands }: { stageRef: RefObject<Group | null>; quality: "full" | "lite"; hands: boolean }) {
  const [scene] = useState(() => new Scene());
  const invalidate = useThree((s) => s.invalidate);
  const root = useRef<Group>(null);
  const eye = useRef<Group>(null);
  const [near, setNear] = useState<readonly StopId[]>([]);

  // Rigs load before the climber gets there. One that does not load leaves
  // its stop without gear.
  useEffect(() => {
    let live = true;
    void Promise.allSettled(near.map(loadRig)).then(() => live && invalidate());
    return () => {
      live = false;
    };
  }, [near, invalidate]);

  // Before the things in here look at where they are.
  useFrame(() => {
    const { journey, stops, inside, gear } = getScene();
    const stage = stageRef.current!;
    root.current!.position.copy(stage.position);
    root.current!.scale.copy(stage.scale);
    root.current!.visible = gear;
    if (eye.current) {
      eye.current.position.set(...journey.eye);
      eye.current.visible = inside;
    }
    if (stops.near.join() !== near.join()) setNear(stops.near);
  }, -0.5);

  useFrame(({ gl, scene: main, camera }) => {
    gl.render(main, camera);
    if (!getScene().gear) return;
    gl.autoClear = false;
    gl.render(scene, camera);
    gl.autoClear = true;
  }, 1);

  return createPortal(
    <group ref={root} name="gear" visible={false}>
      <Ready>
        <LeaderRope lively={hands} />
      </Ready>
      {near.map((id) => (
        <Ready key={id}>
          <StopRig id={id} progress={() => getScene().stops.progress[id] ?? 0} quality={quality} />
        </Ready>
      ))}
      {hands && (
        <group ref={eye} name="hands">
          <Ready>
            <JourneyHands frame={handsFrame} quality={quality} />
          </Ready>
        </group>
      )}
    </group>,
    scene,
  );
}

/**
 * Keeps its children out of the picture until their shaders are compiled.
 * Drawn any sooner, they hold up the frame until the compiler is done.
 */
function Ready({ children }: { children: ReactNode }) {
  const root = useRef<Group>(null);
  const known = useRef(new WeakSet<Material>());
  const scene = useThree((s) => s.scene);

  useFrame(({ gl, camera, invalidate }) => {
    const group = root.current!;
    let news = false;
    group.traverse((o) => {
      const { material } = o as Mesh;
      if (!material) return;
      for (const m of Array.isArray(material) ? material : [material]) {
        if (known.current.has(m)) continue;
        known.current.add(m);
        news = true;
      }
    });
    if (!news) return;
    group.visible = false;
    void gl.compileAsync(group, camera, scene).then(() => {
      group.visible = true;
      invalidate();
    });
  });

  return <group ref={root}>{children}</group>;
}

function handsFrame() {
  const { journey, stops, clearLeftOf } = getScene();
  return { journey, stop: stops.current, stopProgress: stops.current ? stops.progress[stops.current]! : 0, clearLeftOf };
}
