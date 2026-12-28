"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Group } from "three";
import type { StopId, StopRigProps } from "@/lib/rigs/contract";
import { Player, type Baked } from "@/lib/rigs/pack";
import { loadRig, loadedStop } from "@/lib/rigs/sample";
import { createSoft, poseRigid, reachOf, rigidParts, writeSoft, type Rigid, type Soft } from "./build";
import { rigMaterials, type RigMaterials } from "./materials";
import { PieceAtRest } from "./pieces";

/**
 * The gear, slings and nearby rope of one stop, played back from its baked
 * file. Five draws whatever is in it: rigid parts and soft strands, each with
 * its ink hull, and the creases. Nothing until the file has loaded.
 */
export function StopRig(props: StopRigProps) {
  const { id } = props;
  const [ready, setReady] = useState<{ id: StopId; stop: Baked } | null>(null);
  useEffect(() => {
    let gone = false;
    loadRig(id).then(
      () => !gone && startTransition(() => setReady({ id, stop: loadedStop(id)! })),
      (e) => console.error(`The rig for ${id} did not load`, e),
    );
    return () => void (gone = true);
  }, [id]);
  return ready?.id === id ? <Loaded key={`${id}|${props.quality}`} {...props} stop={ready.stop} /> : null;
}

interface Built {
  rigid: Rigid;
  soft: Soft;
  materials: RigMaterials;
  player: Player;
}

function Loaded({ progress, quality, stop }: StopRigProps & { stop: Baked }) {
  const parts = useRef<Group>(null);
  const all = useRef<Group>(null);
  const [built, setBuilt] = useState<Built | null>(null);
  const [merged] = useState(() => rigidParts(stop.head));
  /** The piece that is being put in. */
  const [at, setAt] = useState(0);
  const last = at >= stop.head.items.length;
  const invalidate = useThree((s) => s.invalidate);

  // The pieces are drawn by their own components once, out of sight, and
  // taken from there: one a frame, as all of a belay's at once would hold up
  // the climb.
  useLayoutEffect(() => {
    if (!last) merged.add(at, parts.current!.children[0]);
    const next = requestAnimationFrame(() => {
      // Not all in one go, even for the one piece.
      if (!last) return startTransition(() => setAt(at + 1));
      const rigid = merged.done();
      const soft = createSoft(stop.head, quality === "lite");
      rigid.geometry.boundingSphere = rigid.creases.boundingSphere = soft.geometry.boundingSphere = reachOf(stop);
      setBuilt({ rigid, soft, materials: rigMaterials(rigid.count), player: new Player(stop) });
      invalidate();
    });
    return () => cancelAnimationFrame(next);
  }, [merged, at, last, stop, quality, invalidate]);
  useEffect(() => {
    if (!built) return;
    const { rigid, soft, materials } = built;
    return () => {
      rigid.geometry.dispose();
      rigid.creases.dispose();
      soft.geometry.dispose();
      materials.toon.dispose();
      materials.outline.dispose();
      materials.crease.dispose();
    };
  }, [built]);

  const seek = useCallback(() => {
    if (!built || !all.current) return;
    const { player, rigid, soft, materials } = built;
    if (player.seek(progress())) {
      poseRigid(rigid, materials, stop.head, player);
      writeSoft(soft, player);
    }
    all.current.visible = player.items.some((i) => i.shown) || player.strands.some((s) => s.shown);
  }, [built, progress, stop]);
  useFrame(seek);
  // Not as a prop: React would set it again, and so hide what is done, each
  // time the stops change places.
  useLayoutEffect(() => {
    if (built) all.current!.visible = false;
  }, [built]);

  if (!built)
    return (
      <group ref={parts} visible={false} userData={{ apart: true }}>
        {!last && (
          <group key={at}>
            <PieceAtRest spec={stop.head.items[at].spec} />
          </group>
        )}
      </group>
    );
  const { rigid, soft, materials } = built;
  return (
    <group ref={all} userData={{ seek }} dispose={null}>
      <mesh geometry={rigid.geometry} material={materials.toon} />
      <mesh geometry={rigid.geometry} material={materials.outline} />
      {quality === "full" && <lineSegments geometry={rigid.creases} material={materials.crease} />}
      <mesh geometry={soft.geometry} material={materials.toon} />
      <mesh geometry={soft.geometry} material={materials.outline} />
    </group>
  );
}
