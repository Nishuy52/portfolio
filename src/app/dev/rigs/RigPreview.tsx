"use client";

import { Canvas, createPortal, useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Group, type Mesh, type Object3D, type PerspectiveCamera, type RenderItem, Scene, SphereGeometry, Vector3 } from "three";
import { Ball, SoftTube } from "@/components/gear";
import { StopRig } from "@/components/rigs/StopRig";
import { DepthBreak, FirstPersonGround, SCENERY_SCALE } from "@/components/scene/FirstPersonGround";
import { applyPalette, applyView, createSceneUniforms, createSkyMaterial } from "@/components/scene/materials";
import { quatRotate, vAdd } from "@/lib/gear/math";
import { GEAR_COLORS } from "@/lib/gear/style";
import type { RigFrame, StopId } from "@/lib/rigs/contract";
import { BAKED, loadRig, sampleRig } from "@/lib/rigs/sample";
import { getScene, setScene } from "@/lib/scene/climbView";
import { createDraftsman, type Draftsman } from "@/lib/scene/draftsman";
import { STAGE_SCALE, cameraPoseAt, journeyAt, scheduleOf } from "@/lib/scene/journey";
import { leaderRope } from "@/lib/scene/leaderRope";
import { groundInView, isCovered } from "@/lib/scene/inView";
import { PARTS } from "@/lib/scene/jobs";
import { scenePaletteAt } from "@/lib/scene/scenePalette";
import { selectSceneConfig } from "@/lib/scene/sceneMode";
import { viewerHeight } from "@/lib/scene/scenery";
import { VALLEY_SUNRISE, sunAt } from "@/lib/scene/sun";
import { walkPage } from "@/lib/scene/testPage";
import type { Trail } from "@/lib/scene/trail";
import { skyColorAt } from "@/lib/timeOfDay";
import styles from "./RigPreview.module.css";

const STOPS = Object.keys(BAKED) as StopId[];
/** Only where the stage stands in the world comes from it. */
const TRAIL = { at: () => [0, 0, 0] } as unknown as Trail;
const nearestFirst = (a: RenderItem, b: RenderItem) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.z - b.z || a.id - b.id;

interface Bench {
  cpu: number;
  worst: number;
  draws: number;
  triangles: number;
}
declare global {
  interface Window {
    rigBench?: (steps?: number) => Bench;
    /** Mean GPU time of the rig alone at its fullest, ms, or null if the browser does not say. */
    rigGpu?: () => Promise<number | null>;
    rigSet?: (progress: number) => void;
    rigReady?: boolean;
  }
}

/** Points on a hanging line from the rig to the tie-in, for want of the scene's own rope. */

const RIDGE = new Set<StopId>(["simul-ridge", "ridge-placement-1", "ridge-placement-2", "last-belay"]);

function View({ id, progress, tod, marks, draftsman, looking }: { id: StopId; progress: number; tod: number; marks: boolean; draftsman: Draftsman; looking: { yaw: number; pitch: number; back: number; right: number; up: number; from: number[] | null; to: number[] | null } }) {
  const invalidate = useThree((s) => s.invalidate);
  const get = useThree((s) => s.get);
  const uniforms = useMemo(() => createSceneUniforms(), []);
  const sky = useMemo(() => ({ geometry: new SphereGeometry(1500, 32, 16), material: createSkyMaterial(uniforms) }), [uniforms]);
  const [config] = useState(() => selectSceneConfig({ webgl: true, reducedMotion: false, coarsePointer: false, smallViewport: false, lowPower: false }, "walk"));
  const [{ rigs, stage }] = useState(() => {
    const own = new Scene(), group = new Group();
    group.scale.setScalar(STAGE_SCALE);
    own.add(group);
    return { rigs: own, stage: group };
  });
  const skyRef = useRef<Mesh>(null);
  const stageRef = useRef<Group>(null);
  const sceneryRef = useRef<Group>(null);
  const breakRef = useRef<Mesh>(null);
  const now = useRef(progress);
  const [parts] = useState(() => new Map<string, Object3D>());
  const [frame, setFrame] = useState<RigFrame>(sampleRig(id, progress));
  // The rope goes on to the pieces before this one.
  const before = useMemo(() => {
    const all = scheduleOf(walkPage(900).layout).placements.map((r) => r.id);
    return all.slice(0, all.indexOf(id)).slice(-2).reverse();
  }, [id]);
  const layout = useMemo(() => walkPage(window.innerHeight).layout, []);
  const { from, to } = useMemo(() => scheduleOf(layout).placements.find((r) => r.id === id)!, [layout, id]);
  const journey = useMemo(() => journeyAt(from + (to - from) * progress, layout), [layout, from, to, progress]);

  const wanted = useCallback(() => getScene().journey, []);

  useEffect(() => {
    let live = true;
    now.current = progress;
    void Promise.all([id, ...before].map(loadRig)).then(() => {
      if (!live) return;
      setFrame(sampleRig(id, progress));
      invalidate();
    });
    return () => void (live = false);
  }, [id, before, progress, invalidate]);

  useEffect(() => {
    window.rigBench = (steps = 400) => {
      const { gl, camera } = get();
      const was = now.current;
      let sum = 0, worst = 0;
      // The rig's own work: its frames, its buffers and its draws, without the mountain.
      const run = (p: number) => {
        now.current = p;
        const t = performance.now();
        rigs.traverse((o) => (o.userData.seek as (() => void) | undefined)?.());
        gl.render(rigs, camera);
        return performance.now() - t;
      };
      for (let i = 0; i <= steps; i++) {
        const ms = run(i / steps);
        if (i < 5) continue;
        sum += ms;
        worst = Math.max(worst, ms);
      }
      const { calls, triangles } = gl.info.render;
      now.current = was;
      invalidate();
      return { cpu: sum / (steps - 4), worst, draws: calls, triangles };
    };
    window.rigGpu = async () => {
      const { gl, camera } = get();
      const c = gl.getContext() as WebGL2RenderingContext;
      const timer = c.getExtension("EXT_disjoint_timer_query_webgl2") as { TIME_ELAPSED_EXT: number } | null;
      if (!timer) return null;
      let sum = 0, n = 0;
      for (let i = 0; i < 30; i++) {
        const q = c.createQuery();
        c.beginQuery(timer.TIME_ELAPSED_EXT, q);
        gl.render(rigs, camera);
        c.endQuery(timer.TIME_ELAPSED_EXT);
        for (let k = 0; k < 60 && !c.getQueryParameter(q, c.QUERY_RESULT_AVAILABLE); k++) await new Promise((r) => setTimeout(r, 5));
        if (i > 4 && c.getQueryParameter(q, c.QUERY_RESULT_AVAILABLE)) {
          sum += (c.getQueryParameter(q, c.QUERY_RESULT) as number) / 1e6;
          n++;
        }
        c.deleteQuery(q);
      }
      return n ? sum / n : null;
    };
    return () => {
      delete window.rigBench;
      delete window.rigGpu;
    };
  }, [get, rigs, invalidate]);

  useFrame((three) => {
    const camera = three.camera as PerspectiveCamera;
    const { width, height } = three.size;
    setScene({ ...getScene(), journey, inside: true, gear: true });
    const pose = cameraPoseAt(journey, TRAIL, { width, height });
    const away = new Vector3(...pose.target).sub(new Vector3(...pose.position)).normalize();
    // A look round, for the preview only.
    away.applyAxisAngle(new Vector3(0, 1, 0), looking.yaw);
    away.applyAxisAngle(new Vector3().crossVectors(away, new Vector3(0, 1, 0)).normalize(), looking.pitch);
    camera.position.set(...pose.position).addScaledVector(away, -looking.back * STAGE_SCALE);
    // And a step aside or down, to try what the scene might do.
    camera.position.addScaledVector(new Vector3().crossVectors(away, new Vector3(0, 1, 0)).normalize(), looking.right * STAGE_SCALE);
    camera.position.y += looking.up * STAGE_SCALE;
    if (looking.from && looking.to) {
      // An eye and what it looks at, both in stage metres.
      const inStage = ([x, y, z]: number[]) => new Vector3(x, y, z).multiplyScalar(STAGE_SCALE).add(new Vector3(...pose.stage));
      camera.position.copy(inStage(looking.from));
      camera.lookAt(inStage(looking.to));
    } else camera.lookAt(camera.position.clone().add(away));
    camera.fov = pose.fov;
    camera.near = pose.near;
    camera.far = 4000;
    camera.setViewOffset(width, height, (-pose.shift * width) / 2, 0, width, height);
    camera.updateMatrixWorld();
    stageRef.current!.position.set(...pose.stage);
    stage.position.set(...pose.stage);
    const scenery = sceneryRef.current!;
    scenery.position.copy(camera.position);
    scenery.position.y -= viewerHeight(journey.eye[1] / 52) * SCENERY_SCALE;
    breakRef.current!.visible = groundInView(journey).scenery;
    applyView(uniforms, three.gl, pose);
    applyPalette(uniforms, scenePaletteAt(tod), skyColorAt(tod), sunAt(tod, VALLEY_SUNRISE, VALLEY_SUNRISE));
    skyRef.current!.position.copy(camera.position);
  }, -1);

  // The scene's own way: the mountain, then the rigs over it with its depths kept.
  useFrame(({ gl, scene, camera }) => {
    gl.autoClear = true;
    gl.render(scene, camera);
    gl.autoClear = false;
    gl.render(rigs, camera);
    gl.autoClear = true;
    if (isCovered(journey, PARTS, (name) => parts.has(name))) window.rigReady = true;
  }, 1);
  const read = useCallback(() => now.current, []);
  return (
    <>
      <mesh ref={skyRef} geometry={sky.geometry} material={sky.material} frustumCulled={false} renderOrder={-1} />
      <group ref={sceneryRef} scale={SCENERY_SCALE} />
      <DepthBreak meshRef={breakRef} order={10} />
      <group ref={stageRef} scale={STAGE_SCALE}>
        {config.kind === "webgl" && (
          <FirstPersonGround detail={config.detail} draftsman={draftsman} uniforms={uniforms} outlinePx={1.5} sceneryRef={sceneryRef} parts={parts} wanted={wanted} />
        )}
      </group>
      {createPortal(
        <>
          <StopRig id={id} progress={read} quality="full" />
          {leaderRope(journey, [frame, ...before.filter((b) => RIDGE.has(b) === RIDGE.has(id)).map((b) => sampleRig(b, 1))]).map((points, i) => (
            <SoftTube key={i} points={points} section={0.00475} color={GEAR_COLORS.rope} weave={GEAR_COLORS.ropeWeave} />
          ))}
          {marks &&
            [frame.grips.left, frame.grips.right].map(
              (g, i) =>
                g && (
                  <group key={i}>
                    <Ball at={g.position} radius={0.005} color={i ? "#E2683C" : "#2E6CB5"} />
                    <SoftTube points={[g.position, vAdd(g.position, quatRotate(g.orientation, [0, 0.025, 0]))]} section={0.0016} color={i ? "#E2683C" : "#2E6CB5"} />
                  </group>
                ),
            )}
        </>,
        stage,
      )}
    </>
  );
}

/** Each stop from the journey's own eye, on its own rock. */
export function RigPreview({ initial }: { initial: Record<string, string> }) {
  const [id, setId] = useState<StopId>(STOPS.includes(initial.stop as StopId) ? (initial.stop as StopId) : STOPS[0]);
  const [progress, setProgress] = useState(Number(initial.progress ?? 1));
  const [tod, setTod] = useState(Number(initial.tod ?? 0.9));
  const [marks, setMarks] = useState(initial.marks === "1");
  const [draftsman, setDraftsman] = useState<Draftsman | null>(null);
  useEffect(() => {
    window.rigSet = setProgress;
    return () => void delete window.rigSet;
  }, []);
  useEffect(() => {
    const made = createDraftsman();
    queueMicrotask(() => setDraftsman(made));
    return () => made.dispose();
  }, []);
  const frame = sampleRig(id, progress);
  const looking = { yaw: Number(initial.yaw ?? 0), pitch: Number(initial.pitch ?? 0), back: Number(initial.back ?? 0), right: Number(initial.right ?? 0), up: Number(initial.up ?? 0), from: initial.from?.split(",").map(Number) ?? null, to: initial.to?.split(",").map(Number) ?? null };
  return (
    <div className={styles.page} data-lenis-prevent>
      <div className={styles.canvas}>
        {draftsman && (
          <Canvas key={id} flat frameloop="demand" dpr={[1, 1.5]} camera={{ fov: 60, near: 0.05, far: 4000 }} onCreated={({ gl }) => gl.setTransparentSort(nearestFirst)} aria-label={`Rig at ${id}`}>
            <View id={id} progress={progress} tod={tod} marks={marks} draftsman={draftsman} looking={looking} />
          </Canvas>
        )}
      </div>
      <div className={styles.panel}>
        <select aria-label="Stop" value={id} onChange={(e) => setId(e.target.value as StopId)}>
          {STOPS.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <input aria-label="Progress" type="range" min={0} max={1} step={0.001} value={progress} onChange={(e) => setProgress(Number(e.target.value))} />
        <output>
          {progress.toFixed(3)} · L {frame.grips.left?.phase ?? "-"} · R {frame.grips.right?.phase ?? "-"} · rope {frame.ropeIn ? "through" : "-"}
        </output>
        <label>
          light <input type="range" min={0} max={1} step={0.01} value={tod} onChange={(e) => setTod(Number(e.target.value))} />
        </label>
        <label>
          hands <input type="checkbox" checked={marks} onChange={(e) => setMarks(e.target.checked)} />
        </label>
      </div>
    </div>
  );
}
