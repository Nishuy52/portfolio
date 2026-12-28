"use client";

import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { createPortal, useFrame, useThree } from "@react-three/fiber";
import { type Group, type Material, type Mesh, type Object3D, Scene } from "three";
import type { StopId } from "@/lib/rigs/contract";
import { releaseSharedGear } from "@/lib/gear/style";
import { getScene } from "@/lib/scene/climbView";
import { LeaderRope } from "./LeaderRope";
import { JourneyHands, StopRig, loadRig } from "./mounts";
import { warmUp } from "./warmUp";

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
  /** The stop the climber is at, and then the others, as they come. */
  const [near, setNear] = useState<readonly StopId[]>([]);
  useEffect(() => releaseSharedGear, []);
  /** Whose gear is in the picture, or never will be. */
  const [done, setDone] = useState<ReadonlySet<StopId>>(new Set());
  const [drawn] = useState(() => new Set<StopId>());
  // One is made ready after the other, or the one that is wanted would wait
  // for all of them.
  const next = near.find((id) => !done.has(id));

  // Rigs load before the climber gets there. One that does not load leaves
  // its stop without gear.
  useEffect(() => {
    if (!next) return;
    let live = true;
    void loadRig(next)
      .catch(() => live && setDone((d) => new Set(d).add(next)))
      .then(() => live && invalidate());
    return () => {
      live = false;
    };
  }, [next, invalidate]);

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
    const { current } = stops;
    const now = current && stops.near[0] !== current ? [current, ...stops.near.filter((id) => id !== current)] : stops.near;
    if (now.join() !== near.join()) {
      setNear(now);
      // What is gone is made anew when it is wanted again.
      if ([...done].some((id) => !now.includes(id))) setDone(new Set(now.filter((id) => done.has(id))));
    }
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
      {near.filter((id) => id === next || done.has(id)).map((id) => (
        <Ready
          key={id}
          onShown={(shown) => {
            if (!shown) return void drawn.delete(id);
            drawn.add(id);
            setDone((d) => (d.has(id) ? d : new Set(d).add(id)));
          }}
        >
          <StopRig id={id} progress={() => getScene().stops.progress[id] ?? 0} quality={quality} />
        </Ready>
      ))}
      {hands && (
        <group ref={eye} name="hands">
          <Ready>
            <JourneyHands frame={handsFrame} drawn={(id) => drawn.has(id)} quality={quality} />
          </Ready>
        </group>
      )}
    </group>,
    scene,
  );
}

/**
 * Keeps its children out of the picture until their shaders are compiled.
 * Drawn any sooner, they hold up the frame until the compiler is done. What
 * is `apart` is only there to be taken from, and never drawn.
 */
function Ready({ children, onShown }: { children: ReactNode; onShown?: (shown: boolean) => void }) {
  const root = useRef<Group>(null);
  const told = useRef(onShown);
  useEffect(() => void (told.current = onShown));
  useEffect(() => () => told.current?.(false), []);
  const known = useRef(new WeakSet<Material>());
  const scene = useThree((s) => s.scene);

  useFrame(({ gl, camera, invalidate }) => {
    const group = root.current!;
    let news = false;
    const look = (o: Object3D): void => {
      if (o.userData.apart) return;
      o.children.forEach(look);
      const { material } = o as Mesh;
      if (!material) return;
      for (const m of Array.isArray(material) ? material : [material]) {
        if (known.current.has(m)) continue;
        known.current.add(m);
        news = true;
      }
    };
    look(group);
    if (!news) return;
    group.visible = false;
    told.current?.(false);
    void gl.compileAsync(group, camera, scene).then(() => warmUp(group, invalidate)).then(() => {
      // It may have been taken away meanwhile.
      if (!root.current) return;
      group.visible = true;
      told.current?.(true);
      invalidate();
    });
  });

  return <group ref={root}>{children}</group>;
}

function handsFrame() {
  const { journey, stops, clearLeftOf } = getScene();
  return { journey, stop: stops.current, stopProgress: stops.current ? stops.progress[stops.current]! : 0, reached: stops.progress, clearLeftOf };
}
