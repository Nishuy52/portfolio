"use client";

import { useThree, type ThreeElements } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef } from "react";
import { CylinderGeometry, SphereGeometry, type BufferGeometry, type Mesh } from "three";
import { quatFromBasis, vCross, vDist, vNorm, vLerp, vSub } from "@/lib/gear/math";
import { creaseMaterial, outlineMaterial, sharedCreases, sharedGeometry, sweepLiveTube, toonMaterial, type LiveTube } from "@/lib/gear/style";
import type { TubeSection } from "@/lib/gear/tube";
import type { Pose, Vec3 } from "@/lib/gear/types";

/** Marks a group that moves within its piece, for the journey's rigs: they draw a whole stop as one mesh, and move its parts by name (lib/rigs/articulate). */
export const bone = (name: string) => ({ userData: { bone: name } });

export type GroupProps = ThreeElements["group"];

interface Look {
  color: string;
  metal?: boolean;
  hatch?: boolean;
  weave?: string;
  doubleSide?: boolean;
}

/**
 * One rigid inked part: toon wash, ink hull and ink creases. `shape` names
 * the geometry; `build` runs once per name for the life of the page.
 */
export function Part({
  shape,
  build,
  color,
  metal,
  hatch,
  doubleSide,
  creases = true,
  ...group
}: Look & { shape: string; build: () => BufferGeometry; creases?: boolean } & Omit<GroupProps, "children">) {
  const geometry = sharedGeometry(shape, build);
  return (
    <group {...group} dispose={null}>
      <mesh geometry={geometry} material={toonMaterial(color, { metal, hatch, doubleSide })} />
      <mesh geometry={geometry} material={outlineMaterial()} />
      {creases && <lineSegments geometry={sharedCreases(shape, geometry)} material={creaseMaterial} />}
    </group>
  );
}

/** A tube along a centreline that may change every frame; its buffers are rewritten in place. */
export function SoftTube({
  points,
  section,
  closed = false,
  up,
  radial = 10,
  slide = 0,
  ...look
}: Look & {
  points: readonly Vec3[];
  /** Radius of a round tube, or a full section. */
  section: number | TubeSection;
  closed?: boolean;
  /** Flat sections: the direction the width lies along, fixed or per point. */
  up?: Vec3 | readonly Vec3[];
  radial?: number;
  /** Metres the weave has run along: rope moving through its own shape. */
  slide?: number;
}) {
  const live = useRef<LiveTube | null>(null);
  const body = useRef<Mesh>(null);
  const hull = useRef<Mesh>(null);
  const invalidate = useThree((s) => s.invalidate);

  useLayoutEffect(() => {
    const shape = typeof section === "number" ? { a: section, b: section } : section;
    const tube = sweepLiveTube(live.current, points, { section: shape, closed, up, radial, uStart: slide });
    live.current = tube;
    if (body.current) body.current.geometry = tube.geometry;
    if (hull.current) hull.current.geometry = tube.geometry;
    invalidate();
  }, [points, section, closed, up, radial, slide, invalidate]);

  useEffect(
    () => () => {
      live.current?.geometry.dispose();
      live.current = null;
    },
    [],
  );

  return (
    <group dispose={null}>
      <mesh ref={body} material={toonMaterial(look.color, look)} />
      <mesh ref={hull} material={outlineMaterial()} />
    </group>
  );
}

const unitCylinder = () => new CylinderGeometry(1, 1, 1, 14);

/** Straight rod between two points (trigger wires, pins, axles). */
export function Rod({ from, to, radius, ...look }: Look & { from: Vec3; to: Vec3; radius: number }) {
  const y = vNorm(vSub(to, from));
  const x = vNorm(vCross(y, Math.abs(y[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]));
  return (
    <Part
      shape="rod"
      build={unitCylinder}
      creases={radius > 0.002}
      position={[...vLerp(from, to, 0.5)]}
      quaternion={[...quatFromBasis(x, y, vCross(x, y))]}
      scale={[radius, vDist(from, to), radius]}
      {...look}
    />
  );
}

export function Ball({ at, radius, ...look }: Look & { at: Vec3; radius: number }) {
  return <Part shape="ball" build={() => new SphereGeometry(1, 16, 12)} creases={false} position={[...at]} scale={radius} {...look} />;
}

/** Group at a pose from the lib (readonly tuples). */
export function Posed({ pose, children, ...group }: { pose: Pose; children: React.ReactNode } & Pick<GroupProps, "userData">) {
  return (
    <group {...group} position={[...pose.position]} quaternion={[...pose.orientation]}>
      {children}
    </group>
  );
}
