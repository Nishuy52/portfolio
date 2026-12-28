"use client";

import { Component, type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { selectSceneConfig } from "@/lib/scene/sceneMode";
import { setSceneAvailable, useJourneyView } from "@/lib/scene/viewStore";
import { liftVeil, loaded } from "@/lib/loadingVeil";
import { ViewToggle } from "./ViewToggle";
import styles from "./SceneBackdrop.module.css";

/** The 3D chunk (three, R3F, shaders) loads only on the client, after the
 *  static page has rendered; the CSS gradient is the backdrop until then. */
const MountainScene = dynamic(
  () =>
    import("./MountainScene").then((scene) => {
      loaded("code");
      return scene;
    }),
  { ssr: false },
);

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
 * Fixed full-viewport backdrop behind the home page (SPEC §5, §9, §16), and
 * the control that switches its two views.
 *
 * - First person or progression: lib/scene/viewMode picks the default, the
 *   reader's own choice wins. Switching keeps the same canvas.
 * - Touch, narrow (< 768px) or low-power: lite scene (coarser meshes, fewer
 *   strokes, DPR <= 1.25). Moving between qualities remounts the scene (new
 *   Canvas); the context loss R3F forces on the old one is ignored.
 * - prefers-reduced-motion: progression as a still picture; first person,
 *   if picked, cuts from section to section.
 * - No WebGL, a renderer error, or a lost context the browser does not
 *   restore (MountainScene, lib/scene/contextLoss): the CSS gradient alone,
 *   the page laid out plainly, and no view control.
 * - Hidden tab: rendering stops (MountainScene).
 */
export function SceneBackdrop() {
  // Null on the server and while hydrating: the canvas and the control
  // appear only afterwards, so the static HTML paints without waiting.
  const view = useJourneyView();
  const webgl = useSyncExternalStore(noSubscribe, probeWebGL, () => false);
  const dpr = useSyncExternalStore(noSubscribe, () => window.devicePixelRatio || 1, () => 1);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const available = webgl && !failed;
  const hydrated = view !== null;
  useEffect(() => {
    if (!hydrated) return;
    loaded("page");
    setSceneAvailable(available);
  }, [hydrated, available]);
  useEffect(() => {
    if (hydrated && (ready || !available)) liftVeil();
  }, [hydrated, ready, available]);

  const config = view && selectSceneConfig({ webgl: available, ...view.env }, view.layout, dpr);

  return (
    <>
      <div className={styles.backdrop} aria-hidden="true">
        {view && config?.kind === "webgl" && (
          <SceneErrorBoundary onError={() => setFailed(true)}>
            <div className={styles.canvas} data-ready={ready ? "" : undefined}>
              <MountainScene
                key={config.quality}
                config={config}
                layout={view.layout}
                onReady={() => setReady(true)}
                onContextLost={() => setFailed(true)}
              />
            </div>
          </SceneErrorBoundary>
        )}
      </div>
      {view && available && <ViewToggle view={view.view} />}
    </>
  );
}
