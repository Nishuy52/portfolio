/**
 * Progress capture on a slung boulder: where the climb gains the ridge there
 * is no bolt, so a sling goes over a boulder and the pulley hangs from that.
 * Same frame as the horn: origin at the sling line.
 */

import { carabinerPoints } from "./carabiner";
import { HORN_PHASES, HORN_SLINGS, chipped, fitHornSling, hornPlacement, loaded, type Horn, type HornPhase, type HornPlacementState } from "./horn";
import { vSub } from "./math";
import { PULLEY_PHASES, pulleyPlacement, type PulleyPhase, type PulleyState, type Threading } from "./progressCapture";
import type { PhaseSpan, PlacementFrame, Vec3 } from "./types";

/** A boulder to hang it from when the scene gives none. */
export const SLUNG_BOULDER: Horn = { outline: chipped(0.62, 0.46, 3, [22, 58, 112, 150, 198, 242, 296, 338]), height: 0.36, gap: 0.06, lean: 0.05 };

export type SlungPulleyPhase = `sling-${HornPhase}` | PulleyPhase;
/** Share of the time spent slinging the boulder. */
const SLINGING = 0.35;
export const SLUNG_PULLEY_PHASES: readonly PhaseSpan<SlungPulleyPhase>[] = [
  ...HORN_PHASES.map((p) => ({ name: `sling-${p.name}` as const, start: p.start * SLINGING, end: p.end * SLINGING })),
  ...PULLEY_PHASES.map((p) => ({ name: p.name, start: SLINGING + p.start * (1 - SLINGING), end: SLINGING + p.end * (1 - SLINGING) })),
];

export interface SlungPulleyState {
  sling: HornPlacementState;
  /** Null until the sling is on, and for good if none fits. */
  pulley: PulleyState | null;
}

/** Where a locker's wide end bears in a weighted sling, for pulleyHang and pulleyPlacement; null if no sling fits. */
export function slungSeat(boulder: Horn, sling?: number): Vec3 | null {
  const fit = fitHornSling(boulder, sling ? [sling] : HORN_SLINGS);
  if (!fit.fits) return null;
  const { bar } = loaded(boulder, fit.sling)!;
  return vSub(bar, [0, carabinerPoints("offset-d").rodRadius, 0]);
}

/** Sling the boulder, pull it down snug, then rig the pulley on it as on a bolt. */
export function slungPulleyPlacement(
  progress: number,
  opts: { boulder?: Horn; sling?: number; rope?: number; threading?: Threading; run?: number } = {},
): PlacementFrame<SlungPulleyPhase, SlungPulleyState> {
  const { boulder = SLUNG_BOULDER, sling, ...pulleyOpts } = opts;
  const p = Math.min(1, Math.max(0, progress));
  const seat = slungSeat(boulder, sling);
  const first = hornPlacement(p / SLINGING, { horn: boulder, sling });
  if (p < SLINGING || !seat) {
    const phase = `sling-${first.phase}` as const;
    const { left, right } = first.grips;
    return { ...first, progress: p, phase, state: { sling: { ...first.state, carabiner: null }, pulley: null }, grips: { ...(left && { left: { ...left, phase } }), ...(right && { right: { ...right, phase } }) } };
  }
  const f = pulleyPlacement((p - SLINGING) / (1 - SLINGING), { ...pulleyOpts, seat });
  return { ...f, progress: p, state: { sling: { ...first.state, carabiner: null }, pulley: f.state } };
}
