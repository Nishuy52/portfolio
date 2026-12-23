"use client";

/**
 * The hands over the whole journey, on the real rock, scrubbed by hand.
 *   ?journey=1&px=4200      at that many pixels down a page 1440 x 900
 *   ?journey=1&s=11.3       at that many metres along the route
 *   ?journey=1&sheet=4100,4300,4500   a contact sheet of those places
 *   &cards=0  without the outlines of the cards   &quality=lite
 */

import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, createPortal, useFrame, useThree } from "@react-three/fiber";
import { type Group, MathUtils, type Mesh, type PerspectiveCamera, type RenderItem, Scene, SphereGeometry } from "three";
import { JourneyHands } from "@/components/hands/JourneyHands";
import { DepthBreak, FirstPersonGround, SCENERY_SCALE } from "@/components/scene/FirstPersonGround";
import { applyPalette, applyView, createSceneUniforms, createSkyMaterial } from "@/components/scene/materials";
import { StopRig, loadRig } from "@/components/scene/mounts";
import type { HandQuality } from "@/lib/hands";
import { routeAt } from "@/lib/hands/journey/route";
import { getScene, setScene } from "@/lib/scene/climbView";
import { type Draftsman, createDraftsman } from "@/lib/scene/draftsman";
import { lightAlong } from "@/lib/scene/light";
import { groundInView } from "@/lib/scene/inView";
import { STAGE_SCALE, cameraPoseAt, cardRightOf, itemPlacementAt, journeyAt, plannedOf, standOf } from "@/lib/scene/journey";
import type { MountainDrawing } from "@/lib/scene/mountain";
import { scenePaletteAt } from "@/lib/scene/scenePalette";
import { selectSceneConfig } from "@/lib/scene/sceneMode";
import { viewerHeight } from "@/lib/scene/scenery";
import { stopsAt } from "@/lib/scene/stops";
import { VALLEY_SUNRISE, sunAt } from "@/lib/scene/sun";
import { walkPage } from "@/lib/scene/testPage";
import { type Trail, trailFrom } from "@/lib/scene/trail";
import { getTimeOfDay, setTimeOfDay, skyColorAt } from "@/lib/timeOfDay";
import styles from "./HandsPreview.module.css";

const nearestFirst = (a: RenderItem, b: RenderItem) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.z - b.z || a.id - b.id;
const DETAIL = selectSceneConfig({ webgl: true, coarsePointer: false, smallViewport: false, lowPower: false, reducedMotion: false }, "walk");
const CARDS = { glacier: { n: 6, width: 432 }, ridge: { n: 4, width: 432 } } as const;

/** Where on the page the route is this long. */
function pixelsAt(s: number, height: number): number {
  const { layout, scrollMax } = walkPage(height);
  let [lo, hi] = [0, 1];
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (routeAt(journeyAt(mid, layout)) < s) lo = mid;
    else hi = mid;
  }
  return hi * scrollMax;
}

export function JourneyPreview({ initial }: { initial: Record<string, string> }) {
  const height = 900;
  const page = useMemo(() => walkPage(height), []);
  const [px, setPx] = useState(() => (initial.s ? pixelsAt(Number(initial.s), height) : Number(initial.px ?? 0.12 * page.scrollMax)));
  const [info, setInfo] = useState("");
  const [ready, setReady] = useState(false);
  const quality = (initial.quality === "lite" ? "lite" : "full") satisfies HandQuality;
  const progress = Math.min(1, Math.max(0, px / page.scrollMax));
  const cards = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLCanvasElement>(null);
  const sheet = useMemo(() => (initial.sheet ? { places: initial.sheet.split(",").map((v) => Number(v) / page.scrollMax), target } : null), [initial.sheet, page]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const by = { ArrowDown: 20, ArrowUp: -20, PageDown: 400, PageUp: -400 }[e.key];
      if (by && !(e.target instanceof HTMLInputElement)) setPx((v) => v + by);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className={styles.page} data-ready={ready}>
      <Canvas dpr={1} frameloop="demand" flat gl={{ alpha: false, antialias: true }} camera={{ fov: 60, near: 0.01, far: 4000 }} onCreated={({ gl }) => gl.setTransparentSort(nearestFirst)}>
        <Mountain sheet={sheet} progress={progress} layout={page.layout} quality={quality} cards={cards} onInfo={setInfo} onReady={setReady} />
      </Canvas>
      {sheet && <canvas ref={target} width={1440} height={900} style={{ position: "absolute", inset: 0, background: "#000" }} />}
      {!sheet && initial.cards !== "0" && <div ref={cards} />}
      <div className={styles.panel} style={{ top: "auto", bottom: 0, left: 0, right: 0, width: "auto", padding: "0.25rem 0.75rem" }}>
        <input type="range" min={0} max={page.scrollMax} step={4} value={px} onChange={(e) => setPx(Number(e.target.value))} style={{ width: "100%" }} aria-label="Scroll" />
        <pre style={{ margin: 0 }}>{`px ${px.toFixed(0)}  ${info}${ready ? "" : "  drawing..."}`}</pre>
      </div>
    </div>
  );
}

interface MountainProps {
  sheet: { places: readonly number[]; target: RefObject<HTMLCanvasElement | null> } | null;
  progress: number;
  layout: ReturnType<typeof walkPage>["layout"];
  quality: HandQuality;
  cards: RefObject<HTMLDivElement | null>;
  onInfo: (s: string) => void;
  onReady: (r: boolean) => void;
}

function Mountain(props: MountainProps) {
  const { onReady } = props;
  const [drawn, setDrawn] = useState<{ draftsman: Draftsman; trail: Trail } | null>(null);
  useEffect(() => {
    const draftsman = createDraftsman();
    if (DETAIL.kind !== "webgl") return;
    void draftsman.request("mountain", { terrainStep: DETAIL.detail.terrainStep, ink: DETAIL.detail.mountain }).then((d: MountainDrawing) => setDrawn({ draftsman, trail: trailFrom(d.trace) }));
    return () => draftsman.dispose();
  }, []);
  useEffect(() => onReady(false), [onReady]);
  return drawn && <Drawn {...props} {...drawn} />;
}

/** Draws one place after another and lays the pictures out in rows. Does not
 *  need the page to be in front. */
function ContactSheet({ places, latest, target }: { places: readonly number[]; latest: RefObject<number>; target: RefObject<HTMLCanvasElement | null> }) {
  const advance = useThree((s) => s.advance);
  const canvas = useThree((s) => s.gl.domElement);
  useEffect(() => {
    const redraw = () => {
      const sheet = target.current;
      if (!sheet) return;
      const across = Math.ceil(Math.sqrt(places.length));
      const [w, h] = [Math.floor(sheet.width / across), Math.floor(((sheet.width / across) * canvas.height) / canvas.width)];
      const pen = sheet.getContext("2d")!;
      const back = latest.current;
      places.forEach((p, i) => {
        latest.current = p;
        advance(performance.now());
        const [x, y] = [(i % across) * w, Math.floor(i / across) * h];
        pen.drawImage(canvas, x, y, w - 2, h - 2);
        pen.fillStyle = "#e2703a";
        pen.font = "16px monospace";
        pen.fillText(routeAt(getScene().journey).toFixed(2), x + 6, y + 18);
      });
      latest.current = back;
    };
    const id = setInterval(redraw, 4000);
    return () => clearInterval(id);
  }, [places, latest, target, advance, canvas]);
  return null;
}

function Drawn({ sheet, progress, layout, quality, cards, onInfo, onReady, draftsman, trail }: MountainProps & { draftsman: Draftsman; trail: Trail }) {
  const invalidate = useThree((s) => s.invalidate);
  const uniforms = useMemo(() => createSceneUniforms(), []);
  const sky = useMemo(() => ({ geometry: new SphereGeometry(1500, 32, 16), material: createSkyMaterial(uniforms) }), [uniforms]);
  const skyRef = useRef<Mesh>(null);
  const sceneryRef = useRef<Group>(null);
  const splitRef = useRef<Mesh>(null);
  const stageRef = useRef<Group>(null);
  const rigsRef = useRef<Group>(null);
  const eyeRef = useRef<Group>(null);
  const light = useMemo(() => lightAlong(layout), [layout]);
  const [front] = useState(() => new Scene());
  const stops = useMemo(() => plannedOf(layout).placements.map((q) => q.id), [layout]);
  const latest = useRef(progress);
  useEffect(() => {
    latest.current = progress;
    invalidate();
  }, [progress, invalidate]);
  useEffect(() => {
    void Promise.all(stops.map((id) => loadRig(id).catch(() => {}))).then(() => invalidate());
  }, [stops, invalidate]);

  useFrame(({ camera, size, gl }) => {
    const p = latest.current;
    const journey = journeyAt(p, layout);
    const pose = cameraPoseAt(journey, trail, size);
    const cam = camera as PerspectiveCamera;
    cam.position.set(...pose.position);
    cam.lookAt(...pose.target);
    cam.fov = pose.fov;
    cam.near = pose.near;
    cam.setViewOffset(size.width, size.height, (-pose.shift * size.width) / 2, 0, size.width, size.height);
    cam.updateMatrixWorld();
    const now = stopsAt(p, plannedOf(layout), layout.screen, journey);
    setScene({ journey, stops: now, inside: !pose.wide, gear: true });
    setTimeOfDay(light(p));
    const tod = getTimeOfDay();
    applyView(uniforms, gl, pose);
    applyPalette(uniforms, scenePaletteAt(tod), skyColorAt(tod), sunAt(tod, VALLEY_SUNRISE, 0));
    skyRef.current!.position.copy(cam.position);
    sceneryRef.current!.position.copy(cam.position);
    sceneryRef.current!.position.y -= viewerHeight(journey.eye[1] / 52) * SCENERY_SCALE;
    splitRef.current!.visible = groundInView(journey).scenery;
    for (const g of [stageRef.current!, rigsRef.current!]) g.position.set(...pose.stage);
    eyeRef.current!.position.set(...journey.eye);
    eyeRef.current!.visible = !pose.wide;
    onInfo(`s ${routeAt(journey).toFixed(2)}  ${now.current ?? ""} ${now.current ? now.progress[now.current]!.toFixed(3) : ""}`);
    if (cards.current) drawCards(cards.current, journey, size);
  }, -1);
  useFrame(({ gl, scene, camera }) => {
    gl.render(scene, camera);
    gl.autoClear = false;
    gl.render(front, camera);
    gl.autoClear = true;
  }, 1);
  const done = useCallback(() => onReady(true), [onReady]);
  const frame = useCallback(() => {
    const { journey, stops } = getScene();
    return { journey, stop: stops.current, stopProgress: stops.current ? stops.progress[stops.current]! : 0 };
  }, []);

  return (
    <>
      {sheet && <ContactSheet {...sheet} latest={latest} />}
      <mesh ref={skyRef} geometry={sky.geometry} material={sky.material} frustumCulled={false} renderOrder={-1} />
      <group ref={sceneryRef} scale={SCENERY_SCALE} />
      <DepthBreak meshRef={splitRef} order={10} />
      <group ref={stageRef} scale={STAGE_SCALE}>
        {DETAIL.kind === "webgl" && <FirstPersonGround detail={DETAIL.detail} draftsman={draftsman} uniforms={uniforms} outlinePx={1.5} sceneryRef={sceneryRef} onReady={done} />}
      </group>
      {createPortal(
        <group ref={rigsRef} scale={STAGE_SCALE}>
          {stops.map((id) => (
            <StopRig key={id} id={id} progress={() => getScene().stops.progress[id] ?? 0} quality={quality} />
          ))}
          <group ref={eyeRef}>
            <JourneyHands frame={frame} quality={quality} />
          </group>
        </group>,
        front,
      )}
    </>
  );
}

/** Empty frames where the cards of the page are. */
function drawCards(root: HTMLDivElement, j: ReturnType<typeof journeyAt>, view: { width: number; height: number }) {
  const boxes: { x: number; y: number; w: number; h: number; o: number }[] = [];
  const right = cardRightOf(view) * view.width;
  const turned = MathUtils.smoothstep(Math.abs(j.turn), 0.6, 1);
  if (turned > 0 && j.ground !== "glacier") boxes.push({ x: j.turn > 0 ? right - 272 : view.width - right + 272, y: view.height / 2, w: 544, h: 600, o: turned });
  for (const group of ["glacier", "ridge"] as const)
    for (let i = 0; i < CARDS[group].n; i++) {
      const { width } = CARDS[group];
      const at = itemPlacementAt(j, group, standOf(group, i, CARDS[group].n), view, width);
      if (at.opacity > 0) boxes.push({ x: view.width / 2 + at.x, y: view.height / 2 + at.y, w: width * at.scale, h: 420 * at.scale, o: at.opacity });
    }
  root.innerHTML = boxes.map((b) => `<div style="position:absolute;left:${b.x - b.w / 2}px;top:${b.y - b.h / 2}px;width:${b.w}px;height:${b.h}px;opacity:${b.o};border:1px solid #e2703a;background:#f3ede1cc"></div>`).join("");
}
