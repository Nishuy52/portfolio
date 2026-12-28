"use client";

import { useFrame } from "@react-three/fiber";
import type { BufferAttribute, BufferGeometry, Mesh, Object3D, WebGLRenderer, Camera } from "three";

/** The first time something is drawn, its geometry goes to the graphics card
 *  and the driver finishes its shaders. All at once, as a part of the scene
 *  comes into view, that is a stall one can see. So each part is first drawn
 *  into a single pixel, a little of it in each frame, before it is let in. */

/** To the graphics card in one frame, bytes; one mesh may be more. */
const PER_FRAME = 1_500_000;
/** Drawn ahead in one frame, milliseconds of the main thread. */
const TIME = 4;

const queue: { left: Mesh[]; done: () => void }[] = [];
/** What is on the graphics card already. */
const sent = new WeakSet<object>();

/** What drawing this sends to the graphics card that has not been sent. */
export function newBytes(geometry: BufferGeometry): number {
  let bytes = 0;
  for (const a of [...Object.values(geometry.attributes), geometry.index]) {
    const buffer = a && ("data" in a ? a.data : (a as BufferAttribute));
    if (!buffer || sent.has(buffer)) continue;
    sent.add(buffer);
    bytes += buffer.array.byteLength;
  }
  return bytes;
}

/** Settles once all that is in here has been drawn. Its shaders must be
 *  compiled, and frames must be asked for as long as it takes. */
export function warmUp(root: Object3D, invalidate: () => void): Promise<void> {
  const left: Mesh[] = [];
  const look = (o: Object3D): void => {
    // Only there to be taken from, and never drawn.
    if (o.userData.apart) return;
    if ((o as Mesh).geometry && (o as Mesh).material) left.push(o as Mesh);
    o.children.forEach(look);
  };
  look(root);
  return new Promise((done) => {
    queue.push({ left, done });
    invalidate();
  });
}

/** Draws the next of them; true if there are more. */
export function drawAhead(gl: Pick<WebGLRenderer, "render" | "setScissor" | "setScissorTest" | "autoClear">, camera: Camera, now = () => performance.now()): boolean {
  if (!queue.length) return false;
  const start = now(), { autoClear } = gl;
  gl.autoClear = false;
  gl.setScissor(0, 0, 1, 1);
  gl.setScissorTest(true);
  for (let bytes = 0; queue.length && bytes < PER_FRAME && now() - start < TIME; ) {
    const mesh = queue[0].left.pop();
    if (!mesh) {
      queue.shift()!.done();
      continue;
    }
    bytes += newBytes(mesh.geometry);
    const { visible, frustumCulled, children } = mesh;
    // By itself: what hangs on it has its own turn.
    Object.assign(mesh, { visible: true, frustumCulled: false, children: [] });
    gl.render(mesh as Object3D as never, camera);
    Object.assign(mesh, { visible, frustumCulled, children });
  }
  gl.setScissorTest(false);
  gl.autoClear = autoClear;
  return queue.length > 0;
}

/** Before the picture itself is drawn, over that one pixel too. */
export function useWarmUp(): void {
  useFrame(({ gl, camera, invalidate }) => {
    if (drawAhead(gl, camera)) invalidate();
  }, -0.2);
}
