/** A narrow, blocky ridge to try the second on: the real one comes from the
 *  journey. Climbs away along -z, winding a little. */

import { type Vec3, smoothstep } from "@/lib/scene/math";
import type { Surface } from "@/lib/scene/mountain";
import { hash01 } from "@/lib/scene/noise";
import type { ScramblePath } from "@/lib/scene/second";
import { addGrid, emptyMesh, toSurface } from "@/lib/scene/solids";

const LENGTH = 9;
const crestX = (s: number) => 0.45 * Math.sin(s * 0.55);
const crestY = (s: number) => 0.16 * s + 0.12 * Math.sin(s * 1.3);

function heightAt(x: number, z: number): number {
  const s = -z;
  const off = x - crestX(s);
  const away = Math.max(0, Math.abs(off) - 0.32);
  // Low steps to go over, and taller blocks beside the way to hold.
  const block = (every: number, shift: number, seed: number, wide: number, at: (h: number) => number, high: (h: number) => number) => {
    const k = Math.floor((s + shift) / every);
    const [inS, inX] = [(s + shift) - (k + 0.5) * every, off - at(hash01(k, 1, seed))];
    return high(hash01(k, 2, seed)) * smoothstep(every * 0.42, every * 0.36, Math.abs(inS)) * smoothstep(wide, wide * 0.75, Math.abs(inX));
  };
  const step = block(1.1, 0.2, 7, 0.34, (h) => (h - 0.5) * 0.2, (h) => 0.08 + 0.2 * h);
  const tall = block(0.95, 0, 21, 0.2, (h) => (h > 0.5 ? 1 : -1) * 0.36, (h) => (h < 0.3 ? 0 : 0.55 + 0.6 * h));
  return crestY(s) + Math.max(step, tall) - 0.8 * away - 1.4 * Math.max(0, away - 0.3);
}

export const TEST_RIDGE: ScramblePath = {
  length: LENGTH,
  at(s) {
    const [dx, dy] = [(crestX(s + 0.2) - crestX(s - 0.2)) / 0.4, (crestY(s + 0.2) - crestY(s - 0.2)) / 0.4];
    return { position: [crestX(s), crestY(s), -s], heading: -Math.atan2(dx, 1), slope: Math.atan(dy) };
  },
  heightAt,
};
/** The hitch on the leader's anchor, past the end. */
export const TEST_HITCH: Vec3 = [0.3, crestY(LENGTH + 3) + 1.2, -(LENGTH + 3)];

export function drawTestRidge(): Surface {
  const mesh = emptyMesh();
  const [nx, ns] = [80, 260];
  addGrid(nx + 1, ns + 1, (i, j) => {
    const s = -2 + (j / ns) * (LENGTH + 6);
    const x = crestX(s) + ((i / nx) * 2 - 1) ** 3 * 4 + ((i / nx) * 2 - 1) * 0.8;
    return { p: [x, heightAt(x, -s), -s], cover: [-1, 0, 0] };
  }, mesh);
  return toSurface(mesh);
}
