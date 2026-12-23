"use client";

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { type Group, MathUtils, type Mesh, type PerspectiveCamera, SphereGeometry, Vector3 } from "three";
import { getTimeOfDay, skyColorAt, subscribeTimeOfDay } from "@/lib/timeOfDay";
import { setClimbSegment } from "@/lib/scene/climbSegment";
import { setJourney } from "@/lib/scene/climbView";
import {
  type CardGroup,
  STAGE_SCALE,
  STEPS_LAYOUT,
  END_AZIMUTH,
  type Viewport,
  WIDE_FOV,
  cameraPoseAt,
  figureAlpha,
  journeyAt,
  lensShift,
  progressionAt,
  stepOf,
  turnBy,
} from "@/lib/scene/journey";
import { groundInView } from "@/lib/scene/inView";
import { DEFAULT_LAYOUT, type RouteLayout, layoutFromBoxes, segmentAt } from "@/lib/scene/route";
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
import { VALLEY_SUNRISE, daySun, sunAt, wideSunrise } from "@/lib/scene/sun";
import { trailFrom } from "@/lib/scene/trail";
import type { JourneyLayout } from "@/lib/scene/viewMode";
import { viewerHeight } from "@/lib/scene/scenery";
import { ClimberCloseUp, type CloseUp } from "./ClimberCloseUp";
import { ClimberFigure } from "./ClimberFigure";
import { DepthBreak, FirstPersonGround, SCENERY_SCALE } from "./FirstPersonGround";
import { WideMountain } from "./WideMountain";
import { type ItemCards, createItemCards } from "./itemCards";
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
const DAMPING = { walk: 5, steps: 2.4, wide: 2.8 } as const;
/** Jumps longer than this many screens (a link to a card, a dragged scroll
 *  bar) cut to just short of the target instead of racing up the route. */
const CUT_SCREENS = { walk: 2.2, steps: 7, wide: Infinity, zoom: 5 } as const;
/** While the camera comes and goes, it covers no more than this many screens
 *  of scroll a second. */
const MAX_ZOOM_SPEED = 1.7;
const CUT_LEAD_SCREENS = 0.3;
const offset = new Vector3();

/** Everything the light uniforms are written from at `tod`, as a string:
 *  colours are whole sRGB values, so a scroll step that leaves them (and the
 *  sun, fog and line opacity, to 0.01) unchanged would draw the same frame. */
function lightKey(tod: number, sun: ReturnType<typeof sunAt>): string {
  const p = scenePaletteAt(tod);
  const numbers = [...sun.direction, sun.elevation * 10, sun.discStrength, p.dawn, p.blush, p.glowStrength, p.fogDensity * 1000, p.lineAlpha, p.negative].map((n) => n.toFixed(2));
  return [skyColorAt(tod), ...Object.values(p).filter((v) => typeof v === "string"), ...numbers].join();
}

/** The sun in this view and window (sun.ts). */
function sunFor(tod: number, firstPerson: boolean, width: number, height: number) {
  const across = Math.tan(MathUtils.degToRad(WIDE_FOV / 2)) * (width / height);
  const shift = 0.86 * lensShift(width);
  const day = daySun(width, across, shift, -END_AZIMUTH);
  return sunAt(tod, firstPerson ? VALLEY_SUNRISE : wideSunrise(width, across, shift), day, !firstPerson);
}

/** Where every section, its card, and in the walk every card along the
 *  way sit in scroll progress; and the right edge of the cards. */
function measurePage(walk: boolean): { layout: RouteLayout; cardRight: number } {
  const root = document.documentElement;
  const boxOf = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { top: r.top + window.scrollY, height: r.height };
  };
  let cardRight = 0;
  const boxes = [...document.querySelectorAll<HTMLElement>("[data-segment]")].map((el) => {
    const card = el.querySelector("[data-card]");
    if (card && el.id === "p1") cardRight = card.getBoundingClientRect().right;
    return { id: el.id, ...boxOf(el), ...(card && { card: boxOf(card) }) };
  });
  const along = (group: CardGroup) => (walk ? [...document.querySelectorAll(`[data-way-item="${group}"]`)].map(boxOf) : []);
  return {
    layout: layoutFromBoxes(boxes, window.innerHeight, root.scrollHeight - window.innerHeight, along("glacier"), along("ridge")),
    cardRight: cardRight / window.innerWidth,
  };
}

interface SceneProps {
  config: WebGLConfig;
  /** How the page is laid out: which view, and how it is driven. */
  layout: JourneyLayout;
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
  layout: pageLayout,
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
  const sceneryRef = useRef<Group>(null);
  const stageBreakRef = useRef<Mesh>(null);
  const groundBreakRef = useRef<Mesh>(null);
  const standRef = useRef<Group>(null);
  const closeUpRef = useRef<CloseUp>(null);
  const figureOpacity = useRef(1);
  // Mutable per-frame state, never React state.
  const state = useRef({
    layout: DEFAULT_LAYOUT,
    cardRight: undefined as number | undefined,
    /** In first person now. Until its ground is drawn, the wide mountain
     *  stands in. */
    firstPerson: false,
    itemCards: null as ItemCards | null,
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

  // The ground is drawn the first time first person is asked for, and kept.
  const wantsFirstPerson = pageLayout !== "wide";
  const [groundWanted, setGroundWanted] = useState(wantsFirstPerson);
  if (wantsFirstPerson && !groundWanted) setGroundWanted(true);
  const [groundReady, setGroundReady] = useState(false);
  const onGroundReady = useCallback(() => setGroundReady(true), []);
  const mode = wantsFirstPerson && groundReady ? pageLayout : "wide";

  useEffect(() => {
    const s = state.current;
    const view = (): Viewport => ({ width: window.innerWidth, height: window.innerHeight, cardRight: s.cardRight });
    // A change of view is a cut, softened: the new picture fades in. At the
    // top of the page both views are the same one.
    if (s.progress >= 0 && (mode !== "wide") !== s.firstPerson && getTimeOfDay() > 0.01) {
      get().gl.domElement.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 450, easing: "ease-out" });
    }
    s.firstPerson = mode !== "wide";
    s.progress = -1;
    s.itemCards = mode === "walk" ? createItemCards() : null;
    const retarget = (tod: number) => {
      const segment = segmentAt(tod, s.layout);
      s.target = motion === "static" ? 0 : mode === "steps" ? stepOf(segment) : tod;
      setClimbSegment(segment);
    };
    const onTod = (tod: number) => {
      retarget(tod);
      if (motion === "static") {
        // The camera never moves: draw only when the light would change.
        const key = lightKey(tod, sunFor(tod, mode !== "wide", window.innerWidth, window.innerHeight));
        if (key === s.lightKey) return;
        s.lightKey = key;
      } else {
        // The CSS colour variables transition on every change; follow them.
        s.followUntil = performance.now() + FOLLOW_MS;
      }
      invalidate();
    };
    const remeasure = () => {
      ({ layout: s.layout, cardRight: s.cardRight } = measurePage(pageLayout === "walk"));
      s.itemCards?.measure(view());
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
      s.itemCards?.release();
      s.itemCards = null;
      resizeObserver.disconnect();
      window.removeEventListener("resize", remeasure);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [motion, mode, pageLayout, get, invalidate, setFrameloop]);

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
    const plan = mode === "steps" ? STEPS_LAYOUT : s.layout;
    if (s.progress < 0 || motion === "static" || motion === "cut") {
      s.progress = s.target;
    } else {
      const gap = s.target - s.progress;
      const from = s.progress;
      if (Math.abs(gap) > CUT_SCREENS[mode] * plan.screen) {
        s.progress = s.target - Math.sign(gap) * CUT_LEAD_SCREENS * plan.screen;
      }
      s.progress = MathUtils.damp(s.progress, s.target, DAMPING[mode], delta);
      // A flick of the wheel does not throw the camera across the mountain.
      const { firstPerson } = journeyAt(from, plan);
      if (mode === "walk" && firstPerson > 0 && firstPerson < 1 && Math.abs(gap) < CUT_SCREENS.zoom * plan.screen) {
        const most = MAX_ZOOM_SPEED * plan.screen * delta;
        s.progress = from + MathUtils.clamp(s.progress - from, -most, most);
      }
      if (Math.abs(s.progress - s.target) > 2e-5) busy = true;
      else s.progress = s.target;
    }
    s.moving = busy;

    const journey = mode === "wide" ? progressionAt(s.progress, plan) : journeyAt(s.progress, plan);
    setJourney(journey);
    const view: Viewport = { width, height, cardRight: s.cardRight };
    const pose = cameraPoseAt(journey, trail, view);
    camera.position.set(...pose.position);
    camera.lookAt(...pose.target);
    camera.fov = pose.fov;
    camera.near = pose.near;
    camera.setViewOffset(width, height, (-pose.shift * width) / 2, 0, width, height);
    camera.updateMatrixWorld();
    s.itemCards?.place(journey, view);

    // The two drawings. They change over behind the helmet.
    const { stageAlpha, wide } = pose;
    const seen = groundInView(journey);
    figureOpacity.current = figureAlpha(pose);
    const stageGroup = stageRef.current!;
    stageGroup.position.set(...pose.stage);
    stageGroup.visible = stageAlpha > 0;
    rigRef.current!.position.set(...journey.eye);
    const scenery = sceneryRef.current!;
    scenery.visible = !wide;
    scenery.position.copy(camera.position);
    scenery.position.y -= viewerHeight(journey.eye[1] / 52) * SCENERY_SCALE;
    wideRef.current!.visible = wide;
    stageBreakRef.current!.visible = wide && stageAlpha > 0;
    groundBreakRef.current!.visible = !wide && seen.scenery;
    applyView(uniforms, three.gl, pose);
    // The climber faces the way they are going.
    const stand = standRef.current!;
    stand.position.set(...pose.climberAt).sub(offset.set(...turnBy(pose.climberFacing, pose.climberAt)));
    stand.rotation.y = pose.climberFacing;
    closeUpRef.current?.show(pose, journey.frame === "end" ? "belay" : "reach");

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
    const sun = sunFor(tod, s.firstPerson, width, height);
    applyPalette(uniforms, palette, zenith, sun);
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
      <DepthBreak meshRef={stageBreakRef} order={6} />
      <group ref={sceneryRef} name="scenery" scale={SCENERY_SCALE} visible={false} />
      <DepthBreak meshRef={groundBreakRef} order={10} />
      {/* First person, in metres: x right, y up, -z into the mountain; on
          the walls a point (u, v, w) is at `onStage` (lib/scene/face). `stage` is fixed to the ground;
          `rig` travels with the climber: origin at the eye, not turned. */}
      <group ref={stageRef} name="first-person-stage" scale={STAGE_SCALE} visible={false}>
        {groundWanted && (
          <FirstPersonGround
            detail={detail}
            draftsman={draftsman}
            uniforms={uniforms}
            outlinePx={outlinePx}
            sceneryRef={sceneryRef}
            onReady={onGroundReady}
          />
        )}
        <group ref={standRef} name="climber-stand">
          {groundWanted && <ClimberCloseUp ref={closeUpRef} draftsman={draftsman} uniforms={uniforms} outlinePx={outlinePx} />}
        </group>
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
  layout,
  onReady,
  onContextLost,
  stage,
  rig,
}: {
  config: WebGLConfig;
  layout: JourneyLayout;
  onReady: () => void;
  onContextLost: () => void;
  /** Things fixed to the ground in first person (placed gear), in metres. */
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
        layout={layout}
        onReady={onReady}
        onSlow={() => setDpr((d) => lowerDpr(d))}
        onContextLost={onContextLost}
        stage={stage}
        rig={rig}
      />
    </Canvas>
  );
}
