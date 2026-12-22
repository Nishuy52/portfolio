"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { BufferAttribute, type BufferGeometry, MathUtils, type Mesh, PlaneGeometry, SphereGeometry } from "three";
import { getTimeOfDay, skyColorAt, subscribeTimeOfDay } from "@/lib/timeOfDay";
import { setClimbSegment } from "@/lib/scene/climbSegment";
import {
  CAMERA_FOV,
  DEFAULT_STOPS,
  type SegmentStop,
  cameraPoseAt,
  routeAltitudeAt,
  segmentAt,
  steppedAltitudeAt,
  stopsFromLayout,
} from "@/lib/scene/route";
import {
  type ScenePalette,
  isLightRegime,
  mixScenePalette,
  scenePaletteAt,
} from "@/lib/scene/scenePalette";
import { type SceneConfig, createFrameMonitor, lowerDpr } from "@/lib/scene/sceneMode";
import { RESTORE_TIMEOUT_MS, createContextLossTracker } from "@/lib/scene/contextLoss";
import { createTerrain, gridCoordinate } from "@/lib/scene/terrain";
import { applyPalette, createSkyMaterial, createTerrainMaterial } from "./materials";

type WebGLConfig = Extract<SceneConfig, { kind: "webgl" }>;

/** Slightly longer than the 220ms CSS transition on the colour variables
 *  (globals.css). While it runs the sky follows the live computed --sky. */
const FOLLOW_MS = 300;
/** The crossover crossfade of the terrain colours, matching the CSS one. */
const CROSSFADE_MS = 220;
/** Camera damping (1/s). Low = weighty and deliberate (SPEC §3 motion). */
const DAMPING = { smooth: 2.2, stepped: 3, static: 0 } as const;

function buildTerrainGeometry(segments: number): BufferGeometry {
  const terrain = createTerrain();
  const geo = new PlaneGeometry(2, 2, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const jitter = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = gridCoordinate(pos.getX(i));
    const z = gridCoordinate(pos.getZ(i));
    pos.setXYZ(i, x, terrain.heightAt(x, z), z);
    jitter[i] = terrain.jitterAt(x, z);
  }
  geo.setAttribute("aJitter", new BufferAttribute(jitter, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Everything the light uniforms are written from at `tod`, as a string:
 *  colours are whole sRGB values, so a scroll step that leaves them (and the
 *  sun, fog and line opacity, to 0.01) unchanged would draw the same frame. */
function lightKey(tod: number): string {
  const p = scenePaletteAt(tod);
  const numbers = [...p.sun, p.glowStrength, p.fogDensity * 1000, p.lineAlpha].map((n) => n.toFixed(2));
  return [skyColorAt(tod), ...Object.values(p).filter((v) => typeof v === "string"), ...numbers].join();
}

/** Progress (0..1) at which each [data-segment] section is centred. */
function measureStops(): readonly SegmentStop[] {
  const root = document.documentElement;
  const boxes = [...document.querySelectorAll<HTMLElement>("[data-segment]")].map((el) => {
    const r = el.getBoundingClientRect();
    return { id: el.id, top: r.top + window.scrollY, height: r.height };
  });
  return stopsFromLayout(boxes, window.innerHeight, root.scrollHeight - window.innerHeight);
}

interface SceneProps {
  config: WebGLConfig;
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

function ClimbScene({ config, onReady, onSlow, onContextLost }: SceneProps) {
  useContextLossGuard(onContextLost);
  const invalidate = useThree((s) => s.invalidate);
  const setFrameloop = useThree((s) => s.setFrameloop);
  const camera = useThree((s) => s.camera);

  const geometry = useMemo(() => buildTerrainGeometry(config.segments), [config.segments]);
  const terrainMaterial = useMemo(() => createTerrainMaterial(config.quality), [config.quality]);
  const skyMaterial = useMemo(() => createSkyMaterial(), []);
  const skyGeometry = useMemo(() => new SphereGeometry(1500, 32, 16), []);

  useEffect(
    () => () => {
      geometry.dispose();
      terrainMaterial.dispose();
      skyMaterial.dispose();
      skyGeometry.dispose();
    },
    [geometry, terrainMaterial, skyMaterial, skyGeometry],
  );

  const skyRef = useRef<Mesh>(null);
  // Mutable per-frame state, never React state.
  const state = useRef({
    stops: DEFAULT_STOPS as readonly SegmentStop[],
    altitude: -1,
    targetAltitude: 0,
    tod: -1,
    light: isLightRegime(getTimeOfDay()),
    fadeFrom: null as ScenePalette | null,
    fadeStart: 0,
    followUntil: 0,
    readySent: false,
    lightKey: "",
    monitor: createFrameMonitor(),
  });

  useEffect(() => {
    const s = state.current;
    const retarget = (tod: number) => {
      if (config.motion === "static") s.targetAltitude = 0;
      else if (config.motion === "stepped") s.targetAltitude = steppedAltitudeAt(tod, s.stops);
      else s.targetAltitude = routeAltitudeAt(tod, s.stops);
      setClimbSegment(segmentAt(tod, s.stops));
    };
    const onTod = (tod: number) => {
      retarget(tod);
      if (config.motion === "static") {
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
      s.stops = measureStops();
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
  }, [config.motion, invalidate, setFrameloop]);

  useFrame((three, rawDelta) => {
    const s = state.current;
    const now = performance.now();
    let busy = false;

    // Camera. Clamp delta: after an idle gap the first on-demand frame
    // reports the whole gap, which would make the camera jump.
    const delta = Math.min(rawDelta, 1 / 30);
    if (s.altitude < 0 || config.motion === "static") {
      s.altitude = s.targetAltitude;
    } else {
      s.altitude = MathUtils.damp(s.altitude, s.targetAltitude, DAMPING[config.motion], delta);
      if (Math.abs(s.altitude - s.targetAltitude) > 1e-4) busy = true;
      else s.altitude = s.targetAltitude;
    }
    const pose = cameraPoseAt(s.altitude, three.size.width / Math.max(1, three.size.height));
    camera.position.set(...pose.position);
    camera.lookAt(...pose.target);

    // Light. Terrain colours follow the store's tod, with a short crossfade
    // when it crosses between the dark and light regimes.
    const tod = getTimeOfDay();
    const light = isLightRegime(tod);
    if (light !== s.light) {
      s.fadeFrom = config.motion === "static" ? null : scenePaletteAt(s.tod < 0 ? tod : s.tod);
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
    applyPalette(terrainMaterial, skyMaterial, palette, zenith);
    // The dome travels with the camera so it never parallaxes.
    skyRef.current?.position.copy(camera.position);

    if (config.motion !== "static" && s.monitor.frame(now)) onSlow();
    if (busy) invalidate();
    if (!s.readySent) {
      s.readySent = true;
      requestAnimationFrame(onReady);
    }
  });

  return (
    // Scene graph root of the climb. Phases 4–5 add the rope team and gear
    // under it; read the current segment from lib/scene/climbSegment.
    <group name="climb-root">
      <mesh ref={skyRef} geometry={skyGeometry} material={skyMaterial} frustumCulled={false} renderOrder={-1} />
      <mesh name="peak" geometry={geometry} material={terrainMaterial} />
    </group>
  );
}

export default function MountainScene({
  config,
  onReady,
  onContextLost,
}: {
  config: WebGLConfig;
  onReady: () => void;
  onContextLost: () => void;
}) {
  const [dpr, setDpr] = useState(config.maxDpr);
  return (
    <Canvas
      dpr={dpr}
      frameloop="demand"
      flat
      gl={{ antialias: config.quality === "full", alpha: false, powerPreference: "default" }}
      camera={{ fov: CAMERA_FOV, near: 1, far: 4000 }}
      aria-hidden="true"
    >
      <ClimbScene
        config={config}
        onReady={onReady}
        onSlow={() => setDpr((d) => lowerDpr(d))}
        onContextLost={onContextLost}
      />
    </Canvas>
  );
}
