"use client";

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { loaded } from "@/lib/loadingVeil";
import { type Group, MathUtils, type Mesh, type Object3D, type PerspectiveCamera, type RenderItem, SphereGeometry, Vector3 } from "three";
import { getPageProgress, getTimeOfDay, skyColorAt, subscribePageProgress } from "@/lib/timeOfDay";
import { setClimbSegment } from "@/lib/scene/climbSegment";
import { getScene, setScene } from "@/lib/scene/climbView";
import {
  STAGE_SCALE,
  STEPS_LAYOUT,
  END_AZIMUTH,
  type Viewport,
  WIDE_FOV,
  cameraPoseAt,
  figureAlpha,
  iconScale,
  journeyAt,
  lensShift,
  plannedOf,
  progressionAt,
  stepOf,
} from "@/lib/scene/journey";
import { groundInView, isCovered } from "@/lib/scene/inView";
import { PARTS, mountainJob } from "@/lib/scene/jobs";
import { DEFAULT_LAYOUT, segmentAt } from "@/lib/scene/route";
import { type LeaderLight, gazeLampAt, leaderLightAt } from "@/lib/scene/leaderLight";
import { belayHands } from "@/lib/scene/leaderRope";
import { type Vec3, turnBy } from "@/lib/scene/math";
import { SECOND_PATH, SECOND_WAY, getRidge } from "@/lib/scene/placements";
import { NO_STOPS, stopsAt } from "@/lib/scene/stops";
import { measurePage } from "@/lib/scene/measurePage";
import { scenePaletteAt } from "@/lib/scene/scenePalette";
import { type SceneConfig, type SceneDetail, createFrameMonitor, lowerDpr } from "@/lib/scene/sceneMode";
import { RESTORE_TIMEOUT_MS, createContextLossTracker } from "@/lib/scene/contextLoss";
import { type Draftsman, createDraftsman } from "@/lib/scene/draftsman";
import type { MountainDrawing } from "@/lib/scene/mountain";
import { VALLEY_SUNRISE, daySun, sunAt, wideSunrise } from "@/lib/scene/sun";
import { trailFrom } from "@/lib/scene/trail";
import type { JourneyLayout } from "@/lib/scene/viewMode";
import { viewerHeight } from "@/lib/scene/scenery";
import { ClimberCloseUp, type CloseUp } from "./ClimberCloseUp";
import { ClimberFigure, type FigureView } from "./ClimberFigure";
import { DepthBreak, FirstPersonGround, SCENERY_SCALE } from "./FirstPersonGround";
import { HeadlampGlow } from "./HeadlampGlow";
import { SecondClimber, type SecondView } from "./SecondClimber";
import { sampleRig } from "@/lib/rigs/sample";
import { WideMountain } from "./WideMountain";
import { useWarmUp } from "./warmUp";
import { type ItemCards, createItemCards } from "./itemCards";
import { applyGaze, applyPalette, applyView, createSceneUniforms, createSkyMaterial } from "./materials";

/** Gear and hands: fetched once the first picture is there. */
const GearPass = lazy(() => import("./GearPass").then((m) => ({ default: m.GearPass })));

type WebGLConfig = Extract<SceneConfig, { kind: "webgl" }>;

/** Damping of the journey (1/s). Low = weighty and deliberate (SPEC §3). */
const DAMPING = { walk: 5, steps: 2.4, wide: 2.8 } as const;
/** Jumps longer than this many screens (a link to a card, a dragged scroll
 *  bar) cut to just short of the target instead of racing up the route. */
const CUT_SCREENS = { walk: 2.2, steps: 7, wide: Infinity, zoom: 5 } as const;
/** While the camera comes and goes, it covers no more than this many screens
 *  of scroll a second. */
const MAX_ZOOM_SPEED = 1.3;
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

/** The second, while the view pulls back: on the rope that runs from the
 *  Munter at the last belay. */
function secondNow(opacity: number): SecondView | null {
  const { journey, stops } = getScene();
  if (journey.second === null) return null;
  const { from, to } = SECOND_WAY;
  const { ropeIn } = sampleRig("last-belay", stops.progress["last-belay"] ?? 1);
  return {
    path: SECOND_PATH,
    progress: (journey.second - from) / (to - from),
    ropeTo: ropeIn ? [...ropeIn] : getRidge().stance.masterPoint,
    past: belayHands(journey).load,
    opacity,
    still: false,
  };
}

interface SceneProps {
  config: WebGLConfig;
  /** How the page is laid out: which view, and how it is driven. */
  layout: JourneyLayout;
  onReady: () => void;
  onSlow: () => void;
  onContextLost: () => void;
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

function drawMountain(detail: SceneDetail) {
  const draftsman = createDraftsman();
  const drawing = draftsman.request("mountain", mountainJob(detail).ask);
  void drawing.then(() => loaded("drawing"));
  return { detail, draftsman, drawing };
}
/** Begun before there was a scene to put it in; the first scene takes it. */
let early: ReturnType<typeof drawMountain> | null = null;
export function prepareMountain(detail: SceneDetail): void {
  early ??= drawMountain(detail);
}

/** Waits for the worker to draw the mountain; the CSS backdrop is on screen
 *  until the first frame of it (onReady). */
/** Everything here keeps to its `renderOrder`; within one, the nearest first,
 *  so that what is hidden is not painted. */
const nearestFirst = (a: RenderItem, b: RenderItem) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.z - b.z || a.id - b.id;

function ClimbScene({ onContextLost, ...props }: SceneProps) {
  useContextLossGuard(onContextLost);
  const { detail } = props.config;
  const [drawn, setDrawn] = useState<{ draftsman: Draftsman; drawing: MountainDrawing } | null>(null);
  useEffect(() => {
    const { draftsman, drawing } = early?.detail === detail ? early : drawMountain(detail);
    if (early && early.draftsman !== draftsman) early.draftsman.dispose();
    early = null;
    void drawing.then((drawing) => setDrawn({ draftsman, drawing }));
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
  const groundRef = useRef<Group>(null);
  const stageRef = useRef<Group>(null);
  const sceneryRef = useRef<Group>(null);
  const stageBreakRef = useRef<Mesh>(null);
  const groundBreakRef = useRef<Mesh>(null);
  const standRef = useRef<Group>(null);
  const closeUpRef = useRef<CloseUp>(null);
  const figures = useRef<FigureView>({ opacity: 1, scale: 1, onStage: false, second: null });
  /** The leader's lamp on the way in, and on the rock at the foot. */
  const light = useRef<LeaderLight | null>(null);
  /** The second is drawn and goes with the leader. */
  const peopleAlpha = useRef(1);
  const second = useCallback(() => secondNow(peopleAlpha.current), []);
  // Mutable per-frame state, never React state.
  const state = useRef({
    layout: DEFAULT_LAYOUT,
    cardRight: undefined as number | undefined,
    itemCards: null as ItemCards | null,
    progress: -1,
    /** The last picture was drawn in first person; null before the first. */
    drawnInside: null as boolean | null,
    window: [0, 0],
    moving: false,
    target: 0,
    readySent: false,
    lightKey: "",
    monitor: createFrameMonitor(),
  });

  // Shaders compile in the background; drawing before they are ready would
  // block the main thread for most of a second.
  const [compiled, setCompiled] = useState(false);
  /** The first picture is on screen. */
  const [pictured, setPictured] = useState(false);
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
  const [parts] = useState(() => new Map<string, Object3D>());
  const has = useCallback((name: string) => parts.has(name), [parts]);
  /** In first person: where the reader has scrolled to. */
  const wanted = useCallback(() => {
    const { layout } = state.current;
    const progress = getPageProgress();
    return pageLayout === "steps" ? journeyAt(stepOf(segmentAt(progress, layout)), STEPS_LAYOUT) : journeyAt(progress, layout);
  }, [pageLayout]);
  /** Nothing is missing from the picture there. Where something is, the wide
   *  mountain stands in, and the cards are where the page has them. */
  const [groundReady, setGroundReady] = useState(false);
  const mode = wantsFirstPerson && groundReady ? pageLayout : "wide";

  useEffect(() => {
    const s = state.current;
    const view = (): Viewport => ({ width: window.innerWidth, height: window.innerHeight, cardRight: s.cardRight });
    s.progress = -1;
    s.itemCards = mode === "walk" ? createItemCards() : null;
    const retarget = (progress: number) => {
      const segment = segmentAt(progress, s.layout);
      s.target = motion === "static" ? 0 : mode === "steps" ? stepOf(segment) : progress;
      setClimbSegment(segment);
    };
    // The light is set just before (TimeOfDayController).
    const onScroll = (progress: number) => {
      retarget(progress);
      if (motion === "static") {
        // The camera never moves: draw only when the light would change.
        const tod = getTimeOfDay();
        const key = lightKey(tod, sunFor(tod, mode !== "wide", window.innerWidth, window.innerHeight));
        if (key === s.lightKey) return;
        s.lightKey = key;
      }
      invalidate();
    };
    const remeasure = () => {
      ({ layout: s.layout, cardRight: s.cardRight } = measurePage(pageLayout === "walk"));
      s.itemCards?.measure(view());
      const { innerWidth, innerHeight, scrollY } = window;
      const [was, high] = s.window;
      const max = document.documentElement.scrollHeight - innerHeight;
      retarget(max > 0 ? Math.min(1, scrollY / max) : 0);
      // In another window the page is another length: the same place on it is
      // no way to go. (The address bar of a phone is no other window.)
      if (innerWidth !== was || Math.abs(innerHeight - high) > 0.2 * high) s.progress = -1;
      s.window = [innerWidth, innerHeight];
      invalidate();
    };

    remeasure();
    const unsubscribe = subscribePageProgress(onScroll);
    // Layout only (no scroll listener: scroll arrives through the store).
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

  useWarmUp();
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

    // After a jump the ground there may not be drawn yet: the wide mountain
    // stands in from this very frame on.
    const asked = mode === "wide" ? wanted() : journeyAt(s.progress, plan);
    const ready = !wantsFirstPerson || isCovered(asked, PARTS, has);
    if (wantsFirstPerson && ready !== groundReady) setGroundReady(ready);
    const firstPerson = mode !== "wide" && ready;
    const journey = firstPerson ? asked : progressionAt(mode === "wide" ? s.progress : getPageProgress(), s.layout);
    // A change of view is a cut, softened: the new picture fades in. At the
    // top of the page both views are the same one. What only stands in is there
    // at once: fading in, it would leave the sky empty.
    if (ready && s.drawnInside !== null && s.drawnInside !== firstPerson && getPageProgress() > 0.01) {
      three.gl.domElement.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 450, easing: "ease-out" });
    }
    s.drawnInside = firstPerson;
    const view: Viewport = { width, height, cardRight: s.cardRight };
    const pose = cameraPoseAt(journey, trail, view);
    camera.position.set(...pose.position);
    camera.lookAt(...pose.target);
    camera.fov = pose.fov;
    camera.near = pose.near;
    camera.setViewOffset(width, height, (-pose.shift * width) / 2, 0, width, height);
    camera.updateMatrixWorld();
    if (firstPerson) s.itemCards?.place(journey, view);

    // Gear stays at the belay while the view pulls back, and goes with it.
    const inside = firstPerson && !pose.wide;
    const gear = inside || (journey.frame === "end" && pose.stageAlpha > 0.35);
    const stops = !firstPerson ? NO_STOPS : stopsAt(s.progress, plannedOf(plan), plan.screen, journey);
    setScene({ journey, stops, inside, gear, clearLeftOf: s.itemCards?.clearLeftOf(journey, stops.current, view) });

    // The two drawings. They change over behind the helmet.
    const { stageAlpha, wide } = pose;
    const seen = groundInView(journey);
    const walked = journey.second === null ? null : SECOND_PATH.at(journey.second - SECOND_WAY.from).position;
    figures.current = {
      opacity: figureAlpha(pose),
      scale: iconScale(pose.distance / STAGE_SCALE),
      onStage: stageAlpha > 0,
      second: walked && (walked.map((v, i) => pose.stage[i] + v * STAGE_SCALE) as Vec3),
    };
    peopleAlpha.current = pose.wide ? pose.climber : 1;
    const stageGroup = stageRef.current!;
    stageGroup.position.set(...pose.stage);
    stageGroup.visible = stageAlpha > 0 || pose.shade > 0;
    groundRef.current!.visible = stageAlpha > 0;
    const scenery = sceneryRef.current!;
    scenery.visible = !wide;
    scenery.position.copy(camera.position);
    scenery.position.y -= viewerHeight(journey.eye[1] / 47) * SCENERY_SCALE;
    wideRef.current!.visible = wide;
    stageBreakRef.current!.visible = wide && stageGroup.visible;
    groundBreakRef.current!.visible = !wide && seen.scenery;
    applyView(uniforms, three.gl, pose);
    // The climber faces the way they are going.
    const stand = standRef.current!;
    stand.position.set(...pose.climberAt).sub(offset.set(...turnBy(pose.climberFacing, pose.climberAt)));
    stand.rotation.y = pose.climberFacing;
    closeUpRef.current?.show(pose, journey.frame === "end" ? "belay" : "reach");
    const tod = getTimeOfDay();
    light.current = leaderLightAt(journey, pose, trail, height, tod);
    applyGaze(uniforms, gazeLampAt(pose, tod));
    applyPalette(uniforms, scenePaletteAt(tod), skyColorAt(tod), sunFor(tod, firstPerson, width, height));
    // The dome travels with the camera so it never parallaxes.
    skyRef.current?.position.copy(camera.position);

    if (motion !== "static" && s.monitor.frame(now)) onSlow();
    if (busy) invalidate();
    if (compiled && !s.readySent) {
      s.readySent = true;
      requestAnimationFrame(onReady);
      setPictured(true);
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
      <ClimberFigure trail={trail} uniforms={uniforms} view={figures} />
      <DepthBreak meshRef={stageBreakRef} order={6} />
      {groundWanted && <HeadlampGlow draftsman={draftsman} uniforms={uniforms} light={light} />}
      <group ref={sceneryRef} name="scenery" scale={SCENERY_SCALE} visible={false} />
      <DepthBreak meshRef={groundBreakRef} order={10} />
      {/* First person, in metres: x right, y up, -z into the mountain; on
          the walls a point (u, v, w) is at `onStage` (lib/scene/face). */}
      <group ref={stageRef} name="first-person-stage" scale={STAGE_SCALE} visible={false}>
        <group ref={groundRef} name="first-person-ground">
          {groundWanted && (
            <FirstPersonGround
              detail={detail}
              draftsman={draftsman}
              uniforms={uniforms}
              outlinePx={outlinePx}
              sceneryRef={sceneryRef}
              parts={parts}
              wanted={wanted}
            />
          )}
        </group>
        <group ref={standRef} name="climber-stand">
          {groundWanted && <ClimberCloseUp ref={closeUpRef} draftsman={draftsman} uniforms={uniforms} outlinePx={outlinePx} />}
        </group>
        {/* Seen only while the view pulls back from the last belay. */}
        {groundWanted && <SecondClimber draftsman={draftsman} uniforms={uniforms} outlinePx={outlinePx} view={second} />}
      </group>
      {groundWanted && pictured && (
        <Suspense>
          <GearPass stageRef={stageRef} quality={config.quality} hands={motion !== "cut" && motion !== "static"} />
        </Suspense>
      )}
    </group>
  );
}

/** A ResizeObserver that also reports at once. The browser's own waits for the
 *  next frame, which on a first visit can be most of a second away; R3F makes
 *  no renderer before it knows the size. */
class SizeAtOnce implements ResizeObserver {
  private readonly later: ResizeObserver;
  constructor(private readonly report: ResizeObserverCallback) {
    this.later = new ResizeObserver(report);
  }
  observe(target: Element, options?: ResizeObserverOptions): void {
    this.later.observe(target, options);
    this.report([], this);
  }
  unobserve(target: Element): void {
    this.later.unobserve(target);
  }
  disconnect(): void {
    this.later.disconnect();
  }
}
const RESIZE = { polyfill: SizeAtOnce };

export default function MountainScene({
  config,
  layout,
  onReady,
  onContextLost,
}: {
  config: WebGLConfig;
  layout: JourneyLayout;
  onReady: () => void;
  onContextLost: () => void;
}) {
  const [dpr, setDpr] = useState(config.maxDpr);
  return (
    <Canvas
      dpr={dpr}
      resize={RESIZE}
      frameloop="demand"
      flat
      gl={{ antialias: true, alpha: false, powerPreference: "default" }}
      camera={{ fov: WIDE_FOV, near: 1, far: 4000 }}
      onCreated={({ gl }) => {
        gl.setTransparentSort(nearestFirst);
        // Reading the log of each shader back holds up the frame it is first
        // used in.
        gl.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
      }}
      aria-hidden="true"
    >
      <ClimbScene
        config={config}
        layout={layout}
        onReady={onReady}
        onSlow={() => setDpr((d) => lowerDpr(d))}
        onContextLost={onContextLost}
      />
    </Canvas>
  );
}
