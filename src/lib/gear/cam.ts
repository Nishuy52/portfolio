/**
 * Spring-loaded camming device: double axle, four lobes, single stem.
 *
 * FRAME (metres). Midpoint between the axles at the origin, axles parallel
 * to Z at x = ±s/2, stem hanging down −Y (the direction of pull), crack
 * walls the planes x = ±w/2.
 *
 * MECHANICS
 * - A lobe's working edge is a logarithmic spiral about its own axle,
 *   r(β) = Rmax·e^(−k(β+α)) with k = tan α. A log spiral crosses every
 *   radius at the same angle, so the cam angle α (between the axle→contact
 *   line and the wall normal) is 13.75° at every width. A placed lobe is a
 *   two-force member, so the wall reaction runs along that line; it holds
 *   while tan α ≤ µ.
 * - The contact is α BELOW the axle's level: when the stem is pulled down
 *   the axle drops relative to the contact and the lobe rolls on to a larger
 *   radius, so it presses harder.
 * - Double axle: each lobe turns on the FAR axle, so its radius is longer
 *   than half the crack: w/2 = r·cos α − s/2. The near axle runs in an arc
 *   slot in the lobe, whose end is the cam stop.
 * - Outer lobes bear on the +X wall and inner lobes on the −X wall.
 * - Fully open (φ = 0) the toe (Rmax) is in contact; fully retracted
 *   (φ = θmax) the heel (Rmin) is.
 *
 * SIZES: colours follow the common size sequence, ranges are rounded and
 * match the anchor engine's rack, except that three minimum widths are 1 mm
 * larger: with α = 13.75° and this axle spacing a wider range would leave
 * the retracted toes standing proud of the opposite side.
 */

import { ExtrudeGeometry, Path, Shape, type BufferGeometry } from "three";
import { DEG, bisect, clamp } from "./math";
import { ANODISED } from "./style";
import type { Vec3 } from "./types";

export const CAM_ANGLE = 13.75 * DEG;
const K = Math.tan(CAM_ANGLE);
/** Axle spacing as a fraction of the maximum width. */
const AXLE_SPACING = 0.35;

export interface CamSize {
  /** Same ids as the anchor engine's rack. */
  id: string;
  /** Number climbers use for this size. */
  label: string;
  color: string;
  /** Crack width range in metres. */
  minWidth: number;
  maxWidth: number;
}

export const CAM_SIZES: readonly CamSize[] = [
  { id: "cam-14", label: "0.3", color: ANODISED.blue, minWidth: 0.014, maxWidth: 0.023 },
  { id: "cam-16", label: "0.4", color: ANODISED.grey, minWidth: 0.016, maxWidth: 0.027 },
  { id: "cam-20", label: "0.5", color: ANODISED.purple, minWidth: 0.02, maxWidth: 0.034 },
  { id: "cam-24", label: "0.75", color: ANODISED.green, minWidth: 0.024, maxWidth: 0.041 },
  { id: "cam-30", label: "1", color: ANODISED.red, minWidth: 0.031, maxWidth: 0.052 },
  { id: "cam-37", label: "2", color: ANODISED.gold, minWidth: 0.038, maxWidth: 0.065 },
  { id: "cam-51", label: "3", color: ANODISED.blue, minWidth: 0.052, maxWidth: 0.088 },
  { id: "cam-67", label: "4", color: ANODISED.silver, minWidth: 0.067, maxWidth: 0.114 },
];

/** Look a cam up by id ("cam-30") or number ("1"). */
export function camSize(id: string): CamSize {
  const s = CAM_SIZES.find((c) => c.id === id || c.label === id);
  if (!s) throw new Error(`Unknown cam size ${id}`);
  return s;
}

/**
 * Expansion e = (w − min)/(max − min), 0 fully retracted, 1 fully open. The
 * same bands as the anchor engine's CAM_EXPANSION_BANDS.
 */
export const CAM_LIMITS = { overCammedBelow: 0.05, idealFrom: 0.15, idealTo: 0.5, tippedOutAbove: 0.75 } as const;

export interface CamDims {
  axleSpacing: number;
  axleRadius: number;
  /** Working-edge radii from the lobe's own axle, toe and heel. */
  rMax: number;
  rMin: number;
  /** Lobe rotation from fully open to fully retracted. */
  thetaMax: number;
  lobeThickness: number;
  /** Outer face to outer face of the outer lobes. */
  headWidth: number;
  /** Lobe centre-plane z: outer, inner (then mirrored). */
  lobeZ: readonly [number, number];
  /** Radius of the lobe's eye round its own axle. */
  eyeRadius: number;
  /** Radius of material round the slot's ends. */
  slotCap: number;
  /** Trigger-wire hole on a +X lobe, lobe-local at φ = 0. */
  wireAttach: readonly [number, number];
  stemRadius: number;
  triggerWidth: number;
  triggerHeight: number;
  /** Trigger bar centre height at φ = 0 and its full travel. */
  triggerRestY: number;
  triggerTravel: number;
  /** Centre of the thumb loop. */
  thumbY: number;
  thumbRadius: number;
}

const dimsCache = new Map<string, CamDims>();

export function camDims(size: CamSize): CamDims {
  const key = `${size.minWidth}|${size.maxWidth}`;
  const hit = dimsCache.get(key);
  if (hit) return hit;
  const W = size.maxWidth;
  const axleSpacing = AXLE_SPACING * W;
  const rMax = (W + axleSpacing) / (2 * Math.cos(CAM_ANGLE));
  const rMin = (size.minWidth + axleSpacing) / (2 * Math.cos(CAM_ANGLE));
  const thetaMax = Math.log(rMax / rMin) / K;
  const axleRadius = clamp(0.0009 + 0.028 * W, 0.0015, 0.0032);
  const lobeThickness = clamp(0.003 + 0.045 * W, 0.004, 0.0078);
  const headWidth = 0.016 + 0.48 * W;
  const outerZ = headWidth / 2 - lobeThickness / 2;
  const innerZ = Math.max(lobeThickness / 2 + axleRadius + 0.0012, outerZ - lobeThickness - 0.0014 - 0.05 * W);
  // Wire hole between the slot and the working edge, a little above the axle's level.
  const a0 = 12 * DEG;
  const slotOuter = axleSpacing + axleRadius;
  const ra = (slotOuter + rMax * Math.exp(-K * (a0 + CAM_ANGLE))) / 2;
  const partial = {
    axleSpacing,
    axleRadius,
    rMax,
    rMin,
    thetaMax,
    lobeThickness,
    headWidth,
    lobeZ: [outerZ, innerZ] as const,
    eyeRadius: Math.min(axleRadius * 2.1, (size.minWidth - axleSpacing) / 2),
    slotCap: Math.min(axleRadius * 1.9, rMin - axleSpacing),
    wireAttach: [ra * Math.cos(a0), ra * Math.sin(a0)] as const,
    stemRadius: clamp(0.002 + 0.016 * W, 0.0022, 0.0034),
    triggerWidth: clamp(0.026 + 0.35 * W, 0.034, 0.056),
    triggerHeight: 0.011,
    triggerRestY: -(rMax * 0.8 + 0.02),
    thumbRadius: 0.0115,
  };
  const travel = partial.triggerRestY - triggerYFor(partial, thetaMax);
  const dims: CamDims = { ...partial, triggerTravel: travel, thumbY: partial.triggerRestY - travel - 0.031 };
  dimsCache.set(key, dims);
  return dims;
}

type WireDims = Pick<CamDims, "axleSpacing" | "wireAttach" | "triggerRestY" | "triggerWidth">;

/** Wire hole of the +X lobe in the cam frame at lobe angle φ. */
function attachAt(d: WireDims, phi: number): [number, number] {
  const [x, y] = rotate2(d.wireAttach[0], d.wireAttach[1], -phi);
  return [x - d.axleSpacing / 2, y];
}

const wireFootX = (d: WireDims) => d.triggerWidth * 0.32;

/** Trigger height from the lobe angle: the wires do not stretch. */
function triggerYFor(d: WireDims, phi: number): number {
  const tx = wireFootX(d);
  const [x0, y0] = attachAt(d, 0);
  const L2 = (tx - x0) ** 2 + (d.triggerRestY - y0) ** 2;
  const [x, y] = attachAt(d, phi);
  return y - Math.sqrt(Math.max(0, L2 - (tx - x) ** 2));
}

/** Working-edge radius at lobe-local polar angle β (φ = 0 pose, +X lobe). */
export function lobeRadiusAt(d: CamDims, beta: number): number {
  return d.rMax * Math.exp(-K * (beta + CAM_ANGLE));
}

/** Working edge of the +X lobe at φ = 0, toe to heel, about its own axle. */
export function lobeProfile(d: CamDims, n = 48): [number, number][] {
  return Array.from({ length: n }, (_, i) => {
    const beta = -CAM_ANGLE + (i / (n - 1)) * d.thetaMax;
    const r = lobeRadiusAt(d, beta);
    return [r * Math.cos(beta), r * Math.sin(beta)];
  });
}

export interface CamFit {
  /** Lobe rotation from fully open, 0..θmax. +X lobes turn by −φ about +Z, −X lobes by +φ. */
  lobeAngle: number;
  /** Share of the lobe rotation used: 0 fully open, 1 fully retracted. */
  retraction: number;
  /** Share of the width range used: 0 fully retracted, 1 fully open; outside 0..1 when it does not fit. */
  expansion: number;
  /** Cam angle at the contact (constant for a log spiral). */
  contactAngle: number;
  /** Distance from a lobe's own axle to its contact. */
  contactRadius: number;
  /** Contact points on the two walls, cam frame xy. */
  contacts: readonly [readonly [number, number], readonly [number, number]];
  /** The lobes touch both walls. */
  contact: boolean;
  /** The crack is at least the cam's minimum width, so the head can go in. */
  fits: boolean;
  /** Too open: near the end of the range, or not touching at all. */
  tippedOut: boolean;
  /** Too tight: near or past full retraction, so it may not come out. */
  overCammed: boolean;
  /** In the band to aim for. */
  ideal: boolean;
}

/**
 * Lobe rotation that puts the working edges on walls `crackWidth` apart:
 * (w + s)/2 = r·cos α with r = Rmax·e^(−kφ), so φ = ln((W + s)/(w + s))/k.
 */
export function camLobeAngleForWidth(size: CamSize, crackWidth: number): CamFit {
  const d = camDims(size);
  const raw = Math.log((size.maxWidth + d.axleSpacing) / (Math.max(0, crackWidth) + d.axleSpacing)) / K;
  const lobeAngle = clamp(raw, 0, d.thetaMax);
  const expansion = (crackWidth - size.minWidth) / (size.maxWidth - size.minWidth);
  const e = 1e-9;
  const fits = expansion >= -e;
  const contact = fits && expansion <= 1 + e;
  const contactRadius = d.rMax * Math.exp(-K * lobeAngle);
  const cx = contactRadius * Math.cos(CAM_ANGLE) - d.axleSpacing / 2;
  const cy = -contactRadius * Math.sin(CAM_ANGLE);
  return {
    lobeAngle,
    retraction: lobeAngle / d.thetaMax,
    expansion,
    contactAngle: CAM_ANGLE,
    contactRadius,
    contacts: [[cx, cy], [-cx, cy]],
    contact,
    fits,
    tippedOut: expansion > CAM_LIMITS.tippedOutAbove + e,
    overCammed: expansion < CAM_LIMITS.overCammedBelow - e,
    ideal: expansion >= CAM_LIMITS.idealFrom - e && expansion <= CAM_LIMITS.idealTo + e,
  };
}

/** Width the lobes span at a lobe angle (inverse of camLobeAngleForWidth). */
export function camWidthAtLobeAngle(size: CamSize, lobeAngle: number): number {
  const d = camDims(size);
  return 2 * d.rMax * Math.exp(-K * clamp(lobeAngle, 0, d.thetaMax)) * Math.cos(CAM_ANGLE) - d.axleSpacing;
}

export interface LobePose {
  /** 1 bears on the +X wall, −1 on the −X wall. */
  side: 1 | -1;
  /** Axle position (the far axle from the wall it bears on). */
  position: Vec3;
  /** Rotation about +Z. */
  rotation: number;
}

export interface CamPose {
  lobeAngle: number;
  /** Outer +Z, inner +Z, inner −Z, outer −Z. */
  lobes: readonly LobePose[];
  /** Height of the trigger bar centre on the stem. */
  triggerY: number;
  /** Trigger wires, lobe end to trigger end, one per lobe. */
  wires: readonly (readonly [Vec3, Vec3])[];
}

/** Every moving part from the ONE lobe-angle parameter. */
export function camPose(size: CamSize, lobeAngle: number): CamPose {
  const d = camDims(size);
  const phi = clamp(lobeAngle, 0, d.thetaMax);
  const [oz, iz] = d.lobeZ;
  const zs = [oz, iz, -iz, -oz];
  const sides = [1, -1, -1, 1] as const;
  const triggerY = triggerYFor(d, phi);
  const [ax, ay] = attachAt(d, phi);
  const lobes = zs.map((z, i): LobePose => ({
    side: sides[i],
    position: [(-sides[i] * d.axleSpacing) / 2, 0, z],
    rotation: -sides[i] * phi,
  }));
  const wires = zs.map((z, i): readonly [Vec3, Vec3] => {
    // On the outer face of each lobe, then in to the trigger.
    const face = z + Math.sign(z) * (d.lobeThickness / 2 + 0.0004);
    return [
      [sides[i] * ax, ay, face],
      [sides[i] * wireFootX(d), triggerY, Math.sign(z) * 0.003],
    ];
  });
  return { lobeAngle: phi, lobes, triggerY, wires };
}

function rotate2(x: number, y: number, a: number): [number, number] {
  const c = Math.cos(a), s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
}

const polar = (r: number, a: number): [number, number] => [r * Math.cos(a), r * Math.sin(a)];

/** Outline of the +X lobe about its own axle at φ = 0, anticlockwise from the toe. */
export function lobeOutline(d: CamDims): [number, number][] {
  const pts = lobeProfile(d, 56);
  const s = d.axleSpacing;
  const heel = d.thetaMax - CAM_ANGLE;
  // Heel: round to the outside of the slot's far end, which sits at θmax.
  for (let i = 1; i <= 5; i++) {
    const t = i / 5;
    pts.push(polar(d.rMin + (s + d.slotCap - d.rMin) * t, heel + CAM_ANGLE * t));
  }
  const [cx, cy] = polar(s, d.thetaMax);
  for (let i = 1; i <= 8; i++) {
    const [x, y] = polar(d.slotCap, d.thetaMax + (Math.PI * i) / 8);
    pts.push([cx + x, cy + y]);
  }
  // Back to the eye, round it, then out along the toe's trailing edge.
  const from = d.thetaMax + Math.PI * 0.42;
  const to = 1.5 * Math.PI;
  for (let i = 0; i <= 12; i++) pts.push(polar(d.eyeRadius, from + ((to - from) * i) / 12));
  const [tx, ty] = pts[0];
  // A shallow hollow in the trailing edge, kept clear of the slot.
  const p1: [number, number] = [s * 0.8, -d.slotCap * 1.05];
  for (let i = 1; i < 8; i++) {
    const t = i / 8;
    const q = (a: number, b: number, c: number) => (1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c;
    pts.push([q(0, p1[0], tx), q(-d.eyeRadius, p1[1], ty)]);
  }
  return pts;
}

/** Extruded +X lobe about its own axle, centred on z = 0 (mirror in X for the −X side). */
export function buildLobeGeometry(size: CamSize): BufferGeometry {
  const d = camDims(size);
  const shape = new Shape();
  lobeOutline(d).forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
  const s = d.axleSpacing;
  // Slot for the other axle: from φ = 0 (angle 0) to θmax, with running clearance.
  const slot = new Path();
  const w = d.axleRadius * 1.12;
  const n = 14;
  for (let i = 0; i <= n; i++) {
    const [x, y] = polar(s + w, (d.thetaMax * i) / n);
    if (i) slot.lineTo(x, y);
    else slot.moveTo(x, y);
  }
  const cap = (a: number, start: number) => {
    const [cx, cy] = polar(s, a);
    for (let i = 1; i < 6; i++) {
      const [x, y] = polar(w, start + (Math.PI * i) / 6);
      slot.lineTo(cx + x, cy + y);
    }
  };
  cap(d.thetaMax, d.thetaMax);
  for (let i = n; i >= 0; i--) slot.lineTo(...polar(s - w, (d.thetaMax * i) / n));
  cap(0, Math.PI);
  shape.holes.push(slot);
  // Lightening holes in the web between the slot and the working edge.
  for (const f of [0.38, 0.6]) {
    const beta = d.thetaMax * f;
    const inner = s + w;
    const outer = lobeRadiusAt(d, beta);
    const r = (outer - inner) * 0.27;
    if (r < 0.0009) continue;
    const [x, y] = polar((inner + outer) / 2, beta);
    const hole = new Path();
    hole.absarc(x, y, r, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  const bevel = d.lobeThickness * 0.1;
  const geo = new ExtrudeGeometry(shape, {
    depth: d.lobeThickness - 2 * bevel,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
    curveSegments: 14,
  });
  geo.translate(0, 0, -d.lobeThickness / 2 + bevel);
  return geo;
}

/** How far the head reaches to each side at a lobe angle (must stay inside the crack). */
export function camHalfExtent(size: CamSize, lobeAngle: number): number {
  const d = camDims(size);
  return Math.max(...lobeOutline(d).map(([x, y]) => Math.abs(rotate2(x, y, -lobeAngle)[0] - d.axleSpacing / 2)));
}

/** Smallest lobe angle whose head is narrower than `width` (θmax if none is). */
export function camLobeAngleToEnter(size: CamSize, width: number): number {
  const d = camDims(size);
  return bisect((phi) => width / 2 - camHalfExtent(size, phi), 0, d.thetaMax);
}

/** Trigger bar: a boss that slides on the stem with a finger scoop each side, centred on the origin. */
export function buildCamTriggerGeometry(size: CamSize): BufferGeometry {
  const { triggerWidth: w, triggerHeight: h, stemRadius } = camDims(size);
  const boss = stemRadius + 0.0032;
  const s = new Shape();
  const half = (m: 1 | -1) => {
    s.quadraticCurveTo(m * w * 0.3, -h * 0.62, m * w * 0.5, -h * 0.14);
    s.quadraticCurveTo(m * w * 0.53, h * 0.3, m * w * 0.46, h * 0.36);
  };
  s.moveTo(0, -h * 0.62);
  half(1);
  s.quadraticCurveTo(w * 0.26, -h * 0.1, boss, h * 0.42);
  s.lineTo(boss * 0.8, h * 0.75);
  s.lineTo(-boss * 0.8, h * 0.75);
  s.lineTo(-boss, h * 0.42);
  s.quadraticCurveTo(-w * 0.26, -h * 0.1, -w * 0.46, h * 0.36);
  s.quadraticCurveTo(-w * 0.53, h * 0.3, -w * 0.5, -h * 0.14);
  s.quadraticCurveTo(-w * 0.3, -h * 0.62, 0, -h * 0.62);
  const depth = 2 * (stemRadius + 0.0022);
  const geo = new ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.0006, bevelThickness: 0.0006, bevelSegments: 1, curveSegments: 10 });
  geo.translate(0, 0, -depth / 2);
  return geo;
}

/** Block that joins the two axles to the stem, between the inner lobes. */
export function buildCamTerminalGeometry(size: CamSize): BufferGeometry {
  const d = camDims(size);
  const half = d.axleSpacing / 2, r = d.axleRadius * 1.7;
  const s = new Shape();
  s.absarc(half, 0, r, -Math.PI * 0.35, Math.PI / 2, false);
  s.absarc(-half, 0, r, Math.PI / 2, Math.PI * 1.35, false);
  s.lineTo(-d.stemRadius * 1.5, -r * 2.6);
  s.lineTo(d.stemRadius * 1.5, -r * 2.6);
  const depth = Math.max(0.003, 2 * (d.lobeZ[1] - d.lobeThickness / 2) - 0.001);
  const geo = new ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 12 });
  geo.translate(0, 0, -depth / 2);
  return geo;
}

/** Thumb loop: the stem opening into a ring, starting and ending at the stem. */
export function camThumbLoopPath(size: CamSize): Vec3[] {
  const d = camDims(size);
  const r = d.thumbRadius;
  const pts: Vec3[] = [];
  for (let i = 0; i <= 30; i++) {
    const a = Math.PI / 2 + (Math.PI * 2 * i) / 30;
    // Slightly taller than wide.
    pts.push([r * Math.cos(a), d.thumbY + r * 1.12 * Math.sin(a), 0]);
  }
  return pts;
}
