"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import { Euler, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from "three";
import { FirstPersonHands } from "@/components/hands/FirstPersonHands";
import {
  type HandPalette,
  type HandQuality,
  POSES,
  POSE_NAMES,
  type PoseName,
  type Side,
  TASKS,
  TASK_NAMES,
  type TaskName,
  applyHandPalette,
  blendPoses,
  getPose,
  handFacing,
  handPaletteFor,
  setHandLight,
  setHandViewport,
} from "@/lib/hands";
import { usePrefersReducedMotion } from "@/lib/useReducedMotion";
import { Bench } from "./Bench";
import styles from "./HandsPreview.module.css";
import { ROUTES, type RouteName } from "./sequences";
import { type Stage, createStage } from "./stage";

const FOV = 60;
const MODES = ["pose", "target", "task", "climb"] as const;
type Mode = (typeof MODES)[number];

/** Rough day and night sheets; the real scene passes its own palette. */
const SHEETS: Record<string, { sky: string; palette: Partial<HandPalette> }> = {
  day: { sky: "#EFE8DB", palette: {} },
  night: { sky: "#1B2A42", palette: handPaletteFor({ ink: "#CFC7C4", snowLit: "#4A5672", snowShade: "#2A3348", negative: 1 }) },
};

interface State {
  mode: Mode;
  pose: PoseName;
  to: PoseName;
  blend: number;
  task: TaskName;
  climb: RouteName;
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  side: Side | "both";
  view: string;
  sheet: string;
  /** Time the hands on the GPU, this many draws at once (Bench.tsx). */
  bench: string;
  /** Fixed pixel ratio, for timing; 0 follows the screen. */
  dpr: number;
  light: string;
  quality: HandQuality;
  card: number;
}

/** Close views for judging a grip; "eye" is what the visitor sees. */
const VIEWS: Record<string, { fov: number; at?: Vector3; from?: Vector3 }> = {
  eye: { fov: FOV },
  close: { fov: 26, at: new Vector3(0.02, -0.1, -0.48) },
  left: { fov: 40, from: new Vector3(-0.55, -0.02, -0.4), at: new Vector3(0.02, -0.08, -0.46) },
  right: { fov: 40, from: new Vector3(0.6, -0.02, -0.4), at: new Vector3(0.02, -0.08, -0.46) },
  top: { fov: 40, from: new Vector3(0.02, 0.5, -0.4), at: new Vector3(0.02, -0.08, -0.46) },
};

function aim(cam: PerspectiveCamera, view: string, aspect: number) {
  const v = VIEWS[view] ?? VIEWS.eye;
  cam.fov = v.fov;
  cam.near = 0.02;
  cam.far = 20;
  cam.aspect = aspect;
  cam.position.copy(v.from ?? new Vector3());
  cam.quaternion.identity();
  if (v.at) cam.quaternion.setFromRotationMatrix(new Matrix4().lookAt(cam.position, v.at, new Vector3(0, 1, view === "top" ? -1 : 0)));
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
}
const LIGHT = new Vector3(-0.45, 0.8, 0.55);

/** A pose shown at the work spot, turned the way it is mostly used. */
function poseInput(name: PoseName, blendTo: PoseName, k: number, side: Side, s: Pick<State, "x" | "y" | "z" | "yaw" | "pitch">) {
  const flip = side === "right" ? 1 : -1;
  const palm = new Vector3(-0.55 * flip, 0, -0.83);
  const q = handFacing(palm, new Vector3(-0.12 * flip, 0.93, -0.35));
  q.premultiply(new Quaternion().setFromEuler(new Euler(s.pitch, s.yaw * flip, 0)));
  return { target: { position: new Vector3(s.x * flip, s.y, s.z), quaternion: q, pose: name }, pose: blendPoses(getPose(name), getPose(blendTo), k) };
}

function useStage(quality: HandQuality, light: string): Stage {
  const stage = useMemo(() => createStage(quality), [quality]);
  useEffect(() => () => stage.dispose(), [stage]);
  useEffect(() => applyHandPalette(stage.pair.materials, SHEETS[light].palette), [stage, light]);
  return stage;
}

/** Contact sheet: many frames of one stage in one canvas. */
function Sheet({ state }: { state: State }) {
  const stage = useStage(state.quality, state.light);
  const { gl, size, scene } = useThree();
  useFrame(() => {
    const cells: (() => void)[] = [];
    const [kind, arg, count] = state.sheet.split(":");
    const n = Number(count) || (kind === "climb" ? 24 : 9);
    if (kind === "poses") for (const name of POSE_NAMES) cells.push(() => stage.showHands({ left: null, right: poseInput(name, name, 0, "right", state) }));
    if (kind === "tasks") for (const name of TASK_NAMES) cells.push(() => stage.showTask(name, state.t));
    if (kind === "task") for (let i = 0; i < n; i++) cells.push(() => stage.showTask((arg as TaskName) || "nut", i / (n - 1)));
    if (kind === "climb") for (let i = 0; i < n; i++) cells.push(() => void stage.showClimb((arg as RouteName) || "ice", i / (n - 1)));
    const cols = Math.ceil(Math.sqrt((cells.length * size.width) / size.height / 1.25));
    const rows = Math.ceil(cells.length / cols);
    const w = size.width / cols;
    const h = size.height / rows;
    const cam = new PerspectiveCamera();
    aim(cam, state.view, w / h);
    setHandViewport(stage.pair.materials, cam.fov, h, gl.getPixelRatio());
    setHandLight(stage.pair.materials, LIGHT.clone().transformDirection(cam.matrixWorldInverse));
    gl.setScissorTest(true);
    cells.forEach((cell, i) => {
      cell();
      const x = (i % cols) * w;
      const y = size.height - (Math.floor(i / cols) + 1) * h;
      gl.setViewport(x, y, w - 2, h - 2);
      gl.setScissor(x, y, w - 2, h - 2);
      gl.render(scene, cam);
    });
    gl.setScissorTest(false);
    gl.setViewport(0, 0, size.width, size.height);
  }, 1);
  return <primitive object={stage.root} />;
}

/** Tasks and climbs, one frame, from the chosen view. */
function Single({ state, onInfo }: { state: State; onInfo: (s: string) => void }) {
  const stage = useStage(state.quality, state.light);
  const last = useRef("");
  useFrame(({ camera, size, gl }) => {
    const cam = camera as PerspectiveCamera;
    aim(cam, state.view, size.width / size.height);
    setHandViewport(stage.pair.materials, cam.fov, size.height, gl.getPixelRatio());
    setHandLight(stage.pair.materials, LIGHT.clone().transformDirection(cam.matrixWorldInverse));
    let info: string;
    if (state.mode === "task") {
      const { placed } = stage.showTask(state.task, state.t);
      info = (["left", "right"] as const).map((s) => (placed[s] ? `${s}: ${placed[s].arm.reached ? "in reach" : "OUT OF REACH"}` : `${s}: free`)).join(", ");
    } else {
      const s = stage.showClimb(state.climb, state.t);
      info = `step ${s.move + 1}, left ${s.left.phase}, right ${s.right.phase}`;
    }
    if (info !== last.current) onInfo((last.current = info));
  });
  return <primitive object={stage.root} />;
}

/** Poses and the movable target, through the real component. */
function Component({ state, still }: { state: State; still: boolean }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  useFrame(() => aim(camera, state.view, size.width / size.height), -1);
  const input = (side: Side) => {
    if (state.side !== "both" && state.side !== side) return null;
    return poseInput(state.pose, state.to, state.blend, side, state);
  };
  const tool = state.pose === "toolGrip" ? ({ tool: "held" } as const) : {};
  const [l, r] = [input("left"), input("right")];
  return (
    <FirstPersonHands
      left={l && { ...l, ...tool }}
      right={r && { ...r, ...tool }}
      targetSpace="rig"
      quality={state.quality}
      palette={SHEETS[state.light].palette}
      light={LIGHT}
      reducedMotion={still}
      clearLeftOf={state.card > -1 ? state.card : undefined}
    />
  );
}

const RANGES: Partial<Record<keyof State, [number, number, number]>> = { blend: [0, 1, 0.01], t: [0, 1, 0.002], x: [-0.4, 0.4, 0.01], y: [-0.4, 0.4, 0.01], z: [-0.9, -0.2, 0.01], yaw: [-1.5, 1.5, 0.02], pitch: [-1.5, 1.5, 0.02], card: [-1, 0.8, 0.02] };

export function HandsPreview({ initial }: { initial: Record<string, string> }) {
  const reduced = usePrefersReducedMotion();
  const [state, setState] = useState<State>(() => {
    const s: State = { mode: "pose", pose: "rest", to: "rest", blend: 0, task: "nut", climb: "ice", t: 0, x: 0.05, y: -0.08, z: -0.45, yaw: 0, pitch: 0, side: "right", view: "eye", sheet: "", bench: "", dpr: 0, light: "day", quality: "full", card: -1 };
    for (const [k, v] of Object.entries(initial)) if (k in s) (s as unknown as Record<string, unknown>)[k] = typeof s[k as keyof State] === "number" ? Number(v) : v;
    if (!initial.to) s.to = s.pose;
    return s;
  });
  const [playing, setPlaying] = useState(false);
  const [info, setInfo] = useState("");
  const set = (patch: Partial<State>) => setState((s) => ({ ...s, ...patch }));

  const seconds = state.mode === "task" ? TASKS[state.task].duration : ROUTES[state.climb].duration;
  const run = playing && !reduced && (state.mode === "task" || state.mode === "climb");
  useEffect(() => {
    if (!run) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setState((s) => ({ ...s, t: (s.t + dt / seconds) % 1 }));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [run, seconds]);

  const pick = <K extends keyof State>(k: K, options: readonly string[], label: string = k) => (
    <label className={styles.field}>
      {label}
      <select value={String(state[k])} onChange={(e) => set({ [k]: e.target.value } as Partial<State>)}>
        {options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    </label>
  );
  const slide = (k: keyof typeof RANGES) => (
    <label className={styles.field}>
      {k} {Number(state[k]).toFixed(2)}
      <input type="range" min={RANGES[k]![0]} max={RANGES[k]![1]} step={RANGES[k]![2]} value={Number(state[k])} onChange={(e) => set({ [k]: Number(e.target.value) })} />
    </label>
  );
  const component = state.mode === "pose" || state.mode === "target";

  return (
    <div className={styles.page} style={{ background: SHEETS[state.light].sky }} data-lenis-prevent>
      <Canvas flat dpr={state.dpr || [1, 2]} frameloop={state.bench ? "never" : state.sheet ? "demand" : "always"} camera={{ fov: FOV, near: 0.02, far: 20, position: [0, 0, 0] }} onCreated={({ camera }) => camera.lookAt(0, 0, -1)}>
        <color attach="background" args={[SHEETS[state.light].sky]} />
        {state.bench ? <Bench repeat={Number(state.bench)} quality={state.quality} aim={aim} onInfo={setInfo} /> : state.sheet ? <Sheet state={state} /> : component ? <Component state={state} still={reduced} /> : <Single state={state} onInfo={setInfo} />}
      </Canvas>
      {state.bench && <pre className={styles.panel}>{info}</pre>}
      {!state.sheet && !state.bench && (
        <div className={styles.panel}>
          <h1>Hands preview (dev only)</h1>
          <div className={styles.tabs}>
            {MODES.map((m) => (
              <button key={m} type="button" aria-pressed={state.mode === m} onClick={() => set({ mode: m })}>
                {m}
              </button>
            ))}
          </div>
          {component && (
            <>
              {pick("pose", POSE_NAMES)}
              {pick("to", POSE_NAMES, "blend to")}
              {slide("blend")}
              {pick("side", ["right", "left", "both"])}
              <p className={styles.note}>{POSES[state.pose].label}</p>
            </>
          )}
          {state.mode === "target" && (["x", "y", "z", "yaw", "pitch", "card"] as const).map((k) => <div key={k}>{slide(k)}</div>)}
          {state.mode === "task" && pick("task", TASK_NAMES)}
          {state.mode === "climb" && pick("climb", Object.keys(ROUTES), "route")}
          {!component && (
            <>
              {slide("t")}
              <button type="button" className={styles.play} disabled={reduced} onClick={() => setPlaying((p) => !p)}>
                {reduced ? "Playback off (reduced motion)" : playing ? "Pause" : "Play"}
              </button>
              <p className={styles.note}>{state.mode === "task" ? TASKS[state.task].label : ROUTES[state.climb].label}. {info}</p>
            </>
          )}
          {pick("view", Object.keys(VIEWS))}
          {pick("light", Object.keys(SHEETS))}
          {pick("quality", ["full", "lite"])}
        </div>
      )}
    </div>
  );
}
