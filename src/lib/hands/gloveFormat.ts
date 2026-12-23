/**
 * How the glove's surface is packed: places to a twentieth of a millimetre,
 * vertices in the order they are first used, and every number as its small
 * difference from what came before, so that the file compresses well.
 */

import type { TriangleMesh } from "./decimate";
import { orderForCache } from "./vertexOrder";

const PLACE = 2e4;

/** Signed to unsigned with small sizes staying small. */
const fold = (v: number) => (v < 0 ? -2 * v - 1 : 2 * v);
const unfold = (v: number) => (v & 1 ? -(v + 1) / 2 : v / 2);

export function packGlove({ positions, index }: TriangleMesh): string {
  const order = orderForCache(index, positions.length / 3);
  const ids = new Map<number, number>();
  const data: number[] = [positions.length / 3];
  const places: number[] = [];
  for (const v of order) {
    // 0 is the next new vertex, n the one n places back.
    let id = ids.get(v);
    data.push(id === undefined ? 0 : ids.size - id);
    if (id === undefined) {
      ids.set(v, (id = ids.size));
      for (let k = 0; k < 3; k++) places.push(Math.round(positions[v * 3 + k] * PLACE));
    }
  }
  places.forEach((v, i) => data.push(fold(i < 3 ? v : v - places[i - 3])));
  // Low bytes, then high bytes.
  const words = Uint16Array.from(data);
  let text = "";
  for (const w of words) text += String.fromCharCode(w & 255);
  for (const w of words) text += String.fromCharCode(w >> 8);
  return btoa(text);
}

export function unpackGlove(text: string): TriangleMesh {
  const bytes = atob(text);
  const length = bytes.length / 2;
  const word = (i: number) => bytes.charCodeAt(i) | (bytes.charCodeAt(length + i) << 8);
  const numbers = word(0) * 3;
  const index: number[] = [];
  let next = 0;
  for (let i = 1; i < length - numbers; i++) {
    const back = word(i);
    index.push(back === 0 ? next++ : next - back);
  }
  const places: number[] = [];
  for (let i = 0; i < numbers; i++) places.push(unfold(word(length - numbers + i)) + (i < 3 ? 0 : places[i - 3]));
  return { positions: places.map((v) => v / PLACE), index };
}
