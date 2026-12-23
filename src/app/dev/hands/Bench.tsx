"use client";

/**
 * GPU time of the hands alone: the same frame drawn many times inside one
 * timer query, less the same number of bare clears. Results are the median,
 * in ms per frame, as text for reading off or copying.
 *   ?bench=24&quality=full   under load, at the GPU's full clock
 *   ?bench=1&quality=full    one frame at a time, as a quiet page draws it
 */

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { type Mesh, PerspectiveCamera, type Scene, type WebGLRenderer } from "three";
import type { HandQuality } from "@/lib/hands";
import { type Stage, createStage } from "./stage";

const ROUNDS = 40;
const CASES = ["clear", "both hands and tools", "hands only", "wash only", "outline only"] as const;
interface Timer {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

interface Run {
  i: number;
  waiting: { q: WebGLQuery; c: number }[];
  times: number[][];
}

function measure(r: Run, stage: Stage, gl: WebGLRenderer, scene: Scene, cam: PerspectiveCamera, repeat: number): string {
  const ctx = gl.getContext() as WebGL2RenderingContext;
  const ext = ctx.getExtension("EXT_disjoint_timer_query_webgl2") as Timer | null;
  if (!ext) return "no GPU timer here";
  // Two tools in ice: as much hand and tool as the climb ever shows.
  stage.showClimb("ice", 0.08);
  for (const c of stage.root.children) if (c !== stage.pair.object) c.visible = false;
  const bad = ctx.getParameter(ext.GPU_DISJOINT_EXT);
  r.waiting = r.waiting.filter(({ q, c }) => {
    if (!ctx.getQueryParameter(q, ctx.QUERY_RESULT_AVAILABLE)) return true;
    if (!bad) r.times[c].push(ctx.getQueryParameter(q, ctx.QUERY_RESULT) / 1e6 / repeat);
    ctx.deleteQuery(q);
    return false;
  });
  if (r.i < ROUNDS * CASES.length && r.waiting.length < 3) {
    const c = r.i++ % CASES.length;
    const { outline, propOutline, ...washes } = stage.pair.materials;
    for (const m of Object.values(washes)) m.visible = c !== 4;
    outline.visible = propOutline.visible = c !== 3;
    stage.pair.object.traverse((o) => {
      if ((o as Mesh).isMesh && o.parent?.name.endsWith("tool")) o.visible = c !== 2;
    });
    stage.pair.object.visible = c > 0;
    const q = ctx.createQuery();
    ctx.beginQuery(ext.TIME_ELAPSED_EXT, q);
    for (let k = 0; k < repeat; k++) {
      gl.clear();
      gl.render(scene, cam);
    }
    ctx.endQuery(ext.TIME_ELAPSED_EXT);
    r.waiting.push({ q, c });
    for (const m of Object.values(stage.pair.materials)) m.visible = true;
    stage.pair.object.visible = true;
  }
  const at = (list: number[], share: number) => [...list].sort((a, b) => a - b)[Math.floor(list.length * share)] ?? NaN;
  const [bare] = r.times;
  return `${gl.domElement.width}x${gl.domElement.height}, ${r.i}/${ROUNDS * CASES.length}\n` + CASES.map((name, c) => `${name}: ${(at(r.times[c], 0.5) - (c ? at(bare, 0.5) : 0)).toFixed(3)} (quarter ${(at(r.times[c], 0.25) - (c ? at(bare, 0.25) : 0)).toFixed(3)})`).join("\n") + `\ntriangles ${gl.info.render.triangles}`;
}

export function Bench({ repeat, quality, aim, onInfo }: { repeat: number; quality: HandQuality; aim: (cam: PerspectiveCamera, view: string, aspect: number) => void; onInfo: (s: string) => void }) {
  const stage = useMemo(() => createStage(quality), [quality]);
  useEffect(() => () => stage.dispose(), [stage]);
  const { gl, scene, size } = useThree();
  const run = useRef<Run>({ i: 0, waiting: [], times: CASES.map(() => []) });
  // Its own clock: a page behind another one gets no animation frames.
  const advance = useThree((s) => s.advance);
  useEffect(() => {
    const id = setInterval(() => advance(performance.now()), 30);
    return () => clearInterval(id);
  }, [advance]);
  useFrame(() => {
    const cam = new PerspectiveCamera();
    aim(cam, "eye", size.width / size.height);
    onInfo(measure(run.current, stage, gl, scene, cam, repeat));
  }, 1);
  return <primitive object={stage.root} />;
}
