import { BufferAttribute, BufferGeometry, Camera, Group, Mesh, type Object3D } from "three";
import { expect, it, vi } from "vitest";
import { drawAhead, warmUp } from "./warmUp";

const part = (megabytes: number) => new Mesh(new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(megabytes * 250_000), 3)));

it("a new part goes to the graphics card a little in each frame, into one pixel", async () => {
  const [near, far, hidden] = [part(1), part(1), part(1)];
  hidden.visible = false;
  const spare = part(1);
  spare.userData.apart = true;
  const group = new Group().add(near, far, hidden, spare);
  const drawn: Object3D[] = [];
  let clipped = false;
  const gl = {
    autoClear: true,
    setScissor: vi.fn(),
    setScissorTest: (on: boolean) => void (clipped = on),
    render: (o: Object3D) => {
      expect(clipped && o.visible && !o.frustumCulled && !gl.autoClear).toBe(true);
      drawn.push(o);
    },
  };
  const done = vi.fn();
  const all = warmUp(group, () => {}).then(done);
  const frame = () => drawAhead(gl as never, new Camera(), () => 0);

  expect(frame()).toBe(true);
  expect(drawn).toHaveLength(2);
  await Promise.resolve();
  expect(done).not.toHaveBeenCalled();
  while (frame());
  await all;
  expect(new Set(drawn)).toEqual(new Set([near, far, hidden]));
  expect([clipped, gl.autoClear, hidden.visible, near.frustumCulled]).toEqual([false, true, false, true]);
});
