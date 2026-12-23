"use client";

import { useThree } from "@react-three/fiber";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BoxGeometry, BufferAttribute, BufferGeometry, MeshBasicMaterial, PlaneGeometry } from "three";
import { AlpineDraw, AnchorCord, Ball, BoltHanger, Cam, Carabiner, Cordelette, Hex, IceScrew, MunterBelay, Nut, Part, Posed, ProgressCapture, Sling, SoftTube, SportDraw, StitchedSling, Tricam, hmsAt } from "@/components/gear";
import { Rope } from "@/components/rope/Rope";
import { hangerSeat } from "@/lib/gear/bolt";
import { CAM_SIZES, camDims, camLobeAngleForWidth, camSize, camWidthAtLobeAngle } from "@/lib/gear/cam";
import { CHOCKSTONE, chockstonePlacement, chockstoneSections } from "@/lib/gear/chockstone";
import { DEFAULT_FLAKE, flakeHorn, flakePlacement } from "@/lib/gear/flake";
import { hornSeat } from "@/lib/gear/hornRunner";
import { creepAngle } from "@/lib/gear/ridgeRope";
import { CINCH_BOULDER, cinchPulleyPlacement } from "@/lib/gear/cinchPulley";
import { hitchTopology, munterBelay, munterPath, type MunterOrientation } from "@/lib/gear/munter";
import type { CarabinerKind, GateKind } from "@/lib/gear/carabiner";
import { ROPE_BAR, alpineDraw, sportDraw } from "@/lib/gear/draw";
import { HORN_EXAMPLES, hornPlacement, hornSections, type Horn } from "@/lib/gear/horn";
import { HEX_SIZES, hexCrack, hexFit, hexPlacement, hexSize } from "@/lib/gear/hex";
import { pulleyPlacement } from "@/lib/gear/progressCapture";
import { TRICAM_SIZES, tricamContacts, tricamFit, tricamPlacement, tricamSize } from "@/lib/gear/tricam";
import { ICE_SCREW_SIZES, iceScrewSize } from "@/lib/gear/iceScrew";
import { DEG, lerp, quatRotate, vAdd, vScale } from "@/lib/gear/math";
import { NUT_SIZES, nutSeatOffset, nutSize } from "@/lib/gear/nut";
import {
  alpineExtension,
  camPlacement,
  iceScrewPlacement,
  nutPlacement,
  ropeClip,
} from "@/lib/gear/placements";
import { hangingLoop } from "@/lib/gear/sling";
import { GEAR_COLORS, ICE_TINT } from "@/lib/gear/style";
import type { Grips, Vec3 } from "@/lib/gear/types";
import { CLIP_SLACK, LEAD_SLACK, RopeSim, ropeLengthFor } from "@/lib/rope/ropeSim";

export type Values = Record<string, number | string>;
type Control = { min: number; max: number; step: number; value: number } | { options: string[]; value: string };

interface Scene {
  label: string;
  camera: [number, number, number];
  target: [number, number, number];
  /** Close-ups: ?view=name or the view menu. */
  views?: Record<string, { camera: [number, number, number]; target: [number, number, number] }>;
  controls: Record<string, Control>;
  note?: (v: Values) => string;
  View: (p: { v: Values; still: boolean }) => ReactNode;
}

const range = (min: number, max: number, value: number, step = 0.001): Control => ({ min, max, step, value });
const pick = (options: string[], value = options[0]): Control => ({ options, value });
const progress = range(0, 1, 0);
const ROCK = "#E4DDCF";

const slab = () => new BoxGeometry(1, 1, 1);
/** Rock behind a crack of width w, with a pinch at y = 0 that narrows by `taper` (m per m). Drawn as two blocks with the face at z = 0. */
function CrackWalls({ width, height = 0.26, taper = 0 }: { width: number; height?: number; taper?: number }) {
  const key = `wall|${width.toFixed(5)}|${height}|${taper}`;
  const wide = 0.09, deep = 0.14;
  const build = () => {
    const g = new BoxGeometry(wide, height, deep, 1, 40, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getX(i) < 0) p.setX(i, p.getX(i) + Math.min(width * 0.5, Math.max(-width * 0.25, (p.getY(i) * taper) / 2)));
    g.translate(width / 2 + wide / 2, 0, -deep / 2);
    g.computeVertexNormals();
    return g;
  };
  return (
    <>
      <Part shape={key} build={build} color={ROCK} hatch={false} />
      <Part shape={key} build={build} color={ROCK} hatch={false} scale={[-1, 1, 1]} />
    </>
  );
}

/** A width in the piece's range, or beyond it, from a slider that runs a little past both ends. */
const inRange = (min: number, max: number, t: number) => lerp(min, max, t);

function TricamView({ v }: { v: Values }) {
  const size = tricamSize(String(v.size));
  const width = inRange(size.minWidth, size.maxWidth, Number(v.width));
  const f = tricamPlacement(size, Number(v.progress), { crackWidth: width });
  const c = tricamContacts(f.state);
  const cut = v.view === "section";
  return (
    <>
      {cut ? <SectionWalls half={() => width / 2} /> : <CrackWalls width={width} />}
      <Tricam size={size} state={f.state} />
      {cut && Number(v.progress) >= 1 && [c.tip, c.rail].map((p, i) => <Ball key={i} at={[p[0], p[1], 0.012]} radius={0.0014} color="#E2683C" />)}
      <GripMarks grips={f.grips} />
    </>
  );
}

function HexView({ v }: { v: Values }) {
  const size = hexSize(String(v.size));
  const width = hexWidth(v);
  const f = hexPlacement(size, Number(v.progress), { crackWidth: width });
  const half = (y: number) => hexCrack(f.state.fit, width, y);
  return (
    <>
      <SectionWalls half={half} deep={v.view === "section" ? 0.012 : 0.12} id={`${v.size}|${width.toFixed(4)}`} />
      <Hex size={size} state={f.state} />
      <GripMarks grips={f.grips} />
    </>
  );
}
const hexWidth = (v: Values) => {
  const s = hexSize(String(v.size));
  const r = v.width === "narrow" ? s.narrow : v.width === "wide" ? s.wide : ([s.narrow[1] + 0.001, s.wide[0] - 0.001] as const);
  return (r[0] + r[1]) / 2;
};

/** Crack walls whose half-width is any function of height; thin for looking along the crack. */
function SectionWalls({ half, deep = 0.012, id = "" }: { half: (y: number) => number; deep?: number; id?: string }) {
  const build = () => {
    const g = new BoxGeometry(0.09, 0.3, deep, 1, 40, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) < 0 ? half(p.getY(i)) : 0.12);
    g.translate(0, 0, deep < 0.05 ? -0.005 - deep / 2 : -deep / 2);
    g.computeVertexNormals();
    return g;
  };
  const shape = `section|${id}|${deep}|${half(0).toFixed(5)}`;
  return (
    <>
      <Part shape={shape} build={build} color={ROCK} hatch={false} creases={false} />
      <Part shape={shape} build={build} color={ROCK} hatch={false} creases={false} scale={[-1, 1, 1]} />
    </>
  );
}

function PulleyView({ v }: { v: Values }) {
  const reversed = v.threading === "reversed";
  const f = pulleyPlacement(Number(v.progress), reversed ? { threading: { load: "leader", free: "second" } } : {});
  return (
    <>
      <Face y={-0.12} />
      <BoltHanger />
      <ProgressCapture state={f.state} cutaway={v.plate === "cutaway"} />
      <GripMarks grips={f.grips} />
    </>
  );
}

/** Where the hands would be: a ball at each grip with a stub along the fingers. */
function GripMarks({ grips }: { grips: Grips }) {
  return (
    <>
      {[grips.left, grips.right].map(
        (g, i) =>
          g && (
            <group key={i}>
              <Ball at={g.position} radius={0.0045} color="#E2683C" />
              <SoftTube points={[g.position, vAdd(g.position, quatRotate(g.orientation, [0, 0.02, 0]))]} section={0.0014} color="#E2683C" />
            </group>
          ),
      )}
    </>
  );
}

function NutView({ v }: { v: Values }) {
  const size = nutSize(String(v.size));
  const width = (size.minWidth + size.maxWidth) / 2;
  const f = nutPlacement(size, Number(v.progress), { crackWidth: width });
  const taper = (size.maxWidth - size.minWidth) / size.height;
  return (
    <>
      <CrackWalls width={width} taper={taper} />
      <Posed pose={f.state}>
        <Nut size={size} />
      </Posed>
      <GripMarks grips={f.grips} />
    </>
  );
}

function CamInCrack({ v }: { v: Values }) {
  const size = camSize(String(v.size));
  const width = Number(v.width) / 1000;
  const f = camPlacement(size, Number(v.progress), { crackWidth: width, stemTilt: Number(v.stem) * DEG });
  return (
    <>
      <CrackWalls width={width} />
      <Posed pose={f.state}>
        <Cam size={size} lobeAngle={f.state.lobeAngle} stemTilt={f.state.stemTilt} />
      </Posed>
      <GripMarks grips={f.grips} />
    </>
  );
}

/** Cam alone between two edges, looking along the crack: contact is easy to see. */
function CamSection({ v }: { v: Values }) {
  const size = camSize(String(v.size));
  const width = Number(v.width) / 1000;
  const fit = camLobeAngleForWidth(size, width);
  const d = camDims(size);
  const h = 0.09;
  return (
    <>
      {([-1, 1] as const).map((s) => (
        <Part key={s} shape="slab" build={slab} color={ROCK} hatch={false} position={[s * (width / 2 + 0.02), 0, 0]} scale={[0.04, h, d.headWidth * 1.1]} />
      ))}
      <Cam size={size} lobeAngle={fit.lobeAngle} />
      {fit.contact && fit.contacts.map(([x, y]) => <Ball key={x} at={[x, y, d.headWidth / 2 + 0.002]} radius={0.0016} color="#E2683C" />)}
    </>
  );
}

const camNote = (v: Values) => {
  const size = camSize(String(v.size));
  const f = camLobeAngleForWidth(size, Number(v.width) / 1000);
  const span = camWidthAtLobeAngle(size, f.lobeAngle) * 1000;
  return [
    `range ${size.minWidth * 1000}-${size.maxWidth * 1000} mm`,
    `lobes span ${span.toFixed(1)} mm at ${(f.lobeAngle / DEG).toFixed(1)}°`,
    `retraction ${(f.retraction * 100).toFixed(0)}%  expansion ${(f.expansion * 100).toFixed(0)}%`,
    `contact ${f.contact}  ideal ${f.ideal}`,
    `tipped out ${f.tippedOut}  over-cammed ${f.overCammed}`,
  ].join("\n");
};

const iceMaterial = new MeshBasicMaterial({ color: ICE_TINT, transparent: true, opacity: 0.55, depthWrite: false });
const iceBlock = new BoxGeometry(0.24, 0.24, 0.26).translate(0, 0, -0.13);

function ScrewView({ v }: { v: Values }) {
  const size = iceScrewSize(Number(v.length));
  const f = iceScrewPlacement(size, Number(v.progress), { tilt: Number(v.tilt) * DEG });
  return (
    <>
      <mesh geometry={iceBlock} material={iceMaterial} renderOrder={2} />
      <Posed pose={f.state}>
        <IceScrew size={size} crankOpen={f.state.crankOpen} />
      </Posed>
      <GripMarks grips={f.grips} />
    </>
  );
}

const faceGeometry = () => new PlaneGeometry(0.5, 0.7);
const Face = ({ y = -0.12 }: { y?: number }) => <Part shape="face" build={faceGeometry} color={ROCK} hatch={false} position={[0, y, 0]} creases={false} />;

/** Rock from rings of points, closed at the last ring. Wound so that faces point out. */
function rockMesh(rings: readonly (readonly Vec3[])[], close: readonly [boolean, boolean]): BufferGeometry {
  const pos: number[] = [];
  const middle = (r: readonly Vec3[]) => vScale(r.reduce(vAdd), 1 / r.length);
  rings.forEach((a, r) => {
    const b = rings[r + 1];
    a.forEach((p, i) => {
      const q = a[(i + 1) % a.length];
      if (b) pos.push(...p, ...b[i], ...b[(i + 1) % a.length], ...p, ...b[(i + 1) % a.length], ...q);
      if (r === 0 && close[0]) pos.push(...p, ...q, ...middle(a));
      if (!b && close[1]) pos.push(...p, ...middle(a), ...q);
    });
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return g;
}

/** The rock of a horn, from its slices: rooted in the wall, with the notch behind it. */
const HornShape = ({ horn, id }: { horn: Horn; id: string }) => (
  <Part shape={`horn|${id}`} build={() => rockMesh(hornSections(horn).map(({ y, outline }) => outline.map(([x, z]): Vec3 => [x, y, z])), [false, true])} color={ROCK} />
);

const stoneMesh = () => rockMesh(chockstoneSections(CHOCKSTONE).map(({ y: x, outline }) => outline.map(([z, y]): Vec3 => [x, y, z])), [true, true]);
const gully = (side: 1 | -1) => () => {
  // Side walls of the crack, closing downwards so that the stone is wedged.
  const g = new BoxGeometry(0.3, 2.2, 0.7);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getX(i) * side < 0) p.setX(i, p.getX(i) + side * p.getY(i) * 0.07);
  g.translate(side * (CHOCKSTONE.width / 2 + 0.135), -0.35, -0.2);
  g.computeVertexNormals();
  return g;
};
function Gully() {
  return (
    <>
      <Part shape="gully-r" build={gully(1)} color={ROCK} hatch={false} />
      <Part shape="gully-l" build={gully(-1)} color={ROCK} hatch={false} />
      <Part shape="gully-back" build={() => new PlaneGeometry(1.1, 2.2)} color={ROCK} hatch={false} creases={false} position={[0, -0.35, -CHOCKSTONE.depth / 2 - CHOCKSTONE.gap]} />
      <Part shape="stone" build={stoneMesh} color="#D6CDBB" />
    </>
  );
}

/** The last belay: the stone, its cord and knot, then the Munter on the master point. */
function BelayView({ v }: { v: Values }) {
  const f = chockstonePlacement(Number(v.anchor));
  const m = munterBelay(Number(v.munter), 0.3);
  const at = f.state.masterPoint;
  return (
    <>
      <Gully />
      <AnchorCord state={f.state} />
      {!at && <GripMarks grips={f.grips} />}
      {at && Number(v.munter) > 0 && (
        <group position={hmsAt(at)}>
          <MunterBelay state={m.state} />
          <GripMarks grips={m.grips} />
        </group>
      )}
    </>
  );
}

const FLAKES = { large: DEFAULT_FLAKE, narrow: flakeHorn({ width: 0.5, depth: 0.14, height: 0.7, gap: 0.05, lean: -0.1 }), thick: flakeHorn({ width: 0.55, depth: 0.32, height: 0.6, gap: 0.09 }), huge: flakeHorn({ width: 0.95, depth: 0.26, height: 1.1, gap: 0.09 }) };
const wallBehind = (h: Horn) => Math.min(...h.outline.map((p) => p[1])) - h.gap;

/** The last belay: the flake, its cord and knot, then the Munter on the master point. */
function FlakeView({ v }: { v: Values }) {
  const id = String(v.flake) as keyof typeof FLAKES;
  const f = flakePlacement(Number(v.anchor), FLAKES[id]);
  const m = munterBelay(Number(v.munter), 0.3);
  const at = f.state.masterPoint;
  return (
    <>
      <Part shape={`flakewall|${id}`} build={() => new PlaneGeometry(2.2, 2.6)} color={ROCK} hatch={false} creases={false} position={[0, -0.1, wallBehind(FLAKES[id])]} />
      <HornShape horn={FLAKES[id]} id={`flake-${id}`} />
      <AnchorCord state={f.state} />
      {!at && <GripMarks grips={f.grips} />}
      {at && Number(v.munter) > 0 && (
        <group position={hmsAt(at)}>
          <MunterBelay state={m.state} />
          <GripMarks grips={m.grips} />
        </group>
      )}
    </>
  );
}

function CinchPulleyView({ v }: { v: Values }) {
  const f = cinchPulleyPlacement(Number(v.progress), { fall: Number(v.fall) });
  const { sling, pulley } = f.state;
  return (
    <>
      <HornShape horn={CINCH_BOULDER} id="boulder" />
      {sling.fit.fits && <StitchedSling points={sling.sling} across={sling.slingAcross} sewn={sling.sewn} />}
      {pulley && <ProgressCapture state={pulley} cutaway={v.plate === "cutaway"} />}
      <GripMarks grips={f.grips} />
    </>
  );
}

/** The hitch alone on its carabiner. */
function MunterView({ v }: { v: Values }) {
  const holding = v.show === "tie" ? null : munterPath(v.show as MunterOrientation);
  const m = munterBelay(Number(v.progress));
  return (
    <>
      <MunterBelay state={holding ? { ...m.state, gateOpen: 0, locked: 1, rope: holding } : m.state} />
      {!holding && <GripMarks grips={m.grips} />}
    </>
  );
}

function munterNote(progress: number) {
  const m = munterBelay(progress);
  const { winding, passes, rings } = hitchTopology(m.state.rope);
  return `phase ${m.phase} · rolled over ${(m.state.flip * 100).toFixed(0)}% · taken in ${m.state.takenIn.toFixed(2)} m\nwinding ${winding.toFixed(1)}, passes ${passes}, ring round load ${rings.load.toFixed(1)}, brake ${rings.brake.toFixed(1)}`;
}

function HornView({ v }: { v: Values }) {
  const id = String(v.horn) as keyof typeof HORN_EXAMPLES;
  const horn = HORN_EXAMPLES[id];
  const f = hornPlacement(Number(v.progress), { horn });
  const { fit } = f.state;
  // The longer runner, for a rope that would otherwise lift the sling.
  const extended = v.runner === "alpine" && f.progress >= 1 && fit.fits ? hornSeat(horn, fit.sling) : null;
  const wall = Math.min(...horn.outline.map((p) => p[1])) - horn.gap;
  // Small horns are shown larger.
  const scale = id === "spike" ? 1.9 : id === "flake" ? 1.05 : 0.62;
  return (
    <group scale={scale}>
      <Part shape={`hornwall|${id}`} build={() => new PlaneGeometry(1.5 / scale, 1.7 / scale)} color={ROCK} hatch={false} creases={false} position={[0, -0.35 / scale, wall]} />
      <HornShape horn={horn} id={id} />
      {f.state.carabiner && (
        <>
          <Sling points={f.state.sling} across={f.state.slingAcross} />
          {extended ? (
            <AlpineDraw extend={1} position={[...extended]} />
          ) : (
            <Posed pose={f.state.carabiner}>
              <Carabiner />
            </Posed>
          )}
        </>
      )}
      {!extended && <GripMarks grips={f.grips} />}
    </group>
  );
}

function hornNote(v: Values) {
  const f = hornPlacement(Number(v.progress), { horn: HORN_EXAMPLES[String(v.horn) as keyof typeof HORN_EXAMPLES] });
  const { fit } = f.state;
  return fit.fits ? `phase ${f.phase} · ${fit.sling * 100} cm sling · ${Math.round(fit.angle / DEG)}° between strands` : `does not fit: ${fit.reason}`;
}

function ExtendView({ v }: { v: Values }) {
  const f = alpineExtension(Number(v.progress));
  return (
    <>
      <AlpineDraw layout={f.state.draw} bottomOpen={f.state.gateOpen} />
      <GripMarks grips={f.grips} />
    </>
  );
}

function SlingsView() {
  const [s60, s120] = useMemo(() => [hangingLoop(1.2, 0.006, 0.045), hangingLoop(2.4, 0.006, 0.07)], []);
  const pins = useMemo<Vec3[]>(() => [[-0.28, 0, 0], [0.02, 0.16, 0], [0.3, -0.06, 0]], []);
  return (
    <>
      <Sling points={s60} position={[-0.75, 0.3, 0]} rotation={[0, 0.9, 0]} />
      <Sling points={s120} position={[-0.5, 0.3, 0]} rotation={[0, 0.9, 0]} color="#C9362E" />
      <Cordelette pins={pins} cord={5} position={[0.35, 0.15, 0]} />
      {pins.map((p, i) => (
        <Ball key={i} at={vAdd(p, [0.35, 0.15, 0])} radius={0.006} color={GEAR_COLORS.steel} />
      ))}
    </>
  );
}

/** Clipping: the draw hangs from a bolt and a live rope is pulled up and clipped in. */
function ClipView({ v, still }: { v: Values; still: boolean }) {
  const f = ropeClip(Number(v.progress));
  const layout = useMemo(() => sportDraw(), []);
  const hang = hangerSeat(0);
  const biner = vAdd(hang, layout.bottom.position);
  const strand = vAdd(biner, f.state.strand);
  const { clipped } = f.state;
  // The belayer is below the picture; the climber's knot is off to the right, at waist height.
  const start: Vec3 = [-0.05, -1.7, 0.12], end: Vec3 = [0.8, -0.72, 0.45];
  const length = ropeLengthFor([start, strand, end], lerp(LEAD_SLACK, CLIP_SLACK, f.state.slackOut));
  const sim = useRope(() => {
    const s = new RopeSim({ points: 110, length, route: [start, strand, end], surface: flatFace });
    s.pin(0, start);
    s.pin(-1, end);
    return s;
  });
  useRopeState(sim, still, () => {
    // Held in the hand, or running through the carabiner: the same crossing point.
    if (!clipped) sim.unthread("clip");
    sim.thread("clip", strand, undefined, clipped ? ROPE_BAR : undefined);
    sim.setLength(length);
  }, [sim, strand[0], strand[1], strand[2], length, clipped ? 1 : 0]);
  return (
    <>
      <Face y={-0.45} />
      <BoltHanger />
      <SportDraw position={[...hang]} bottomOpen={f.state.gateOpen} />
      <Rope sim={sim} running={!still} />
      {!clipped && <group position={[...biner]}><GripMarks grips={f.grips} /></group>}
    </>
  );
}

const flatFace = () => 0;
const useRope = (make: () => RopeSim) => useState(make)[0];

/** Apply a change to the rope; under reduced motion also settle it at once. */
function useRopeState(sim: RopeSim, still: boolean, apply: () => void, deps: unknown[]) {
  const invalidate = useThree((s) => s.invalidate);
  const key = JSON.stringify(deps.slice(1));
  useEffect(() => {
    apply();
    if (still) sim.settle(200);
    invalidate();
    // `key` stands for the values `apply` closes over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, sim, still, invalidate]);
}

/** Lumpy rock, as the rope's collision surface and as a mesh. */
const bumps = (x: number, y: number) => 0.012 * Math.sin(9 * x + 1) * Math.cos(7 * y) + 0.02 * Math.exp(-(((x - 0.02) / 0.09) ** 2) - ((y + 0.62) / 0.07) ** 2) - 0.012;
const bumpyFace = () => {
  const g = new PlaneGeometry(1.5, 3.4, 80, 170);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, bumps(p.getX(i), p.getY(i)));
  g.computeVertexNormals();
  return g;
};

/** A lead rope through a sport draw and an alpine draw: belayer below the picture, leader above it. */
function RopeView({ v, still }: { v: Values; still: boolean }) {
  const lower = useMemo(() => sportDraw(), []);
  const upper = useMemo(() => alpineDraw(0), []);
  const a: Vec3 = useMemo(() => vAdd(LOWER_BOLT, hangerSeat(0)), []);
  const b: Vec3 = useMemo(() => vAdd(UPPER_BOLT, hangerSeat(0)), []);
  const low = vAdd(a, lower.ropeSeat), high = vAdd(b, upper.ropeSeat);
  const end: Vec3 = [0.12 + Number(v.climber), 1.75, 0.2];
  const start: Vec3 = [-0.12, -1.6, 0.12];
  const length = ropeLengthFor([start, low, high, end], Number(v.slack) / 100);
  const sim = useRope(() => {
    const s = new RopeSim({ points: 120, length, route: [start, low, high, end], surface: bumps });
    s.pin(0, start);
    s.pin(-1, end);
    s.thread("low", low, undefined, lower.ropeBar);
    s.thread("high", high, undefined, upper.ropeBar);
    return s;
  });
  useRopeState(sim, still, () => {
    sim.setLength(length);
    sim.pin(-1, end);
  }, [sim, length, end[0]]);
  return (
    <>
      <Part shape="bumpy" build={bumpyFace} color={ROCK} hatch={false} creases={false} />
      <BoltHanger position={LOWER_BOLT} />
      <SportDraw position={[...a]} />
      <BoltHanger position={UPPER_BOLT} />
      <AlpineDraw position={[...b]} />
      <Rope sim={sim} running={!still} />
    </>
  );
}

const LOWER_BOLT: Vec3 = [-0.12, -0.05, 0], UPPER_BOLT: Vec3 = [0.1, 0.95, 0];

function RackView() {
  return (
    <>
      {CAM_SIZES.map((s, i) => (
        <Cam key={s.id} size={s} lobeAngle={camDims(s).thetaMax * 0.25} position={[-0.42 + 0.105 * i + (0.0011 * i) * i, 0.16, 0]} />
      ))}
      {NUT_SIZES.map((s, i) => (
        <Nut key={s.id} size={s} position={[-0.4 + 0.055 * i, -0.12, 0]} rotation={[0, 0.7, 0]} />
      ))}
      {ICE_SCREW_SIZES.map((s, i) => (
        <IceScrew key={s.id} size={s} position={[0.02 + 0.09 * i, -0.13, 0]} rotation={[-1.1, 0.5, 0.2]} crankOpen={0} />
      ))}
    </>
  );
}

const ALPINE_VIEWS: Scene["views"] = {
  tripled: { camera: [0.3, -0.1, 0.72], target: [0, -0.17, 0] },
  top: { camera: [0.13, -0.03, 0.17], target: [0, -0.095, 0] },
  bottom: { camera: [0.13, -0.19, 0.17], target: [0, -0.262, 0] },
  "bottom-extended": { camera: [0.13, -0.6, 0.17], target: [0, -0.667, 0] },
};

export const SCENES: Record<string, Scene> = {
  rack: { label: "Rack", camera: [0, 0.1, 1.9], target: [0, 0, 0], controls: {}, View: RackView },
  nut: {
    label: "Nut",
    camera: [0.16, 0.08, 0.52],
    target: [0, -0.035, 0],
    controls: { progress, size: pick(NUT_SIZES.map((s) => s.id), "nut-14") },
    note: (v) => {
      const s = nutSize(String(v.size));
      const f = nutPlacement(s, Number(v.progress));
      return `seats ${s.label}\nphase ${f.phase}\nseated ${f.state.seated}\nhead ${(nutSeatOffset(s, (s.minWidth + s.maxWidth) / 2) * 1000).toFixed(1)} mm above the pinch`;
    },
    View: NutView,
  },
  "nut-alone": {
    label: "Nut, close",
    camera: [0.12, 0.05, 0.3],
    target: [0, -0.05, 0],
    controls: { size: pick(NUT_SIZES.map((s) => s.id), "nut-18") },
    View: ({ v }) => <Nut size={String(v.size)} />,
  },
  cam: {
    label: "Cam section",
    camera: [0.05, 0.03, 0.42],
    target: [0, -0.045, 0],
    controls: { size: pick(CAM_SIZES.map((s) => s.label), "1"), width: range(10, 120, 40, 0.5) },
    note: camNote,
    View: CamSection,
  },
  tricam: {
    label: "Tricam",
    camera: [0.05, 0.05, 0.36],
    target: [0, -0.04, 0],
    views: { section: { camera: [0, 0.005, 0.19], target: [0, 0.002, 0] }, close: { camera: [0.05, 0.06, 0.12], target: [0, 0, -0.012] } },
    controls: { progress, size: pick(TRICAM_SIZES.map((s) => s.id), "tricam-1.5"), width: range(-0.15, 1.15, 0.5, 0.01) },
    note: (v) => {
      const s = tricamSize(String(v.size));
      const w = inRange(s.minWidth, s.maxWidth, Number(v.width));
      const f = tricamFit(s, w);
      return `crack ${(w * 1000).toFixed(1)} mm · range ${s.minWidth * 1000}-${s.maxWidth * 1000} mm\n${f.contact ? `turned ${(f.rotation / DEG).toFixed(0)}°, ${(f.used * 100).toFixed(0)}% along the rails` : `does not fit: ${f.reason}`}\nphase ${tricamPlacement(s, Number(v.progress), { crackWidth: w }).phase}`;
    },
    View: TricamView,
  },
  hex: {
    label: "Hex",
    camera: [0.13, 0.08, 0.36],
    target: [0, -0.02, 0],
    views: { section: { camera: [0, 0.01, 0.24], target: [0, 0.0, 0] }, close: { camera: [0.06, 0.09, 0.16], target: [0, 0, -0.015] } },
    controls: { progress, size: pick(HEX_SIZES.map((s) => s.id), "hex-6"), width: pick(["narrow", "wide", "between"]) },
    note: (v) => {
      const s = hexSize(String(v.size));
      const f = hexFit(s, hexWidth(v));
      return `crack ${(hexWidth(v) * 1000).toFixed(1)} mm · narrow ${s.narrow.map((x) => (x * 1000).toFixed(0)).join("-")}, wide ${s.wide.map((x) => (x * 1000).toFixed(0)).join("-")} mm\n${f.contact ? `${f.side} faces on the rock` : `does not fit: ${f.reason}`}\nphase ${hexPlacement(s, Number(v.progress), { crackWidth: hexWidth(v) }).phase}`;
    },
    View: HexView,
  },
  pulley: {
    label: "Progress capture",
    camera: [-0.36, 0, 0.42],
    target: [0, -0.09, 0.05],
    views: {
      side: { camera: [-0.42, -0.12, 0.06], target: [0, -0.13, 0.05] },
      close: { camera: [-0.2, -0.1, 0.12], target: [0, -0.125, 0.04] },
      // Off the bolt, in the hands.
      open: { camera: [-0.22, -0.13, 0.27], target: [0.02, -0.17, 0.17] },
    },
    controls: { progress, threading: pick(["correct", "reversed"]), plate: pick(["whole", "cutaway"]) },
    note: (v) => {
      const f = pulleyPlacement(Number(v.progress), v.threading === "reversed" ? { threading: { load: "leader", free: "second" } } : {});
      const t = f.state.threading;
      return `phase ${f.phase}\n${t.ok ? "holds the second, runs to the leader" : `WRONG: ${t.reason}, holds the ${t.holds}`}`;
    },
    View: PulleyView,
  },
  "cam-place": {
    label: "Cam placement",
    camera: [0.07, 0.1, 0.66],
    target: [0, -0.04, 0.02],
    controls: { progress, size: pick(CAM_SIZES.map((s) => s.label), "1"), width: range(10, 120, 40, 0.5), stem: range(0, 80, 35, 1) },
    note: (v) => `phase ${camPlacement(camSize(String(v.size)), Number(v.progress), { crackWidth: Number(v.width) / 1000 }).phase}\n${camNote(v)}`,
    View: CamInCrack,
  },
  screw: {
    label: "Ice screw",
    camera: [0.42, 0.14, 0.42],
    target: [0, 0, 0],
    controls: { progress, length: pick(ICE_SCREW_SIZES.map((s) => String(s.lengthCm)), "16"), tilt: range(-20, 20, 0, 1) },
    note: (v) => {
      const f = iceScrewPlacement(iceScrewSize(Number(v.length)), Number(v.progress));
      const { depth, turns, rotation } = f.state.drive;
      return `phase ${f.phase}\ndepth ${(depth * 1000).toFixed(1)} mm\nturns ${turns.toFixed(2)}\nrotation ${(rotation / DEG).toFixed(0)}°`;
    },
    View: ScrewView,
  },
  "screw-alone": {
    label: "Ice screw, close",
    camera: [0.34, 0.2, 0.3],
    target: [0, 0, -0.045],
    views: {
      tip: { camera: [0.1, 0.05, -0.3], target: [0, 0, -0.14] },
      hanger: { camera: [0.26, 0.05, 0.13], target: [0, -0.042, 0.02] },
      side: { camera: [0.42, 0.02, -0.05], target: [0, -0.01, -0.05] },
      face: { camera: [0.05, 0.03, 0.3], target: [0, -0.035, 0] },
    },
    controls: { length: pick(ICE_SCREW_SIZES.map((s) => String(s.lengthCm)), "16"), crank: range(0, 1, 1) },
    View: ({ v }) => <IceScrew size={Number(v.length)} crankOpen={Number(v.crank)} />,
  },
  "screw-lengths": {
    label: "Ice screws, all",
    camera: [0.62, 0.3, 0.42],
    target: [0, -0.02, -0.06],
    controls: { crank: range(0, 1, 0) },
    View: ({ v }) => ICE_SCREW_SIZES.map((s, i) => <IceScrew key={s.id} size={s} crankOpen={Number(v.crank)} position={[(i - 2) * 0.09, 0, 0]} rotation={[0, 0, 0]} />),
  },
  bolt: {
    label: "Bolt",
    camera: [0.14, 0.05, 0.24],
    target: [0, -0.01, 0],
    controls: {},
    View: () => (
      <>
        <Face y={0} />
        <BoltHanger />
      </>
    ),
  },
  carabiner: {
    label: "Carabiner",
    camera: [0.04, 0.03, 0.33],
    target: [0, 0, 0],
    controls: { kind: pick(["offset-d", "hms"]), gate: pick(["straight", "bent", "wire", "screwgate"]), open: range(0, 1, 0), locked: range(0, 1, 1) },
    View: ({ v }) => <Carabiner kind={v.kind as CarabinerKind} gate={v.gate as GateKind} open={Number(v.open)} locked={Number(v.locked)} />,
  },
  sport: {
    label: "Sport draw",
    camera: [0.2, -0.02, 0.62],
    target: [0, -0.13, 0.02],
    views: {
      top: { camera: [0.14, -0.02, 0.2], target: [0.01, -0.1, 0.02] },
      bottom: { camera: [0.14, -0.14, 0.2], target: [0.01, -0.21, 0.02] },
    },
    controls: { open: range(0, 1, 0) },
    View: ({ v }) => (
      <>
        <BoltHanger />
        <SportDraw position={[...hangerSeat(0)]} bottomOpen={Number(v.open)} />
      </>
    ),
  },
  alpine: { label: "Alpine draw", camera: [0.35, -0.1, 1.75], target: [0, -0.39, 0], views: ALPINE_VIEWS, controls: { progress }, note: (v) => `phase ${alpineExtension(Number(v.progress)).phase}`, View: ExtendView },
  slings: { label: "Slings, cord", camera: [-0.05, -0.3, 3.3], target: [-0.05, -0.35, 0], controls: {}, View: SlingsView },
  horn: {
    label: "Horn sling",
    camera: [0.9, 0.5, 2.5],
    target: [0, -0.4, 0],
    views: { above: { camera: [0.35, 1.3, 0.9], target: [0, -0.05, 0] }, front: { camera: [0.05, 0.1, 1.5], target: [0, -0.15, 0] }, side: { camera: [1.4, 0.15, 0.35], target: [0, -0.15, 0] }, runner: { camera: [1.2, 0.2, 5.4], target: [0, -1.1, 0] } },
    controls: { progress, horn: pick(Object.keys(HORN_EXAMPLES)), runner: pick(["carabiner", "alpine"]) },
    note: hornNote,
    View: HornView,
  },
  belay: {
    label: "Chockstone belay",
    camera: [0.95, 0.35, 2.3],
    target: [0, -0.3, 0],
    views: {
      above: { camera: [0.5, 1.5, 1.1], target: [0, 0, 0] },
      side: { camera: [0.36, -0.1, 2.2], target: [0, -0.2, 0] },
      knot: { camera: [0.12, -0.42, 0.75], target: [0, -0.62, 0.25] },
    },
    controls: { anchor: range(0, 1, 1), munter: range(0, 1, 0) },
    note: (v) => {
      const f = chockstonePlacement(Number(v.anchor));
      const { fit } = f.state;
      return fit.fits ? `anchor ${f.phase} · ${fit.cord} m cord · ${Math.round(fit.angle / DEG)}° at the knot\nMunter ${munterBelay(Number(v.munter)).phase}` : `does not fit: ${fit.reason}`;
    },
    View: BelayView,
  },
  flake: {
    label: "Flake belay",
    camera: [1.4, 0.25, 3.7],
    target: [0, -0.2, 0],
    views: {
      front: { camera: [0.05, -0.1, 3.9], target: [0, -0.2, 0] },
      above: { camera: [0.7, 2.6, 1.3], target: [0, 0, 0] },
      side: { camera: [3.6, 0.1, 0.6], target: [0, -0.2, 0] },
      knot: { camera: [0.12, -1, 0.62], target: [0, -1.06, 0.1] },
      belay: { camera: [0.35, -1.02, 0.95], target: [0, -1.18, 0.1] },
      behind: { camera: [1.1, 0.9, -0.12], target: [0, 0, -0.1] },
    },
    controls: { anchor: range(0, 1, 1), munter: range(0, 1, 0), flake: pick(Object.keys(FLAKES)) },
    note: (v) => {
      const f = flakePlacement(Number(v.anchor), FLAKES[String(v.flake) as keyof typeof FLAKES]);
      const { fit } = f.state;
      return fit.fits ? `anchor ${f.phase} · ${fit.cord} m cord · ${Math.round(fit.angle / DEG)}° at the knot\nMunter ${munterBelay(Number(v.munter)).phase}` : `does not fit: ${fit.reason}`;
    },
    View: FlakeView,
  },
  "pulley-cinched": {
    label: "Capture, on the ridge",
    camera: [-1.7, 0.75, 1.5],
    target: [-0.2, 0, 0],
    views: {
      // From across the crest, the second's end on the left.
      side: { camera: [-3.4, 0.15, 0.1], target: [0, 0.02, 0] },
      above: { camera: [-0.3, 3.2, 0.5], target: [-0.3, 0, 0] },
      // As the leader stands: on the crest beside it, looking on along the ridge.
      eye: { camera: [-0.95, 0.95, 1.1], target: [-0.25, -0.08, -0.2] },
      close: { camera: [-0.95, 0.12, 0.12], target: [-0.32, -0.02, -0.03] },
      hitch: { camera: [-0.62, 0.1, 0.12], target: [-0.18, -0.01, 0] },
      back: { camera: [0.75, 0.06, 0.1], target: [0.15, 0, 0] },
    },
    controls: { progress, fall: range(0, 1, 0), plate: pick(["whole", "cutaway"]) },
    note: (v) => {
      const f = cinchPulleyPlacement(Number(v.progress), { fall: Number(v.fall) });
      const { sling, aslant } = f.state;
      const { fit, slack } = sling;
      return `phase ${f.phase} · ${(slack * 1000).toFixed(0)} mm of slack${fit.fits ? ` · ${fit.sling * 100} cm sling` : ""}\neasiest way off is ${(fit.hold.margin * 100).toFixed(0)}% longer than the loop${aslant === null ? "" : `\npull ${Math.round(aslant / DEG)}° off straight out; creeps past ${Math.round(creepAngle() / DEG)}°`}`;
    },
    View: CinchPulleyView,
  },
  munter: {
    label: "Munter hitch",
    camera: [0.06, -0.02, 0.36],
    target: [0, -0.05, 0],
    views: {
      close: { camera: [0.03, -0.03, 0.17], target: [0, -0.052, 0] },
      back: { camera: [-0.05, -0.02, -0.18], target: [0, -0.052, 0] },
      under: { camera: [0.06, -0.17, 0.12], target: [0, -0.052, 0] },
    },
    controls: { progress, show: pick(["tie", "holding", "takingIn"]) },
    note: (v) => (v.show === "tie" ? munterNote(Number(v.progress)) : v.show === "holding" ? "ring round the load strand: holding the second" : "ring round the brake strand: taking in"),
    View: MunterView,
  },
  clip: { label: "Rope clip", camera: [0.4, -0.2, 1.5], target: [0.02, -0.4, 0.08], controls: { progress }, note: (v) => `phase ${ropeClip(Number(v.progress)).phase}`, View: ClipView },
  rope: {
    label: "Rope, two draws",
    camera: [0.95, 0.45, 3.1],
    target: [0, 0.36, 0.05],
    views: {
      lower: { camera: [0.2, -0.18, 0.4], target: [-0.12, -0.27, 0.03] },
      upper: { camera: [0.42, 0.78, 0.4], target: [0.1, 0.63, 0.03] },
      "upper-side": { camera: [0.55, 0.66, 0.1], target: [0.1, 0.66, 0.02] },
      "lower-side": { camera: [0.38, -0.25, 0.06], target: [-0.12, -0.27, 0.03] },
    },
    controls: { slack: range(0, 12, LEAD_SLACK * 100, 0.1), climber: range(-0.4, 0.4, 0.1) },
    View: RopeView,
  },
};
