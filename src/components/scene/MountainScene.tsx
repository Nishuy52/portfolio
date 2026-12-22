"use client";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { type Group, MathUtils, type Mesh, type PerspectiveCamera, SphereGeometry } from "three";
import { getTimeOfDay, skyColorAt, subscribeTimeOfDay } from "@/lib/timeOfDay";
import { setClimbSegment } from "@/lib/scene/climbSegment";
import { setJourney } from "@/lib/scene/climbView";
import {
  EYE_DISTANCE,
  FACE_SCALE,
  WIDE_FOV,
  cameraPoseAt,
  dissolveAt,
  journeyAt,
  stageAt,
} from "@/lib/scene/journey";
import { DEFAULT_LAYOUT, type RouteLayout, layoutFromBoxes, segmentAt, steppedProgressAt } from "@/lib/scene/route";
import {
  type ScenePalette,
  isLightRegime,
  mixScenePalette,
  scenePaletteAt,
} from "@/lib/scene/scenePalette";
import { type SceneConfig, createFrameMonitor, lowerDpr } from "@/lib/scene/sceneMode";
import { RESTORE_TIMEOUT_MS, createContextLossTracker } from "@/lib/scene/contextLoss";
import { type Draftsman, createDraftsman } from "@/lib/scene/draftsman";
import type { MountainDrawing } from "@/lib/scene/mountain";
import { trailFrom } from "@/lib/scene/trail";
import { ClimberFigure } from "./ClimberFigure";
import { CloseUpFace, DepthBreak } from "./CloseUpFace";
import { WideMountain } from "./WideMountain";
import { applyPalette, applyView, createSceneUniforms, createSkyMaterial } from "./materials";

type WebGLConfig = Extract<SceneConfig, { kind: "webgl" }>;

/** Slightly longer than the 220ms CSS transition on the colour variables
 *  (globals.css). While it runs the sky follows the live computed --sky. */
const FOLLOW_MS = 300;
/** The crossover crossfade of the terrain colours, matching the CSS one.
 *  Its frames (and the sky follow's) mix the dark and light palettes, so
 *  they sit outside the steady-state envelope scenePalette.test.ts proves;
 *  they coincide with the CSS text crossfade by design. */
const CROSSFADE_MS = 220;
/** Damping of the journey (1/s). Low = weighty and deliberate (SPEC §3). */
const DAMPING = { smooth: 2.8, stepped: 2.6, static: 0 } as const;
/** Jumps longer than this many screens (a click on "P5") cut to just short
 *  of the target instead of replaying every fly-in on the way. */
const CUT_SCREENS = 2.5;
const CUT_LEAD_SCREENS = 0.3;

/** Everything the light uniforms are written from at `tod`, as a string:
 *  colours are whole sRGB values, so a scroll step that leaves them (and the
 *  sun, fog and line opacity, to 0.01) unchanged would draw the same frame. */
function lightKey(tod: number): string {
  const p = scenePaletteAt(tod);
  const numbers = [...p.sun, p.glowStrength, p.fogDensity * 1000, p.lineAlpha, p.negative].map((n) => n.toFixed(2));
  return [skyColorAt(tod), ...Object.values(p).filter((v) => typeof v === "string"), ...numbers].join();
}

/** Where every [data-segment] section sits in scroll progress. */
function measureLayout(): RouteLayout {
  const root = document.documentElement;
  const boxes = [...document.querySelectorAll<HTMLElement>("[data-segment]")].map((el) => {
    const r = el.getBoundingClientRect();
    return { id: el.id, top: r.top + window.scrollY, height: r.height };
  });
  return layoutFromBoxes(boxes, window.innerHeight, root.scrollHeight - window.innerHeight);
}

interface SceneProps {
  config: WebGLConfig;
  onReady: () => void;
  onSlow: () => void;
  onContextLost: () => void;
  stage?: ReactNode;
  rig?: ReactNode;
}

/**
 * Genuine context losses wait for one restore before falling back; the loss
 * R3F forces when it tears the Canvas down (a mode change remounts it) is
 * ignored. This cleanup runs before R3F's teardown calls forceContextLoss().
 */
function useContextLossGuard(onContextLost: () => void) {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  // Latest callback without re-running the effect (which resets the tracker).
  const fallback = useRef(onContextLost);
  useEffect(() => {
    fallback.current = onContextLost;
  }, [onContextLost]);
  useEffect(() => {
    const onContextLost = () => fallback.current();
    const canvas = gl.domElement;
    const tracker = createContextLossTracker();
    let timer = 0;
    const onLost = (e: Event) => {
      const action = tracker.lost();
      if (action === "ignore") return;
      if (action === "fallback") {
        onContextLost();
        return;
      }
      // Without preventDefault the browser never restores the context.
      e.preventDefault();
      timer = window.setTimeout(() => {
        if (tracker.timedOut() === "fallback") onContextLost();
      }, RESTORE_TIMEOUT_MS);
    };
    const onRestored = () => {
      window.clearTimeout(timer);
      // three re-initialises its GL state on restore; draw a fresh frame.
      if (tracker.restored()) invalidate();
    };
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    return () => {
      tracker.dispose();
      window.clearTimeout(timer);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
    };
  }, [gl, invalidate]);
}

/** Waits for the worker to draw the mountain; the CSS backdrop is on screen
 *  until the first frame of it (onReady). */
function ClimbScene({ onContextLost, ...props }: SceneProps) {
  useContextLossGuard(onContextLost);
  const { detail } = props.config;
  const [drawn, setDrawn] = useState<{ draftsman: Draftsman; drawing: MountainDrawing } | null>(null);
  useEffect(() => {
    const draftsman = createDraftsman();
    void draftsman
      .request("mountain", { terrainStep: detail.terrainStep, ink: detail.mountain })
      .then((drawing) => setDrawn({ draftsman, drawing }));
    return () => {
      draftsman.dispose();
      setDrawn(null);
    };
  }, [detail]);
  return drawn && <Journey {...props} {...drawn} />;
}

function Journey({
  config,
  onReady,
  onSlow,
  stage,
  rig,
  draftsman,
  drawing,
}: Omit<SceneProps, "onContextLost"> & { draftsman: Draftsman; drawing: MountainDrawing }) {
  const invalidate = useThree((s) => s.invalidate);
  const setFrameloop = useThree((s) => s.setFrameloop);
  const { motion, detail } = config;
  const outlinePx = config.quality === "full" ? 1.5 : 1.1;

  const trail = useMemo(() => trailFrom(drawing.trace), [drawing]);
  const uniforms = useMemo(() => createSceneUniforms(), []);
  const sky = useMemo(
    () => ({ geometry: new SphereGeometry(1500, 32, 16), material: createSkyMaterial(uniforms) }),
    [uniforms],
  );
  useEffect(() => () => Object.values(sky).forEach((x) => x.dispose()), [sky]);

  const skyRef = useRef<Mesh>(null);
  const wideRef = useRef<Group>(null);
  const stageRef = useRef<Group>(null);
  const rigRef = useRef<Group>(null);
  const depthBreakRef = useRef<Mesh>(null);
  const figureOpacity = useRef(1);
  // Mutable per-frame state, never React state.
  const state = useRef({
    layout: DEFAULT_LAYOUT,
    progress: -1,
    moving: false,
    target: 0,
    tod: -1,
    light: isLightRegime(getTimeOfDay()),
    fadeFrom: null as ScenePalette | null,
    fadeStart: 0,
    followUntil: 0,
    readySent: false,
    lightKey: "",
    monitor: createFrameMonitor(),
  });

  // Shaders compile in the background; drawing before they are ready would
  // block the main thread for most of a second.
  const [compiled, setCompiled] = useState(false);
  const get = useThree((s) => s.get);
  useEffect(() => {
    let live = true;
    const { gl, scene, camera } = get();
    void gl.compileAsync(scene, camera).then(() => {
      if (live) setCompiled(true);
    });
    return () => {
      live = false;
    };
  }, [get]);
  useEffect(() => {
    if (compiled) invalidate();
  }, [compiled, invalidate]);

  useEffect(() => {
    const s = state.current;
    const retarget = (tod: number) => {
      s.target = motion === "static" ? 0 : motion === "stepped" ? steppedProgressAt(tod, s.layout) : tod;
      setClimbSegment(segmentAt(tod, s.layout));
    };
    const onTod = (tod: number) => {
      retarget(tod);
      if (motion === "static") {
        // The camera never moves: draw only when the light would change.
        const key = lightKey(tod);
        if (key === s.lightKey) return;
        s.lightKey = key;
      } else {
        // The CSS colour variables transition on every change; follow them.
        s.followUntil = performance.now() + FOLLOW_MS;
      }
      invalidate();
    };
    const remeasure = () => {
      s.layout = measureLayout();
      retarget(getTimeOfDay());
      invalidate();
    };

    remeasure();
    const unsubscribe = subscribeTimeOfDay(onTod);
    // Layout only (no scroll listener: scroll arrives through the tod store).
    const resizeObserver = new ResizeObserver(remeasure);
    resizeObserver.observe(document.body);
    window.addEventListener("resize", remeasure);

    const onVisibility = () => {
      if (document.hidden) {
        setFrameloop("never");
      } else {
        setFrameloop("demand");
        invalidate();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      unsubscribe();
      resizeObserver.disconnect();
      window.removeEventListener("resize", remeasure);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [motion, invalidate, setFrameloop]);

  // Priority -1: before every other useFrame, so they all see this frame's
  // journey (children subscribe first). Only priorities > 0 take over
  // rendering from R3F.
  useFrame((three, rawDelta) => {
    const s = state.current;
    const now = performance.now();
    const camera = three.camera as PerspectiveCamera;
    const { width, height } = three.size;
    let busy = false;

    // Progress. After an idle gap the first on-demand frame reports the
    // whole gap, which would make the camera jump. While already moving,
    // count the real time, so a slow device does not trail the scroll.
    const delta = Math.min(rawDelta, s.moving ? 1 / 4 : 1 / 30);
    if (s.progress < 0 || motion === "static") {
      s.progress = s.target;
    } else {
      const gap = s.target - s.progress;
      if (Math.abs(gap) > CUT_SCREENS * s.layout.screen) {
        s.progress = s.target - Math.sign(gap) * CUT_LEAD_SCREENS * s.layout.screen;
      }
      s.progress = MathUtils.damp(s.progress, s.target, DAMPING[motion], delta);
      if (Math.abs(s.progress - s.target) > 2e-5) busy = true;
      else s.progress = s.target;
    }
    s.moving = busy;

    const journey = journeyAt(s.progress, s.layout);
    setJourney(journey);
    const pose = cameraPoseAt(journey, trail, { width, height });
    camera.position.set(...pose.position);
    camera.lookAt(...pose.target);
    camera.fov = pose.fov;
    camera.near = pose.near;
    camera.setViewOffset(width, height, (-pose.shift * width) / 2, 0, width, height);
    camera.updateMatrixWorld();

    // The two drawings, and the cross-dissolve between them.
    const placement = stageAt(journey, trail);
    const dissolve = dissolveAt(journey.firstPerson);
    figureOpacity.current = dissolve.figure;
    const stageGroup = stageRef.current!;
    stageGroup.position.set(...placement.origin);
    stageGroup.visible = dissolve.patchRadius > 0;
    rigRef.current!.position.set(0, journey.eyeV, EYE_DISTANCE);
    wideRef.current!.visible = dissolve.wide > 0;
    depthBreakRef.current!.visible = dissolve.wide > 0;
    applyView(uniforms, three.gl, dissolve.wide, journey.eyeV, dissolve.patchRadius);

    // Light. Terrain colours follow the store's tod, with a short crossfade
    // when it crosses between the dark and light regimes.
    const tod = getTimeOfDay();
    const light = isLightRegime(tod);
    if (light !== s.light) {
      s.fadeFrom = motion === "static" ? null : scenePaletteAt(s.tod < 0 ? tod : s.tod);
      s.fadeStart = now;
      s.light = light;
    }
    let palette = scenePaletteAt(tod);
    if (s.fadeFrom) {
      const t = Math.min(1, (now - s.fadeStart) / CROSSFADE_MS);
      palette = mixScenePalette(s.fadeFrom, palette, 1 - (1 - t) * (1 - t));
      if (t >= 1) s.fadeFrom = null;
      else busy = true;
    }
    s.tod = tod;
    // Sky zenith = the page's --sky, live while the CSS transition runs.
    let zenith = skyColorAt(tod);
    if (now < s.followUntil) {
      const live = getComputedStyle(document.documentElement).getPropertyValue("--sky").trim();
      if (live) zenith = live;
      busy = true;
    }
    applyPalette(uniforms, palette, zenith);
    // The dome travels with the camera so it never parallaxes.
    skyRef.current?.position.copy(camera.position);

    if (motion !== "static" && s.monitor.frame(now)) onSlow();
    if (busy) invalidate();
    if (compiled && !s.readySent) {
      s.readySent = true;
      requestAnimationFrame(onReady);
    }
  }, -1);

  return (
    <group name="climb-root" visible={compiled}>
      <mesh ref={skyRef} geometry={sky.geometry} material={sky.material} frustumCulled={false} renderOrder={-1} />
      <WideMountain
        groupRef={wideRef}
        drawing={drawing}
        uniforms={uniforms}
        outlinePx={outlinePx}
      />
      <ClimberFigure trail={trail} uniforms={uniforms} opacity={figureOpacity} />
      <DepthBreak meshRef={depthBreakRef} />
      {/* The close-up face in its own metres: x = u, y = v, z = out of the
          wall (lib/scene/face). `stage` is fixed to the wall; `rig` travels
          with the climber: origin at the eye, -z towards the wall. */}
      <group ref={stageRef} name="face-stage" scale={FACE_SCALE} visible={false}>
        {motion !== "static" && <CloseUpFace detail={detail.face} draftsman={draftsman} uniforms={uniforms} outlinePx={outlinePx} />}
        {stage}
        <group ref={rigRef} name="first-person-rig">
          {rig}
        </group>
      </group>
    </group>
  );
}

export default function MountainScene({
  config,
  onReady,
  onContextLost,
  stage,
  rig,
}: {
  config: WebGLConfig;
  onReady: () => void;
  onContextLost: () => void;
  /** Things fixed to the close-up face (placed gear), in face metres. */
  stage?: ReactNode;
  /** Things that move with the climber (hands, harness end of the rope). */
  rig?: ReactNode;
}) {
  const [dpr, setDpr] = useState(config.maxDpr);
  return (
    <Canvas
      dpr={dpr}
      frameloop="demand"
      flat
      gl={{ antialias: true, alpha: false, powerPreference: "default" }}
      camera={{ fov: WIDE_FOV, near: 1, far: 4000 }}
      aria-hidden="true"
    >
      <ClimbScene
        config={config}
        onReady={onReady}
        onSlow={() => setDpr((d) => lowerDpr(d))}
        onContextLost={onContextLost}
        stage={stage}
        rig={rig}
      />
    </Canvas>
  );
}
