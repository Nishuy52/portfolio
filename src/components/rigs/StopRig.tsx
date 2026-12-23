"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Group } from "three";
import type { StopId, StopRigProps } from "@/lib/rigs/contract";
import { Player, type Baked } from "@/lib/rigs/pack";
import { loadRig, loadedStop } from "@/lib/rigs/sample";
import { createSoft, mergeRigid, poseRigid, reachOf, writeSoft, type Rigid, type Soft } from "./build";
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
      () => !gone && setReady({ id, stop: loadedStop(id)! }),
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
  const invalidate = useThree((s) => s.invalidate);

  // The pieces are drawn by their own components once, out of sight, and taken from there.
  useLayoutEffect(() => {
    const rigid = mergeRigid(stop.head, parts.current!.children);
    const soft = createSoft(stop.head, quality === "lite");
    rigid.geometry.boundingSphere = rigid.creases.boundingSphere = soft.geometry.boundingSphere = reachOf(stop);
    const materials = rigMaterials(rigid.count);
    setBuilt({ rigid, soft, materials, player: new Player(stop) });
    invalidate();
    return () => {
      rigid.geometry.dispose();
      rigid.creases.dispose();
      soft.geometry.dispose();
      materials.toon.dispose();
      materials.outline.dispose();
      materials.crease.dispose();
    };
  }, [stop, quality, invalidate]);

  const seek = useCallback(() => {
    if (!built || !all.current) return;
    const { player, rigid, soft, materials } = built;
    if (!player.seek(progress())) return;
    poseRigid(rigid, materials, stop.head, player);
    writeSoft(soft, player);
    all.current.visible = player.items.some((i) => i.shown) || player.strands.some((s) => s.shown);
  }, [built, progress, stop]);
  useFrame(seek);

  if (!built)
    return (
      <group ref={parts} visible={false}>
        {stop.head.items.map((i) => (
          <group key={i.name}>
            <PieceAtRest spec={i.spec} />
          </group>
        ))}
      </group>
    );
  const { rigid, soft, materials } = built;
  return (
    <group ref={all} visible={false} userData={{ seek }} dispose={null}>
      <mesh geometry={rigid.geometry} material={materials.toon} />
      <mesh geometry={rigid.geometry} material={materials.outline} />
      {quality === "full" && <lineSegments geometry={rigid.creases} material={materials.crease} />}
      <mesh geometry={soft.geometry} material={materials.toon} />
      <mesh geometry={soft.geometry} material={materials.outline} />
    </group>
  );
}
