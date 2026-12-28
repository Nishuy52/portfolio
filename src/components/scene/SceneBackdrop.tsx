"use client";

import { Component, type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { selectSceneConfig } from "@/lib/scene/sceneMode";
import { offersChoice } from "@/lib/scene/viewMode";
import { readEnvironment, setSceneAvailable, useJourneyView } from "@/lib/scene/viewStore";
import { liftVeil, loaded } from "@/lib/loadingVeil";
import { ViewToggle } from "./ViewToggle";
import styles from "./SceneBackdrop.module.css";

/** The 3D code (three, R3F, shaders); the CSS gradient, or the still over it
 *  (LoadingVeil), is the backdrop until it is there. */
const load = () =>
  import("./MountainScene").then((scene) => {
    loaded("code");
    return scene;
  });
const MountainScene = dynamic(load, { ssr: false });

/** Can this browser do WebGL2 at all? Whether it then gives us a context shows
 *  when the scene asks for one (SceneErrorBoundary): to try it out first would
 *  hold up the page twice, for a second or more each on a cold start. */
const hasWebGL = () => typeof WebGL2RenderingContext !== "undefined";

// Opened on the home page: the code and the mountain are sent for before the
// page is hydrated, and arrive while the context is being made.
if (typeof window !== "undefined" && window.location.pathname === "/" && hasWebGL()) {
  const config = selectSceneConfig({ webgl: true, ...readEnvironment() }, "wide");
  if (config.kind === "webgl") load().then((scene) => scene.prepareMountain(config.detail), () => {});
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
  const webgl = useSyncExternalStore(noSubscribe, hasWebGL, () => false);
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
      {view && available && offersChoice(view.env) && <ViewToggle view={view.view} />}
    </>
  );
}
