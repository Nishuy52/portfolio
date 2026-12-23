"use client";

import { type RefObject, useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { type BufferGeometry, Group, Mesh, MeshBasicMaterial, type Object3D, PlaneGeometry } from "three";
import { getJourney } from "@/lib/scene/climbView";
import type { Draftsman } from "@/lib/scene/draftsman";
import { FACE_V, WALL_BREAK, WALL_TOP, wallRise, wallSetback } from "@/lib/scene/face";
import { CHUNK_COUNT, CHUNK_HEIGHT } from "@/lib/scene/faceMesh";
import { type LandmarkId, LANDMARKS, drawRopeTeam } from "@/lib/scene/landmarks";
import { snowHeightAt } from "@/lib/scene/glacier";
import type { Journey } from "@/lib/scene/journey";
import type { Surface } from "@/lib/scene/mountain";
import type { SceneDetail } from "@/lib/scene/sceneMode";
import { type StrokeArrays, StrokeBuilder } from "@/lib/scene/strokes";
import {
  type SceneUniforms,
  type Subject,
  createOutlineMaterial,
  createStrokeGeometry,
  createStrokeMaterial,
  createSurfaceGeometry,
  createWashMaterial,
} from "./materials";

/** Chunks further than this from the eye (metres) are not drawn. */
const VIEW_RANGE = 5.2;
/** The lip of a wall can be in view from this far below it. */
const LIP_IN_VIEW = 3.2;
/** And the foot of the upper one from this far above its v. */
const FOOT_IN_VIEW = 7;

/** The scenery is a ring kilometres across; it stays centred on the eye, so
 *  it can be drawn small. World units per metre. */
export const SCENERY_SCALE = 0.15;

type GroundSet = "scenery" | "glacier" | "massif" | "ridge" | LandmarkId;
/** First-person drawing order: scenery, (depth cleared), glacier, mountain
 *  and ridge, then the wall. */
const ORDER = { scenery: 7, ground: 11, wall: 14 } as const;

/** What can be seen from where the climber is. */
export function groundInView({ ground, eye, turn }: Readonly<Journey>) {
  const onWall = ground === "lower-wall" || ground === "upper-wall";
  const lip = ground === "lower-wall" ? WALL_BREAK.v : WALL_TOP;
  // Climbing off the scramble, it is still in view below.
  const footShows = ground === "upper-wall" && eye[1] < WALL_BREAK.v + WALL_BREAK.rise + FOOT_IN_VIEW;
  const lipShows = onWall && eye[1] > lip - LIP_IN_VIEW;
  return {
    // Squarely at the wall there is nothing else in the frame.
    scenery: !onWall || turn !== 0 || lipShows,
    // Behind the climber on the upper wall, and below the ridge.
    glacier: ground === "glacier" || (ground === "lower-wall" && lipShows) || (ground === "upper-wall" && turn !== 0) || footShows || ground === "ridge",
    massif: ground === "glacier" || lipShows || footShows || (ground === "upper-wall" && turn !== 0) || ground === "ridge",
    // From the glacier it is the skyline.
    ridge: ground === "ridge" || ground === "glacier" || lipShows,
    // Each landmark only while its own look can show it.
    aiguille: ground === "lower-wall" && turn < 0,
    "ice-dagger": ground === "upper-wall" && turn < 0,
    serac: ground === "upper-wall" && turn > 0 && eye[1] > 25.5 + WALL_BREAK.rise,
    /** From across the glacier all of the upper wall is in view. */
    upperWall: ground === "glacier" || (ground === "lower-wall" && lipShows),
    /** v of the wall the climber is on. */
    wallFrom: ground === "lower-wall" ? FACE_V.from : onWall ? WALL_BREAK.v : Infinity,
    wallTo: ground === "lower-wall" ? WALL_BREAK.v : FACE_V.to,
  };
}

const isLandmark = (kind: GroundSet): kind is LandmarkId => LANDMARKS.some((l) => l.id === kind);

function showGround(root: Group, sets: Partial<Record<GroundSet, Object3D>>): void {
  const j = getJourney();
  const seen = groundInView(j);
  for (const c of root.children) {
    const v = c.userData.v as number;
    c.visible = (v > seen.wallFrom && v < seen.wallTo && Math.abs(v + wallRise(v) - j.eye[1]) < VIEW_RANGE) || (seen.upperWall && v > WALL_BREAK.v);
  }
  for (const [kind, set] of Object.entries(sets)) set.visible = seen[kind as GroundSet];
}

/**
 * Everything the first-person climber stands on or looks at, drawn piece by
 * piece in the drawing worker: the wall in chunks, the glacier, the ridge
 * and the scenery. `onReady` when nothing in view is missing.
 */
export function FirstPersonGround({
  detail,
  draftsman,
  uniforms,
  outlinePx,
  sceneryRef,
  onReady,
}: {
  detail: SceneDetail;
  draftsman: Draftsman;
  uniforms: SceneUniforms;
  outlinePx: number;
  /** A group centred on the camera, outside the stage. */
  sceneryRef: RefObject<Group | null>;
  onReady: () => void;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const get = useThree((s) => s.get);
  const wall = useRef<Group>(null);
  const ground = useRef<Group>(null);
  const sets = useRef<Partial<Record<GroundSet, Object3D>>>({});
  const materials = useMemo(() => {
    const kit = (subject: Subject, line: number) => ({
      wash: createWashMaterial(uniforms, subject),
      outline: createOutlineMaterial(uniforms, subject, line),
      strokes: createStrokeMaterial(uniforms, subject),
    });
    return { wall: kit("wall", outlinePx), ground: kit("ground", outlinePx), scenery: kit("scenery", outlinePx * 0.75) };
  }, [uniforms, outlinePx]);
  useEffect(() => () => Object.values(materials).forEach((k) => Object.values(k).forEach((m) => m.dispose())), [materials]);

  useEffect(() => {
    const wallRoot = wall.current!;
    const groundRoot = ground.current!;
    const sceneryRoot = sceneryRef.current!;
    const made: { dispose(): void }[] = [];
    const middle = (i: number) => FACE_V.from + (i + 0.5) * CHUNK_HEIGHT;
    const chunks = Array.from({ length: CHUNK_COUNT }, (_, i) => i);
    const others: GroundSet[] = ["scenery", ...LANDMARKS.map((l) => l.id), "glacier", "massif", "ridge"];
    let live = true;
    let told = false;

    const build = (drawing: { surface: Surface; strokes: StrokeArrays }, kit: keyof typeof materials) => {
      const surface = createSurfaceGeometry(drawing.surface);
      const ink = createStrokeGeometry(drawing.strokes);
      made.push(surface, ink);
      const group = new Group();
      const add = (geometry: BufferGeometry, part: "wash" | "outline" | "strokes", order: number) => {
        const mesh = new Mesh(geometry, materials[kit][part]);
        mesh.renderOrder = order;
        // Always around the viewer, and visible exactly when it is needed.
        mesh.frustumCulled = kit === "wall";
        group.add(mesh);
      };
      add(surface, "wash", ORDER[kit]);
      add(surface, "outline", ORDER[kit] + 1);
      add(ink, "strokes", ORDER[kit] + 2);
      return group;
    };
    // Not shown until its shaders are compiled, or the camera would stop
    // dead while they are.
    const ready = async (group: Group) => {
      const { gl, scene, camera } = get();
      await gl.compileAsync(group, camera, scene);
      return live;
    };

    const drawNext = async (): Promise<void> => {
      const { eye } = getJourney();
      const v = eye[1] > WALL_BREAK.v + WALL_BREAK.rise / 2 ? eye[1] - WALL_BREAK.rise : eye[1];
      chunks.sort((a, b) => Math.abs(middle(a) - v) - Math.abs(middle(b) - v));
      const chunkIsNear = chunks.length > 0 && Math.abs(middle(chunks[0]) - v) < VIEW_RANGE;
      if (!chunkIsNear && others.length) {
        const kind = others.shift()!;
        const group = build(await (isLandmark(kind) ? draftsman.request("landmark", { id: kind, coarse: detail.ground }) : draftsman.request(kind, { coarse: detail.ground })), kind === "scenery" ? "scenery" : "ground");
        if (!(await ready(group))) return;
        group.name = kind;
        (kind === "scenery" ? sceneryRoot : groundRoot).add(group);
        sets.current[kind] = group;
      } else {
        const i = chunks.shift();
        if (i === undefined) return;
        const group = build(await draftsman.request("chunk", { chunk: i, detail: detail.face }), "wall");
        if (!(await ready(group))) return;
        group.userData.v = middle(i);
        group.position.set(0, wallRise(middle(i)), -wallSetback(middle(i)));
        wallRoot.add(group);
      }
      showGround(wallRoot, sets.current);
      if (!told && !others.length) {
        told = true;
        onReady();
      }
      invalidate();
      return drawNext();
    };
    void drawNext();
    return () => {
      live = false;
      wallRoot.clear();
      groundRoot.clear();
      sceneryRoot.clear();
      sets.current = {};
      made.forEach((g) => g.dispose());
    };
  }, [detail, draftsman, materials, invalidate, get, sceneryRef, onReady]);

  useFrame(() => showGround(wall.current!, sets.current));

  return (
    <>
      <group ref={wall} name="close-up-face" />
      <group ref={ground} name="glacier-and-ridge" />
      <RopeTeam material={materials.ground.strokes} />
      <Wands material={materials.ground.strokes} />
    </>
  );
}

/** The climbers on the aiguille: they gain a little height as the reader
 *  does, and are still when the page is. */
function RopeTeam({ material }: { material: ReturnType<typeof createStrokeMaterial> }) {
  const mesh = useRef<Mesh>(null);
  const geometry = useMemo(() => createStrokeGeometry(drawRopeTeam()), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(() => {
    const j = getJourney();
    mesh.current!.visible = groundInView(j).aiguille;
    mesh.current!.position.y = (j.eye[1] - 8.4) * 0.8;
  });
  return <mesh ref={mesh} name="rope-team" geometry={geometry} material={material} renderOrder={ORDER.ground + 3} frustumCulled={false} />;
}

/** Where the scene stands each marker wand this frame: x, z per card. */
export const wandSpots: { x: number; z: number }[] = [];

/** A bamboo wand with a small flag, about head height. */
function drawWand(): StrokeArrays {
  const b = new StrokeBuilder();
  b.add([[0, -0.2, 0], [0.006, 0.9, 0], [0, 1.95, 0]], [0, 0, 1], { width: [0.024, 0.02, 0.016], alpha: 1 });
  for (let i = 0; i < 9; i++) {
    const y = 1.92 - i * 0.026;
    const reach = 0.3 * (1 - Math.abs(i - 4) / 6);
    b.add([[0.01, y, 0], [0.12, y - 0.012, 0], [Math.max(0.13, reach), y - 0.004, 0]], [0, 0, 1], { width: 0.034, alpha: 0.95 });
  }
  return b.build();
}

function Wands({ material }: { material: ReturnType<typeof createStrokeMaterial> }) {
  const group = useRef<Group>(null);
  const geometry = useMemo(() => createStrokeGeometry(drawWand()), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(() => placeWands(group.current!, geometry, material));
  return <group ref={group} name="wands" />;
}

function placeWands(group: Group, geometry: BufferGeometry, material: ReturnType<typeof createStrokeMaterial>): void {
  const { ground, eye } = getJourney();
  group.visible = ground === "glacier";
  if (!group.visible) return;
  while (group.children.length < wandSpots.length) {
    const mesh = new Mesh(geometry, material);
    mesh.renderOrder = ORDER.ground + 2;
    group.add(mesh);
  }
  group.children.forEach((w, i) => {
    const spot = wandSpots[i];
    w.visible = !!spot && spot.z < eye[2] - 0.6;
    if (spot) w.position.set(spot.x, snowHeightAt(spot.x, spot.z) - 0.05, spot.z);
    // The flag flies away from the card.
    if (spot) w.scale.x = Math.sign(spot.x) || 1;
  });
}

/** Clears the depth buffer between two drawings, so the later one is drawn
 *  over the earlier whatever their distances. */
export function DepthBreak({ meshRef, order }: { meshRef: RefObject<Mesh | null>; order: number }) {
  const made = useMemo(
    () => ({
      geometry: new PlaneGeometry(0.001, 0.001),
      material: new MeshBasicMaterial({ transparent: true, colorWrite: false, depthWrite: false }),
    }),
    [],
  );
  useEffect(() => () => Object.values(made).forEach((x) => x.dispose()), [made]);
  return (
    <mesh
      ref={meshRef}
      geometry={made.geometry}
      material={made.material}
      frustumCulled={false}
      renderOrder={order}
      onBeforeRender={(gl) => gl.clearDepth()}
    />
  );
}
