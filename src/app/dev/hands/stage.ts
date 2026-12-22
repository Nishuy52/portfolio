/** One preview scene: hands, tools, the things they work on, and a wall. */

import { BoxGeometry, type BufferGeometry, Group, Mesh, PlaneGeometry, Vector3 } from "three";
import { type ClimbState, type HandQuality, type HandsInput, TASKS, type TaskFrame, type TaskName, createHandPair, finishProp } from "@/lib/hands";
import { createProps } from "./models";
import { ROUTES, type Route, type RouteName, WALL_Z } from "./sequences";

const rand = (i: number) => {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** A broken plane, with a block under each hold, so grips have something to
 *  be on. Rock-coloured, ice-coloured, or some of each. */
function wall(route: Route): BufferGeometry {
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const rock = [0.42, 0.38, 0.33], ice = [0.62, 0.79, 0.86];
  const iceAt = (x: number, y: number) => route.ground === "ice" || (route.ground === "mixed" && Math.sin(x * 9 + 2) + Math.sin(y * 7 + x * 3) > 0.35);
  const add = (g: BufferGeometry, at: Vector3, rough: number, hold = false) => {
    const flat = g.toNonIndexed();
    const p = flat.attributes.position;
    for (let i = 0; i < p.count; i += 3) {
      const base = pos.length / 3;
      const mid = new Vector3();
      for (let k = 0; k < 3; k++) {
        const v = new Vector3().fromBufferAttribute(p, i + k).add(at);
        const cell = Math.round(v.x * 40) * 57 + Math.round(v.y * 40) * 131;
        v.z += (rand(cell) - 0.75) * rough;
        mid.add(v.clone().divideScalar(3));
        pos.push(v.x, v.y, v.z);
      }
      const c = !hold && iceAt(mid.x, mid.y) ? ice : rock;
      for (let k = 0; k < 3; k++) col.push(...c);
      idx.push(base, base + 1, base + 2);
    }
  };
  add(new PlaneGeometry(2.4, 2.6, 22, 24), new Vector3(0, 0.4, 0), route.ground === "ice" ? 0.02 : 0.034);
  for (const s of [...route.plan.steps]) {
    if (s.kind === "stick" || s.kind === "gear") continue;
    // The top edge of the block is the hold.
    const z = s.kind === "hook" ? s.position.z : 0.03;
    add(new BoxGeometry(0.11, 0.05, z + 0.05), new Vector3(s.position.x, s.position.y - 0.028, (z - 0.05) / 2), 0.004, true);
  }
  return finishProp(pos, col, idx);
}

export function createStage(quality: HandQuality) {
  const pair = createHandPair(quality);
  const props = createProps(pair.materials);
  const climb = new Group();
  const root = new Group();
  root.add(pair.object, props.object, climb);
  const walls = new Map<string, Group>();



  const show = (input: HandsInput, frame?: TaskFrame) => {
    props.show(frame?.things ?? []);
    return pair.update(input);
  };

  return {
    root,
    pair,
    showHands(input: HandsInput) {
      climb.visible = false;
      return show(input);
    },
    showTask(name: TaskName, t: number) {
      climb.visible = false;
      const f = TASKS[name].sample(t);
      return show({ left: f.left, right: f.right }, f);
    },
    showClimb(name: RouteName, t: number): ClimbState {
      const route: Route = ROUTES[name];
      let w = walls.get(name);
      if (!w) {
        const g = wall(route);
        w = new Group();
        w.add(new Mesh(g, pair.materials.prop), new Mesh(g, pair.materials.propOutline));
        walls.set(name, w);
        climb.add(w);
      }
      for (const [k, o] of walls) o.visible = k === name;
      climb.visible = true;
      const s = route.plan.sample(t);
      // The body rises; in rig space the wall sinks past.
      const at = new Vector3(0, -0.1, WALL_Z).sub(s.bodyOffset);
      climb.position.copy(at);

      const move = (h: ClimbState["left"]) => ({
        target: { ...h.target, position: h.target.position.clone().add(at) },
        pose: h.pose,
        tool: h.tool && { position: h.tool.position.clone().add(at), quaternion: h.tool.quaternion },
      });
      show({ left: move(s.left), right: move(s.right) });
      return s;
    },
    dispose() {
      pair.dispose();
    },
  };
}
export type Stage = ReturnType<typeof createStage>;
