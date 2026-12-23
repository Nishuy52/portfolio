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
  const away = Math.max(0, Math.abs(off) - 0.1);
  // Blocks along the top, some to hold and some to step round.
  const k = Math.floor(s / 0.7);
  const [inS, inX] = [s / 0.7 - k - 0.5, off - (hash01(k, 1, 7) - 0.5) * 0.4];
  const block = (0.12 + 0.3 * hash01(k, 2, 7)) * smoothstep(0.42, 0.34, Math.abs(inS)) * smoothstep(0.24, 0.17, Math.abs(inX));
  return crestY(s) + block - 0.7 * away - 1.6 * Math.max(0, away - 0.3);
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
