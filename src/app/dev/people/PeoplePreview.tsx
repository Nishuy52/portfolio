"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { type BufferGeometry, type PerspectiveCamera, SphereGeometry } from "three";
import { HeadlampGlow } from "@/components/scene/HeadlampGlow";
import { SecondClimber } from "@/components/scene/SecondClimber";
import {
  type SceneUniforms,
  type Subject,
  applyPalette,
  applyView,
  createOutlineMaterial,
  createSceneUniforms,
  createSkyMaterial,
  createStrokeGeometry,
  createStrokeMaterial,
  createSurfaceGeometry,
  createWashMaterial,
} from "@/components/scene/materials";
import { type Draftsman, createDraftsman } from "@/lib/scene/draftsman";
import { headlampStrength } from "@/lib/scene/headlamp";
import type { LeaderLight } from "@/lib/scene/leaderLight";
import type { ClimberPose } from "@/lib/scene/climberModel";
import type { CameraPose } from "@/lib/scene/journey";
import { LANDMARKS, drawRopeTeam } from "@/lib/scene/landmarks";
import type { Vec3 } from "@/lib/scene/math";
import type { Surface } from "@/lib/scene/mountain";
import { scenePaletteAt } from "@/lib/scene/scenePalette";
import type { StrokeArrays } from "@/lib/scene/strokes";
import { VALLEY_SUNRISE, sunAt } from "@/lib/scene/sun";
import { skyColorAt } from "@/lib/timeOfDay";
import { SECOND_PATH, getRidge } from "@/lib/scene/placements";

const [aiguille] = LANDMARKS;
const AIGUILLE_AT: Vec3 = [(aiguille.min[0] + aiguille.max[0]) / 2, 12, (aiguille.min[2] + aiguille.max[2]) / 2 + 1.5];

/** What each view looks at, its distance, and what is drawn. */
const FIGURES = {
  foot: { at: [-0.3, 0.95, 0.8], distance: 4.2, wall: true, pose: "reach" },
  leader: { at: [0.25, 0.95, 0.85], distance: 2.9, wall: true, pose: "reach" },
  belayer: { at: [-0.8, 0.9, 0.9], distance: 2.7, wall: true, pose: "reach" },
  belay: { at: [0, -0.7, 0], distance: 2.9, wall: false, pose: "belay" },
  // Azimuth 270 is the way P2 looks at it.
  aiguille: { at: AIGUILLE_AT, distance: 11, wall: false, pose: "aiguille" },
  // On the ridge, half-way along.
  second: { at: SECOND_PATH.at(SECOND_PATH.length / 2).position, distance: 8, wall: false, pose: "second" },
} as const satisfies Record<string, { at: Vec3; distance: number; wall: boolean; pose: ClimberPose | "aiguille" | "second" }>;
type FigureName = keyof typeof FIGURES;

const WALL = { step: 0.033, hatch: 0.03, grain: 170 };

interface View {
  figure: FigureName;
  azimuth: number;
  elevation: number;
  distance: number;
  tod: number;
  wall: boolean;
  at: Vec3;
  /** Of the second, along the ridge; `still` as with reduced motion. */
  progress: number;
  still: boolean;
}

type Drawn = { surface: BufferGeometry; ink: BufferGeometry };

function useDrawing(ask: () => Promise<{ surface: Surface; strokes: StrokeArrays }>, onDone: () => void): Drawn | null {
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  useEffect(() => {
    let live = true;
    let made: Drawn | null = null;
    void ask().then((d) => {
      if (!live) return;
      made = { surface: createSurfaceGeometry(d.surface), ink: createStrokeGeometry(d.strokes) };
      setDrawn(made);
      onDone();
    });
    return () => {
      live = false;
      made?.surface.dispose();
      made?.ink.dispose();
      setDrawn(null);
    };
  }, [ask, onDone]);
  return drawn;
}

function Inked({ drawn, subject, uniforms, order }: { drawn: Drawn | null; subject: Subject; uniforms: SceneUniforms; order: number }) {
  const m = useMemo(
    () => ({ wash: createWashMaterial(uniforms, subject), outline: createOutlineMaterial(uniforms, subject, 1.5), strokes: createStrokeMaterial(uniforms, subject) }),
    [uniforms, subject],
  );
  useEffect(() => () => Object.values(m).forEach((x) => x.dispose()), [m]);
  return (
    drawn && (
      <>
        <mesh geometry={drawn.surface} material={m.wash} renderOrder={order} frustumCulled={false} />
        <mesh geometry={drawn.surface} material={m.outline} renderOrder={order + 1} frustumCulled={false} />
        <mesh geometry={drawn.ink} material={m.strokes} renderOrder={order + 2} frustumCulled={false} />
      </>
    )
  );
}

function Stage({ view }: { view: View }) {
  const invalidate = useThree((s) => s.invalidate);
  const uniforms = useMemo(() => createSceneUniforms(), []);
  const sky = useMemo(() => ({ geometry: new SphereGeometry(500, 32, 16), material: createSkyMaterial(uniforms) }), [uniforms]);
  const [draftsman] = useState<Draftsman>(() => createDraftsman());
  const { pose } = FIGURES[view.figure];
  const people = useCallback(
    async () => (pose === "aiguille" ? { ...(await draftsman.request("landmark", { id: "aiguille", coarse: 1 })), strokes: drawRopeTeam() } : pose === "second" ? draftsman.request("ridge", { coarse: 1 }) : draftsman.request("climber", { pose })),
    [draftsman, pose],
  );
  const low = useCallback(() => draftsman.request("chunk", { chunk: 0, detail: WALL }), [draftsman]);
  const high = useCallback(() => draftsman.request("chunk", { chunk: 1, detail: WALL }), [draftsman]);
  const drawnPeople = useDrawing(people, invalidate);
  const drawnLow = useDrawing(low, invalidate);
  const drawnHigh = useDrawing(high, invalidate);
  const latest = useRef(view);
  useEffect(() => {
    latest.current = view;
    invalidate();
  }, [view, invalidate]);

  const second = useCallback(() => ({ path: SECOND_PATH, progress: latest.current.progress, ropeTo: getRidge().stance.masterPoint, opacity: 1, still: latest.current.still }), []);

  const light = useRef<LeaderLight | null>(null);
  useFrame(({ camera, gl }) => {
    const v = latest.current;
    light.current = { strength: headlampStrength(v.tod), leader: 1, belayer: 1, origin: [0, 0, 0], scale: 1, core: 1, coreAlpha: 0, coreSoft: 0 };
    const [a, e] = [(v.azimuth * Math.PI) / 180, (v.elevation * Math.PI) / 180];
    camera.position.set(v.at[0] + v.distance * Math.sin(a) * Math.cos(e), v.at[1] + v.distance * Math.sin(e), v.at[2] + v.distance * Math.cos(a) * Math.cos(e));
    camera.lookAt(...v.at);
    (camera as PerspectiveCamera).updateMatrixWorld();
    applyView(uniforms, gl, { wide: true, stageAlpha: 1, climber: 1, near: 0.05, patch: null } as CameraPose);
    applyPalette(uniforms, scenePaletteAt(v.tod), skyColorAt(v.tod), sunAt(v.tod, VALLEY_SUNRISE, VALLEY_SUNRISE));
  }, -1);

  return (
    <>
      <mesh geometry={sky.geometry} material={sky.material} frustumCulled={false} renderOrder={-1} />
      <group visible={view.wall}>
        <Inked drawn={drawnLow} subject="wall" uniforms={uniforms} order={14} />
        <Inked drawn={drawnHigh} subject="wall" uniforms={uniforms} order={14} />
        <HeadlampGlow draftsman={draftsman} uniforms={uniforms} light={light} />
      </group>
      <Inked drawn={drawnPeople} subject={pose === "aiguille" || pose === "second" ? "ground" : "climber"} uniforms={uniforms} order={17} />
      {pose === "second" && <SecondClimber draftsman={draftsman} uniforms={uniforms} outlinePx={1.5} view={second} />}
      {drawnPeople && (!view.wall || (drawnLow && drawnHigh)) && <group name="ready" onUpdate={() => document.body.setAttribute("data-people-ready", pose)} />}
    </>
  );
}

export function PeoplePreview({ initial }: { initial: Record<string, string> }) {
  const [view, setView] = useState<View>(() => {
    const figure = (initial.figure in FIGURES ? initial.figure : "foot") as FigureName;
    const number = (key: string, or: number) => (Number.isFinite(Number(initial[key])) && initial[key] !== undefined ? Number(initial[key]) : or);
    const { at, distance, wall } = FIGURES[figure];
    return { figure, azimuth: number("azimuth", 0), elevation: number("elevation", 4), distance: number("distance", distance), tod: number("tod", 0.08), wall: initial.wall ? initial.wall !== "0" : wall, at: [number("x", at[0]), number("y", at[1]), number("z", at[2])], progress: number("progress", 0.3), still: initial.still === "1" };
  });
  // For the screenshot script: change the view without a reload.
  useEffect(() => {
    (window as unknown as { people?: (v: Partial<View>) => void }).people = (v) =>
      setView((was) => {
        const figure = v.figure && v.figure !== was.figure ? FIGURES[v.figure] : null;
        return { ...was, ...(figure && { at: figure.at, distance: figure.distance, wall: figure.wall }), ...v };
      });
  }, []);
  const slider = (key: "azimuth" | "elevation" | "distance" | "tod" | "progress", min: number, max: number, step: number) => (
    <label key={key} style={{ display: "grid", gap: 2 }}>
      {key} {view[key].toFixed(2)}
      <input type="range" min={min} max={max} step={step} value={view[key]} onChange={(e) => setView({ ...view, [key]: Number(e.target.value) })} />
    </label>
  );
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 50, background: "#1b2b44" }}>
      <Canvas flat dpr={[1, 1.5]} frameloop="demand" camera={{ fov: 40, near: 0.02, far: 1200 }}>
        <Stage view={view} />
      </Canvas>
      <div data-controls style={{ position: "absolute", left: 12, bottom: 12, display: "flex", flexWrap: "wrap", gap: 12, padding: 12, background: "#f3ede1", color: "#1e2328", font: "12px var(--font-mono), monospace", borderRadius: 8 }}>
        <label style={{ display: "grid", gap: 2 }}>
          figure
          <select value={view.figure} onChange={(e) => { const figure = e.target.value as FigureName; setView({ ...view, figure, ...FIGURES[figure] }); }}>
            {Object.keys(FIGURES).map((f) => <option key={f}>{f}</option>)}
          </select>
        </label>
        {slider("azimuth", -180, 360, 1)}
        {slider("elevation", -40, 80, 1)}
        {slider("distance", 0.4, 12, 0.1)}
        {slider("tod", 0, 1, 0.01)}
        {view.figure === "second" && slider("progress", 0, 1, 0.001)}
      </div>
    </div>
  );
}
