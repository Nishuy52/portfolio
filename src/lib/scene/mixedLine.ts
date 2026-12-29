/**
 * What the mixed pitches offer a climber (SPEC §16a, §16b): cracks shaped for
 * hexes and tricams, holds for gloved hands on P3, and on P4 a sequence for
 * two ice tools, edges to hook and ice thick enough to stick. Positions only;
 * face.ts shapes the rock and ice to match and measures the result.
 */

export interface CrackPlacement {
  /** Which crack (index into the tracks in face.ts). */
  track: number;
  v: number;
  /** A constriction for a hex or a nut, or a flare with a pocket for a tricam. */
  suits: "nut" | "hex" | "tricam";
  /** Width of the crack where the piece sits, metres. */
  width: number;
  /** Which wall has the pocket for the point of a tricam: -1 left, 1 right. */
  pocket?: -1 | 1;
}

export const CRACK_PLACEMENTS: readonly CrackPlacement[] = [
  { track: 1, v: 4.52, suits: "nut", width: 0.0288 },
  { track: 1, v: 12.15, suits: "hex", width: 0.044 },
  { track: 1, v: 13.35, suits: "tricam", width: 0.034, pocket: -1 },
  { track: 0, v: 14.6, suits: "tricam", width: 0.04, pocket: 1 },
  { track: 1, v: 15.55, suits: "hex", width: 0.05 },
  { track: 1, v: 19.65, suits: "tricam", width: 0.036, pocket: 1 },
  { track: 0, v: 20.9, suits: "hex", width: 0.04 },
  { track: 1, v: 21.35, suits: "tricam", width: 0.03, pocket: -1 },
  { track: 0, v: 22.5, suits: "hex", width: 0.05 },
];

/** How far up and down a placement shapes its crack, metres. */
export const PLACEMENT_REACH = 0.42;

export interface Edge {
  u: number;
  v: number;
  /** Length of the edge and how far it stands out, metres. */
  length: number;
  depth: number;
  /** Rise along the edge per metre to the right. */
  slope: number;
  /** For the pick of an ice tool, or for a gloved hand. */
  use: "hook" | "hold";
}

export const EDGES: readonly Edge[] = [
  // P3: hands on rock.
  { u: 0.28, v: 11.75, length: 0.2, depth: 0.045, slope: 0.1, use: "hold" },
  { u: -0.38, v: 12.25, length: 0.17, depth: 0.05, slope: -0.14, use: "hold" },
  { u: 0.32, v: 12.7, length: 0.24, depth: 0.055, slope: 0.05, use: "hold" },
  { u: -0.32, v: 13.2, length: 0.18, depth: 0.045, slope: 0.12, use: "hold" },
  { u: 0.3, v: 13.7, length: 0.16, depth: 0.05, slope: -0.1, use: "hold" },
  { u: -0.36, v: 14.2, length: 0.22, depth: 0.05, slope: 0.06, use: "hold" },
  { u: 0.34, v: 14.7, length: 0.18, depth: 0.045, slope: 0.16, use: "hold" },
  { u: -0.34, v: 15.15, length: 0.2, depth: 0.05, slope: -0.08, use: "hold" },
  { u: 0.3, v: 15.65, length: 0.2, depth: 0.055, slope: 0.08, use: "hold" },
  { u: -0.36, v: 16.1, length: 0.18, depth: 0.05, slope: 0.1, use: "hold" },
  // On the wall side of the frame while the view is out at a card.
  { u: 0.62, v: 3.2, length: 0.2, depth: 0.05, slope: 0.08, use: "hold" },
  { u: 0.42, v: 3.6, length: 0.16, depth: 0.045, slope: -0.1, use: "hold" },
  { u: -0.62, v: 8.2, length: 0.2, depth: 0.05, slope: -0.08, use: "hold" },
  { u: -0.44, v: 8.6, length: 0.17, depth: 0.045, slope: 0.12, use: "hold" },
  { u: 0.64, v: 13.2, length: 0.2, depth: 0.05, slope: 0.1, use: "hold" },
  { u: 0.62, v: 13.65, length: 0.18, depth: 0.045, slope: -0.06, use: "hold" },
  { u: -0.66, v: 22.4, length: 0.12, depth: 0.026, slope: 0.1, use: "hook" },
  { u: -0.68, v: 22.8, length: 0.1, depth: 0.024, slope: -0.1, use: "hook" },
  // P4: picks on small edges, between the patches of ice below.
  { u: -0.3, v: 19.35, length: 0.12, depth: 0.026, slope: 0.12, use: "hook" },
  { u: 0.3, v: 19.75, length: 0.1, depth: 0.022, slope: -0.1, use: "hook" },
  { u: 0.34, v: 20.55, length: 0.12, depth: 0.028, slope: 0.14, use: "hook" },
  { u: -0.34, v: 20.95, length: 0.1, depth: 0.024, slope: -0.12, use: "hook" },
  { u: 0.34, v: 21.75, length: 0.09, depth: 0.022, slope: 0.08, use: "hook" },
  { u: 0.02, v: 22.5, length: 0.12, depth: 0.026, slope: -0.08, use: "hook" },
  { u: -0.4, v: 22.9, length: 0.1, depth: 0.024, slope: 0.15, use: "hook" },
  { u: -0.36, v: 23.7, length: 0.12, depth: 0.028, slope: -0.1, use: "hook" },
];

/** Patches of ice on P4 that take a pick: centre, half width and height. */
export const ICE_PATCHES: readonly { u: number; v: number; halfWidth: number; halfHeight: number }[] = [
  { u: -0.32, v: 20.15, halfWidth: 0.2, halfHeight: 0.34 },
  { u: 0.36, v: 21.2, halfWidth: 0.19, halfHeight: 0.36 },
  { u: -0.34, v: 22.1, halfWidth: 0.22, halfHeight: 0.38 },
  { u: 0.14, v: 23.45, halfWidth: 0.5, halfHeight: 0.7 },
  { u: 0.16, v: 24.1, halfWidth: 0.2, halfHeight: 0.34 },
];
