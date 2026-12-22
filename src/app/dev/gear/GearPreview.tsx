"use client";

import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { useEffect, useMemo, useState } from "react";
import { usePrefersReducedMotion } from "@/lib/useReducedMotion";
import styles from "./GearPreview.module.css";
import { SCENES, type Values } from "./scenes";

/** Seconds for one pass of the progress slider when playing. */
const PASS_SECONDS = 7;

export function GearPreview({ initial }: { initial: Record<string, string> }) {
  const still = usePrefersReducedMotion();
  const [piece, setPiece] = useState(initial.piece && initial.piece in SCENES ? initial.piece : "cam");
  const [edits, setEdits] = useState<Values>(initial);
  const [viewName, setViewName] = useState(initial.view ?? "");
  const [playing, setPlaying] = useState(false);
  const scene = SCENES[piece];
  const values = useMemo(() => {
    const v: Values = {};
    for (const [k, c] of Object.entries(scene.controls)) {
      const e = edits[k];
      if ("options" in c) v[k] = c.options.includes(String(e)) ? String(e) : c.value;
      else v[k] = e !== undefined && Number.isFinite(Number(e)) ? Number(e) : c.value;
    }
    return v;
  }, [scene, edits]);

  const animated = "progress" in scene.controls;
  const run = playing && animated && !still;
  useEffect(() => {
    if (!run) return;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setEdits((e) => ({ ...e, progress: (Number(e.progress ?? 0) + dt / PASS_SECONDS) % 1 }));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [run]);

  const { View } = scene;
  const close = scene.views && viewName in scene.views ? viewName : "";
  const shot = close && scene.views ? scene.views[close] : scene;
  const note = scene.note?.(values);
  return (
    <div className={styles.page} data-lenis-prevent>
      <div className={styles.panel}>
        <h1>Gear preview (dev only)</h1>
        <div className={styles.tabs}>
          {Object.entries(SCENES).map(([k, s]) => (
            <button key={k} type="button" aria-pressed={k === piece} onClick={() => setPiece(k)}>
              {s.label}
            </button>
          ))}
        </div>
        {scene.views && (
          <label className={styles.field}>
            view
            <select value={close} onChange={(e) => setViewName(e.target.value)}>
              <option value="">whole</option>
              {Object.keys(scene.views).map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        )}
        {Object.entries(scene.controls).map(([k, c]) => (
          <label key={k} className={styles.field}>
            {k} {"options" in c ? null : Number(values[k]).toFixed(c.step < 0.1 ? 3 : 1)}
            {"options" in c ? (
              <select value={String(values[k])} onChange={(e) => setEdits((x) => ({ ...x, [k]: e.target.value }))}>
                {c.options.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            ) : (
              <input type="range" min={c.min} max={c.max} step={c.step} value={Number(values[k])} onChange={(e) => setEdits((x) => ({ ...x, [k]: Number(e.target.value) }))} />
            )}
          </label>
        ))}
        {animated && (
          <button type="button" className={styles.play} disabled={still} onClick={() => setPlaying((p) => !p)}>
            {still ? "Playback off (reduced motion)" : playing ? "Pause" : "Play"}
          </button>
        )}
        {note && <p className={styles.note}>{note}</p>}
      </div>
      <div className={styles.canvas}>
        <Canvas key={`${piece}|${close}`} flat frameloop="demand" dpr={[1, 2]} camera={{ fov: 30, near: 0.01, far: 20, position: shot.camera }} aria-label={scene.label}>
          <color attach="background" args={["#F3EDE1"]} />
          <View v={values} still={still} />
          <OrbitControls makeDefault target={shot.target} enableDamping={!still} />
        </Canvas>
      </div>
    </div>
  );
}
