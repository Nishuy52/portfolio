/**
 * Stand-ins for the gear the hands work on, so poses can be judged before
 * the gear library is merged. Right sizes and grip points, simple shapes.
 */

import {
  BoxGeometry,
  type BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  Matrix4,
  Mesh,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from "three";
import { type HandMaterials, type ModelName, type Thing, TOOL_COLOURS, finishProp } from "@/lib/hands";

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);
interface Bit {
  g: BufferGeometry;
  c: string;
}

function merge(bits: Bit[]): BufferGeometry {
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (const { g, c } of bits) {
    const base = pos.length / 3;
    const p = g.attributes.position;
    const rgb = [1, 3, 5].map((i) => (parseInt(c.slice(i, i + 2), 16) / 255) ** 2.2);
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      col.push(...rgb);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) idx.push(base + i);
    g.dispose();
  }
  return finishProp(pos, col, idx);
}

const put = (g: BufferGeometry, p: Vector3, q = new Quaternion()) => g.applyMatrix4(new Matrix4().compose(p, q, V(1, 1, 1)));
const rod = (a: Vector3, b: Vector3, r: number, c: string, r2 = r): Bit => {
  const d = b.clone().sub(a);
  return { g: put(new CylinderGeometry(r2, r, d.length(), 12), a.clone().lerp(b, 0.5), new Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize())), c };
};
const tube = (points: Vector3[], r: number, c: string, closed = false): Bit => ({ g: new TubeGeometry(new CatmullRomCurve3(points, closed, "centripetal"), points.length * 6, r, 8, closed), c });
const box = (w: number, h: number, d: number, p: Vector3, c: string, q?: Quaternion): Bit => ({ g: put(new BoxGeometry(w, h, d), p, q), c });
const ball = (r: number, p: Vector3, c: string): Bit => ({ g: put(new SphereGeometry(r, 14, 10), p), c });

const ALLOY = "#B8BCC1";
const DARK = "#3A3F45";
const SLING = "#C98A3A";

/** Offset-D outline, gate side right, hung from its narrow... wide end up. */
const FRAME: [number, number][] = [[0.017, 0.022], [0.012, 0.042], [-0.006, 0.05], [-0.022, 0.038], [-0.023, 0.0], [-0.02, -0.034], [-0.006, -0.048], [0.012, -0.043], [0.02, -0.028]];
const PEAR: [number, number][] = [[0.02, 0.024], [0.022, 0.04], [0.008, 0.054], [-0.012, 0.052], [-0.026, 0.036], [-0.022, 0.0], [-0.014, -0.036], [0, -0.05], [0.013, -0.042], [0.0185, -0.026]];
const outline = (pts: [number, number][]) => pts.map(([x, y]) => V(x, y, 0));

type Update = (thing: Extract<Thing, { kind: "model" }>) => void;
interface Built {
  object: Group;
  update?: Update;
}

function builder(m: HandMaterials) {
  const part = (bits: Bit[]) => {
    const g = merge(bits);
    const o = new Group();
    o.add(new Mesh(g, m.prop), new Mesh(g, m.propOutline));
    return o;
  };
  const sling = (from: number, to: number, w = 0.011): Bit[] => [
    { g: put(new BoxGeometry(w, from - to, 0.0022), V(0, (from + to) / 2, 0.0025)), c: SLING },
    { g: put(new BoxGeometry(w, from - to, 0.0022), V(0, (from + to) / 2, -0.0025)), c: SLING },
  ];
  const make: Record<ModelName, () => Built> = {
    nut: () => {
      const head = new CylinderGeometry(0.0115, 0.008, 0.02, 4).rotateY(Math.PI / 4).scale(1.1, 1, 0.8);
      return { object: part([{ g: head, c: "#C9A227" }, rod(V(0.0035, -0.01, 0), V(0.0025, -0.12, 0), 0.0011, ALLOY), rod(V(-0.0035, -0.01, 0), V(-0.0025, -0.12, 0), 0.0011, ALLOY), rod(V(0, -0.04, 0), V(0, -0.055, 0), 0.0034, DARK), tube([V(0.0025, -0.118, 0), V(0.008, -0.135, 0), V(0, -0.15, 0), V(-0.008, -0.135, 0), V(-0.0025, -0.118, 0)], 0.0011, ALLOY)]) };
    },
    cam: () => {
      const object = new Group();
      const lobes = [-0.018, -0.007, 0.007, 0.018].map((x, i): Bit => ({ g: put(new CylinderGeometry(0.019, 0.019, 0.006, 20).scale(1, 1, 0.8).rotateZ(Math.PI / 2), V(x, 0, i % 2 ? 0.004 : -0.004)), c: "#C9362E" }));
      object.add(part([...lobes, rod(V(-0.026, 0, 0), V(0.026, 0, 0), 0.003, ALLOY), rod(V(0, 0, 0), V(0, -0.108, 0), 0.0042, DARK), tube([V(0, -0.106, 0), V(0.012, -0.114, 0), V(0.012, -0.126, 0), V(0, -0.133, 0), V(-0.012, -0.126, 0), V(-0.012, -0.114, 0)], 0.0032, DARK, true)]));
      const trigger = part([rod(V(-0.027, 0, 0), V(0.027, 0, 0), 0.0045, DARK), rod(V(-0.02, 0, 0), V(-0.016, 0.045, 0), 0.0008, ALLOY), rod(V(0.02, 0, 0), V(0.016, 0.045, 0), 0.0008, ALLOY)]);
      object.add(trigger);
      return { object, update: (t) => trigger.position.set(0, -0.058 - 0.011 * (t.open ?? 0), 0) };
    },
    tricam: () => ({ object: part([{ g: put(new CylinderGeometry(0.018, 0.018, 0.018, 20, 1, false, 0, Math.PI).rotateZ(Math.PI / 2), V(0, -0.004, 0)), c: "#D9598B" }, rod(V(0, 0.004, -0.004), V(0, 0.02, -0.026), 0.007, "#D9598B", 0.003), rod(V(-0.012, -0.006, 0.006), V(0.012, -0.006, 0.006), 0.004, ALLOY), ...sling(-0.006, -0.19, 0.013)]) }),
    hex: () => ({ object: part([{ g: new CylinderGeometry(0.02, 0.02, 0.028, 6).scale(1, 1, 0.8).rotateZ(Math.PI / 2), c: "#3F9A4B" }, ...sling(-0.016, -0.19, 0.012)]) }),
    screw: () => {
      const object = new Group();
      const threads: Vector3[] = Array.from({ length: 90 }, (_, i) => V(Math.cos(i * 0.55) * 0.0086, Math.sin(i * 0.55) * 0.0086, -0.125 + i * 0.00095));
      object.add(part([rod(V(0, 0, 0.004), V(0, 0, -0.128), 0.0085, "#A3B2B9"), tube(threads, 0.0011, "#A3B2B9"), rod(V(0, 0, -0.002), V(0, 0, 0.009), 0.0135, ALLOY), box(0.026, 0.05, 0.003, V(0, -0.022, 0.001), "#C4C7CB")]));
      const crank = new Group();
      crank.add(part([tube([V(0.006, 0.005, 0.012), V(0.022, 0.0042, 0.016), V(0.036, 0.0025, 0.022)], 0.0013, ALLOY), tube([V(0.006, -0.005, 0.012), V(0.022, -0.0042, 0.016), V(0.036, -0.0025, 0.022)], 0.0013, ALLOY), rod(V(0.036, 0, 0.02), V(0.036, 0, 0.042), 0.0058, "#D9642F")]));
      object.add(crank);
      // Folded, the wire lies back across the head.
      return { object, update: (t) => crank.scale.setScalar(0.45 + 0.55 * (t.open ?? 1)) };
    },
    carabiner: () => {
      const object = new Group();
      object.add(part([tube(outline(FRAME), 0.0043, ALLOY), box(0.013, 0.12, 0.003, V(-0.003, 0.108, 0), "#2F5E8C")]));
      const gate = new Group();
      gate.position.set(0.0168, 0.0225, 0);
      gate.add(part([rod(V(0, 0, 0), V(0.0032, -0.05, 0), 0.0034, "#D9A62E")]));
      object.add(gate);
      return { object, update: (t) => void (gate.rotation.z = -(t.open ?? 0) * 0.5) };
    },
    locker: () => {
      const object = new Group();
      object.add(part([tube(outline(PEAR), 0.0056, "#5A7FA0")]));
      // Hinged at the narrow end; the sleeve rides on the gate.
      const gate = new Group();
      gate.position.set(0.0187, -0.026, 0);
      gate.add(part([rod(V(0, 0, 0), V(0.0013, 0.05, 0), 0.0044, ALLOY)]));
      const sleeve = part([rod(V(0, -0.011, 0), V(0, 0.011, 0), 0.0068, "#D9A62E")]);
      gate.add(sleeve);
      object.add(gate);
      return {
        object,
        update: (t) => {
          sleeve.position.set(0.0009, 0.022 + 0.012 * (t.open ?? 0), 0);
          gate.rotation.z = (t.gate ?? 0) * 0.5;
        },
      };
    },
    pulley: () => {
      const object = new Group();
      const plate = (z: number): Bit[] => [{ g: put(new CylinderGeometry(0.0165, 0.0165, 0.0026, 24).rotateX(Math.PI / 2), V(0, 0, z)), c: "#6E9FC4" }, box(0.02, 0.034, 0.0026, V(0, -0.02, z), "#6E9FC4"), { g: put(new TorusGeometry(0.0085, 0.003, 8, 18), V(0, -0.037, z)), c: "#6E9FC4" }];
      object.add(part([...plate(-0.012), { g: put(new CylinderGeometry(0.0105, 0.0105, 0.012, 22).rotateX(Math.PI / 2), V(0, 0, 0)), c: ALLOY }, rod(V(0, 0, -0.014), V(0, 0, 0.014), 0.0038, DARK), box(0.007, 0.011, 0.006, V(0.013, 0.013, 0), "#D9642F")]));
      const side = part(plate(0.012));
      object.add(side);
      return { object, update: (t) => void (side.rotation.z = (-95 * Math.PI * (t.open ?? 0)) / 180) };
    },
    block: () => {
      const g = new IcosahedronGeometry(0.075, 2).scale(1, 0.9, 0.72);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const k = 1 + 0.12 * Math.sin(p.getX(i) * 61 + 1) * Math.cos(p.getY(i) * 53) + 0.06 * Math.sin(p.getZ(i) * 90);
        p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
      }
      return { object: part([{ g, c: "#A9A294" }]) };
    },
    axe: () => ({ object: part([rod(V(0, -0.015, 0), V(0, -0.62, 0), 0.0115, "#7B858E", 0.0125), rod(V(0, -0.62, 0), V(0, -0.68, 0), 0.003, ALLOY, 0.009), box(0.012, 0.022, 0.2, V(0, 0, -0.06), TOOL_COLOURS.steel), box(0.05, 0.004, 0.05, V(0, 0.002, 0.07), TOOL_COLOURS.steel), box(0.02, 0.03, 0.05, V(0, -0.002, 0), TOOL_COLOURS.head)]) }),
    pole: () => ({ object: part([rod(V(0, -0.07, 0), V(0, 0.06, 0), 0.0145, DARK, 0.0165), ball(0.0195, V(0, 0.066, 0), DARK), rod(V(0, -0.07, 0), V(0, -1, 0), 0.0085, "#D9642F"), { g: put(new CylinderGeometry(0.045, 0.045, 0.004, 18), V(0, -0.96, 0)), c: DARK }]) }),
  };
  return make;
}

/** Draws a task's things; models are built once and reused. */
export function createProps(m: HandMaterials) {
  const make = builder(m);
  const object = new Group();
  const models = new Map<string, Built>();
  const ropes: { hull: Mesh; body: Mesh }[] = [];
  return {
    object,
    show(things: readonly Thing[]) {
      for (const b of models.values()) b.object.visible = false;
      let r = 0;
      for (const t of things) {
        if (t.kind === "model") {
          let b = models.get(t.model);
          if (!b) {
            b = make[t.model]();
            models.set(t.model, b);
            object.add(b.object);
          }
          b.object.visible = true;
          b.object.position.copy(t.position);
          b.object.quaternion.copy(t.quaternion);
          b.update?.(t);
          continue;
        }
        const g = merge([{ g: new TubeGeometry(new CatmullRomCurve3(t.points), t.points.length * 3, t.radius, 8), c: t.cord ? "#5D7F3B" : "#E4482A" }]);
        if (!ropes[r]) {
          ropes[r] = { body: new Mesh(g, m.prop), hull: new Mesh(g, m.propOutline) };
          object.add(ropes[r].body, ropes[r].hull);
        } else {
          ropes[r].body.geometry.dispose();
          ropes[r].body.geometry = ropes[r].hull.geometry = g;
        }
        ropes[r].body.visible = ropes[r].hull.visible = true;
        r++;
      }
      for (; r < ropes.length; r++) ropes[r].body.visible = ropes[r].hull.visible = false;
    },
  };
}
export type Props = ReturnType<typeof createProps>;
