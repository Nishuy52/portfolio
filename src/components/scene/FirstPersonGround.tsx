"use client";

import { type RefObject, useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { BufferAttribute, BufferGeometry, Group, Mesh, MeshBasicMaterial, type Object3D, PlaneGeometry, Sphere, Vector3 } from "three";
import { getJourney } from "@/lib/scene/climbView";
import type { Draftsman } from "@/lib/scene/draftsman";
import { wallRise, wallSetback } from "@/lib/scene/face";
import { drawRopeTeam } from "@/lib/scene/landmarks";
import { snowHeightAt } from "@/lib/scene/glacier";
import { groundInView, lacks, shows } from "@/lib/scene/inView";
import { type Job, PARTS, type Part, fileOf, jobOf, laterJobs, middleOfChunk, nameOf, openingJobs, partName } from "@/lib/scene/jobs";
import type { Journey } from "@/lib/scene/journey";
import { getRidge } from "@/lib/scene/placements";
import type { Surface } from "@/lib/scene/mountain";
import { DETAIL, type SceneDetail } from "@/lib/scene/sceneMode";
import { type StrokeArrays, StrokeBuilder } from "@/lib/scene/strokes";
import { tilesOf } from "@/lib/scene/tiles";
import {
  type SceneUniforms,
  type Subject,
  createOutlineMaterial,
  createStrokeGeometry,
  createStrokeMaterial,
  createSurfaceGeometry,
  createWashMaterial,
} from "./materials";
import { warmUp } from "./warmUp";

/** The scenery is a ring kilometres across; it stays centred on the eye, so
 *  it can be drawn small. World units per metre. */
export const SCENERY_SCALE = 0.15;

/** First-person drawing order: scenery, (depth cleared), glacier, mountain
 *  and ridge, then the wall. */
const ORDER = { scenery: 7, ground: 11, wall: 14 } as const;

/** The drawings that go in here. */
const GROUND_KINDS: ReadonlySet<string> = new Set(PARTS.map((part) => jobOf(part, DETAIL.full).kind));
type GroundJob = Extract<Job, { kind: "chunk" | "landmark" | "foot" | "flanks" | "scenery" | "glacier" | "massif" | "ridge" }>;

/** Each way across the ground plan. */
const TILES = 6;

/** Also when the page is in the background. */
const nextFrame = () => new Promise<void>((r) => (document.hidden ? setTimeout(r) : requestAnimationFrame(() => r())));

/** The same vertices in several geometries, for the culling. */
function tiled(whole: BufferGeometry, made: { dispose(): void }[]): BufferGeometry[] {
  const position = whole.getAttribute("position").array as Float32Array;
  return tilesOf(position, whole.index!.array as Uint32Array, TILES).map(({ index, centre, radius }) => {
    const tile = new BufferGeometry();
    for (const [name, attribute] of Object.entries(whole.attributes)) tile.setAttribute(name, attribute);
    tile.setIndex(new BufferAttribute(index, 1));
    tile.boundingSphere = new Sphere(new Vector3(...centre), radius);
    made.push(tile);
    return tile;
  });
}

/**
 * Everything the first-person climber stands on or looks at, drawn piece by
 * piece in the drawing worker: the wall in chunks, the glacier, the ridge
 * and the scenery. What `wanted` needs comes first, then what lies ahead.
 */
export function FirstPersonGround({
  detail,
  draftsman,
  uniforms,
  outlinePx,
  sceneryRef,
  parts,
  wanted,
}: {
  detail: SceneDetail;
  draftsman: Draftsman;
  uniforms: SceneUniforms;
  outlinePx: number;
  /** A group centred on the camera, outside the stage. */
  sceneryRef: RefObject<Group | null>;
  /** What is there so far, by its name: filled in here. */
  parts: Map<string, Object3D>;
  /** Where the reader is, or will be once this is there. */
  wanted: () => Readonly<Journey>;
}) {
  const invalidate = useThree((s) => s.invalidate);
  const get = useThree((s) => s.get);
  const wall = useRef<Group>(null);
  const ground = useRef<Group>(null);
  const materials = useMemo(() => {
    const kit = (subject: Subject, line: number) => ({
      wash: createWashMaterial(uniforms, subject),
      outline: createOutlineMaterial(uniforms, subject, line),
      strokes: createStrokeMaterial(uniforms, subject),
    });
    return { wall: kit("wall", outlinePx), ground: kit("ground", outlinePx), scenery: kit("scenery", outlinePx * 0.75) };
  }, [uniforms, outlinePx]);
  useEffect(() => () => Object.values(materials).forEach((k) => Object.values(k).forEach((m) => m.dispose())), [materials]);

  // Another view asks for other parts next; it does not undo what is there.
  const want = useRef(wanted);
  /** Goes on with the parts, or with others if the reader is elsewhere. */
  const resume = useRef<() => void>(() => {});
  useEffect(() => {
    want.current = wanted;
    resume.current();
  }, [wanted]);

  useEffect(() => {
    const wallRoot = wall.current!;
    const groundRoot = ground.current!;
    const sceneryRoot = sceneryRef.current!;
    const made: { dispose(): void }[] = [];
    const left = [...PARTS];
    let live = true;

    // A drawing takes long enough to sort out that it is done in parts, with
    // a frame between them.
    const build = async (drawing: { surface: Surface; strokes: StrokeArrays }, kit: keyof typeof materials) => {
      const surface = createSurfaceGeometry(drawing.surface);
      made.push(surface);
      const group = new Group();
      // The ground lies all round the viewer: only the part in the frame is
      // drawn.
      const tiles = (geometry: BufferGeometry) => (kit === "wall" ? [geometry] : tiled(geometry, made));
      const add = (of: BufferGeometry[], part: "wash" | "outline" | "strokes", order: number) => {
        for (const tile of of) {
          const mesh = new Mesh(tile, materials[kit][part]);
          mesh.renderOrder = order;
          group.add(mesh);
        }
      };
      const ground = tiles(surface);
      add(ground, "wash", ORDER[kit]);
      add(ground, "outline", ORDER[kit] + 1);
      await nextFrame();
      if (!live) return null;
      const ink = createStrokeGeometry(drawing.strokes);
      made.push(ink);
      add(tiles(ink), "strokes", ORDER[kit] + 2);
      await nextFrame();
      return group;
    };
    // Not shown until its shaders are compiled and it is on the graphics card,
    // or the camera would stop dead meanwhile.
    const ready = async (group: Group) => {
      const { gl, scene, camera } = get();
      await gl.compileAsync(group, camera, scene);
      if (live) await warmUp(group, invalidate);
      return live;
    };

    const later = new Set(laterJobs(detail).map(nameOf));
    const missing = () => {
      const wantedHere = shows(want.current(), (name) => parts.has(name));
      return left.filter(wantedHere);
    };
    /** Next, where nothing is missing: on from here, and round to the start.
     *  Nobody downloads the glacier who has not set off. */
    const ahead = (): Part | undefined => {
      if (missing().length) return;
      const j = want.current();
      const may = left.filter((part) => j.firstPerson > 0 || !later.has(nameOf(jobOf(part, detail))));
      const here = PARTS.findIndex(shows(j, () => true));
      return may.find((part) => PARTS.indexOf(part) > here) ?? may[0];
    };
    const put = async (part: Part): Promise<void> => {
      left.splice(left.indexOf(part), 1);
      const { kind, ask } = jobOf(part, detail) as GroundJob;
      const isScenery = kind === "scenery";
      const group = await build(await draftsman.request(kind, ask), "chunk" in part ? "wall" : isScenery ? "scenery" : "ground");
      if (!group || !(await ready(group))) return;
      group.name = partName(part);
      if ("chunk" in part) {
        const v = middleOfChunk(part.chunk);
        group.position.set(0, wallRise(v), -wallSetback(v));
        wallRoot.add(group);
      } else (isScenery ? sceneryRoot : groundRoot).add(group);
      parts.set(group.name, group);
      performance.mark(`journey:${group.name}`);
      invalidate();
    };
    /** One part after another, for as long as there is a next. */
    const inTurn = (next: () => Part | undefined) => {
      let busy = false;
      return async () => {
        if (busy) return;
        busy = true;
        for (let part = next(); live && part; part = next()) await put(part);
        busy = false;
      };
    };
    /** What keeps the picture from being shown: after a jump, all of what is
     *  there. The wide mountain stands in meanwhile, so none of it waits for
     *  another, nor for what only makes the picture finer. */
    const lacking = () => left.filter(lacks(want.current(), (name) => parts.has(name)));
    // What is missing does not wait for what is drawn ahead.
    const [drawMissing, drawAhead] = [inTurn(() => missing()[0]), inTurn(ahead)];
    resume.current = () => {
      if (!left.length) return;
      // All of it is asked for at once, the downloads first.
      const urgent = lacking();
      const jobs = [...new Set([...urgent, ...missing()])].map((part) => jobOf(part, detail));
      for (const job of jobs) if (fileOf(job)) draftsman.prepare(job);
      for (const job of jobs) if (!fileOf(job)) draftsman.prepare(job);
      for (const part of urgent) void put(part);
      void drawMissing();
      void drawAhead();
    };
    // Whatever can be downloaded, all at once.
    for (const job of openingJobs(detail)) if (GROUND_KINDS.has(job.kind) && fileOf(job)) draftsman.prepare(job);
    // Once the scene around this knows where the reader is.
    void Promise.resolve().then(() => resume.current());
    return () => {
      live = false;
      resume.current = () => {};
      wallRoot.clear();
      groundRoot.clear();
      sceneryRoot.clear();
      parts.clear();
      made.forEach((g) => g.dispose());
    };
  }, [detail, draftsman, materials, invalidate, get, sceneryRef, parts]);

  useFrame(() => {
    resume.current();
    const journey = getJourney();
    // The ropes on the ridge will ask for it.
    if (journey.firstPerson > 0) getRidge().survey(1);
    const shown = shows(journey, (name) => parts.has(name));
    for (const part of PARTS) {
      const there = parts.get(partName(part));
      if (there) there.visible = shown(part);
    }
  });

  return (
    <>
      <group ref={wall} name="close-up-face" />
      <group ref={ground} name="glacier-and-ridge" />
      <RopeTeam material={materials.ground.strokes} />
      <Wands material={materials.ground.strokes} />
    </>
  );
}

/** The two climbers on the aiguille: they stay at their anchor and on their
 *  holds. */
function RopeTeam({ material }: { material: ReturnType<typeof createStrokeMaterial> }) {
  const mesh = useRef<Mesh>(null);
  const geometry = useMemo(() => createStrokeGeometry(drawRopeTeam()), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useFrame(() => {
    mesh.current!.visible = groundInView(getJourney()).aiguille;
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
