/** Unevenness of the drawing, worked out once per vertex. */

import { Float32BufferAttribute } from "three";

const hash = (x: number, y: number, z: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
};
const smooth = (t: number) => t * t * (3 - 2 * t);
function noise(x: number, y: number, z: number): number {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [smooth(x - i), smooth(y - j), smooth(z - k)];
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const [a, b, d] = [c & 1, (c >> 1) & 1, c >> 2];
    sum += (a ? u : 1 - u) * (b ? v : 1 - v) * (d ? w : 1 - w) * hash(i + a, j + b, k + d);
  }
  return sum;
}

/** The hand's unevenness, baked per vertex so no pixel pays for it: pen
 *  pressure, breaks in the line, and the wobble of the wash's edge. */
export function penNoise(rest: ArrayLike<number>): Float32BufferAttribute {
  const out = new Float32Array(rest.length);
  for (let i = 0; i < rest.length; i += 3) {
    const [x, y, z] = [rest[i], rest[i + 1], rest[i + 2]];
    out[i] = noise(x * 140, y * 140, z * 140);
    out[i + 1] = noise(x * 60 + 7, y * 60 + 7, z * 60 + 7);
    out[i + 2] = noise(x * 110, y * 110, z * 110);
  }
  return new Float32BufferAttribute(out, 3);
}
