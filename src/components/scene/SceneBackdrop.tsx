"use client";

import { Component, type ReactNode, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { useCoarsePointer, useMediaQuery, usePrefersReducedMotion } from "@/lib/useReducedMotion";
import { SMALL_VIEWPORT_PX, selectSceneConfig } from "@/lib/scene/sceneMode";
import styles from "./SceneBackdrop.module.css";

/** The 3D chunk (three, R3F, shaders) loads only on the client, after the
 *  static page has rendered; the CSS gradient is the backdrop until then. */
const MountainScene = dynamic(() => import("./MountainScene"), { ssr: false });

let webglSupport: boolean | undefined;
/** Can this browser create a WebGL2 context? Probed once, then released. */
function probeWebGL(): boolean {
  if (webglSupport === undefined) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      webglSupport = !!gl;
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      webglSupport = false;
    }
  }
  return webglSupport;
}

function isLowPower(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return (nav.hardwareConcurrency ?? 8) <= 2 || (nav.deviceMemory ?? 8) <= 2;
}

const noSubscribe = () => () => {};

/** Anything thrown while creating the renderer (blocked WebGL, driver
 *  errors) drops back to the CSS backdrop instead of breaking the page. */
class SceneErrorBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Fixed full-viewport backdrop behind the home page (SPEC §5, §9).
 *
 * - Desktop: the full scene; the camera follows scroll (damped).
 * - Touch, narrow (< 768px) or low-power: lite scene (coarser terrain, no
 *   ink outlines, DPR <= 1); the camera moves only segment to segment.
 * - prefers-reduced-motion: the camera never moves; a frame is drawn only
 *   when the light uniforms would change.
 * - No WebGL, a renderer error, or a lost context the browser does not
 *   restore (MountainScene, lib/scene/contextLoss): the CSS gradient alone.
 *   A mode change remounts the scene (new Canvas); the loss R3F forces on
 *   the old one is ignored.
 * - Hidden tab: rendering stops (MountainScene).
 */
export function SceneBackdrop() {
  const reducedMotion = usePrefersReducedMotion();
  const coarsePointer = useCoarsePointer();
  const smallViewport = useMediaQuery(`(max-width: ${SMALL_VIEWPORT_PX - 1}px)`, true);
  // Server snapshot false: the canvas never renders on the server or during
  // hydration, so the static HTML paints without waiting for WebGL.
  const webgl = useSyncExternalStore(noSubscribe, probeWebGL, () => false);
  const lowPower = useSyncExternalStore(noSubscribe, isLowPower, () => true);
  const dpr = useSyncExternalStore(noSubscribe, () => window.devicePixelRatio || 1, () => 1);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);

  const config = selectSceneConfig(
    { webgl: webgl && !failed, reducedMotion, coarsePointer, smallViewport, lowPower },
    dpr,
  );

  return (
    <div className={styles.backdrop} aria-hidden="true">
      {config.kind === "webgl" && (
        <SceneErrorBoundary onError={() => setFailed(true)}>
          <div className={styles.canvas} data-ready={ready ? "" : undefined}>
            <MountainScene
              key={`${config.quality}-${config.motion}`}
              config={config}
              onReady={() => setReady(true)}
              onContextLost={() => setFailed(true)}
            />
          </div>
        </SceneErrorBoundary>
      )}
    </div>
  );
}
