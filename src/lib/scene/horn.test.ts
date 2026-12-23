import { describe, expect, it } from "vitest";
import { CRACK_COUNT, createFace } from "./face";
import { CHUNK_HEIGHT, buildFaceChunk } from "./faceMesh";
import type { Vec3 } from "./math";

const face = createFace();
const { horns } = face;

/** Distance from (u, w) to the closed outline, seen from above. */
function toOutline(outline: readonly Vec3[], u: number, w: number): number {
  return Math.min(
    ...outline.map((p, i) => {
      const q = outline[(i + 1) % outline.length];
      const [dx, dz] = [q[0] - p[0], q[2] - p[2]];
      const t = Math.min(1, Math.max(0, ((u - p[0]) * dx + (w - p[2]) * dz) / (dx * dx + dz * dz)));
      return Math.hypot(u - p[0] - dx * t, w - p[2] - dz * t);
    }),
  );
}

describe("horns", () => {
  it("range from fist-sized spikes to blocks about a metre across, mostly small to medium", () => {
    const widths = horns.map((h) => h.width);
    expect(Math.min(...widths)).toBeLessThan(0.1);
    expect(Math.max(...widths)).toBeGreaterThan(0.85);
    expect(Math.max(...widths)).toBeLessThan(1.1);
    expect(widths.filter((w) => w < 0.45).length / widths.length).toBeGreaterThan(0.7);
    for (const shape of ["spike", "flake", "block"] as const) expect(horns.filter((h) => h.shape === shape).length).toBeGreaterThan(1);
    // Different sections, not one shape scaled.
    const ratios = horns.map((h) => h.depth / h.width);
    expect(Math.max(...ratios) - Math.min(...ratios)).toBeGreaterThan(0.4);
  });

  it("give a closed convex outline, level, anticlockwise from above, matching the stated size", () => {
    for (const h of horns) {
      const o = h.sling.outline;
      expect(o.length).toBeGreaterThanOrEqual(6);
      for (let i = 0; i < o.length; i++) {
        const [a, b, c] = [o[i], o[(i + 1) % o.length], o[(i + 2) % o.length]];
        expect(a[1]).toBeCloseTo(h.sling.v, 9);
        // From above, u points right and w towards the viewer (down).
        expect((b[0] - a[0]) * -(c[2] - b[2]) + (b[2] - a[2]) * (c[0] - b[0]), `${h.id} corner ${i}`).toBeGreaterThan(0);
      }
      const size = (k: 0 | 2) => Math.max(...o.map((p) => p[k])) - Math.min(...o.map((p) => p[k]));
      expect(size(0)).toBeCloseTo(h.width, 9);
      expect(size(2)).toBeCloseTo(h.depth, 9);
      expect(h.tip[1]).toBeGreaterThan(h.sling.v + 0.4 * h.height);
    }
  });

  it("stand clear of the wall from the sling line up, so a sling fits behind", () => {
    horns.forEach((h, i) => {
      expect(h.sling.gap).toBeGreaterThan(0.02);
      for (let t = face.hornForms[i].slingAt; t <= 1; t += 0.05) {
        for (const p of face.hornForms[i].ring(t)) {
          expect(p[2] - face.hullHeightAt(p[0], p[1]), `${h.id} at ${t}`).toBeGreaterThan(h.sling.gap * 0.7);
        }
      }
      // And grow out of it: the root is buried.
      for (const p of face.hornForms[i].ring(0)) expect(p[2]).toBeLessThan(face.hullHeightAt(p[0], p[1]) + 0.02);
    });
  });

  it("have the outline the drawn mesh really has when sliced at the sling line", () => {
    for (const h of horns) {
      const { position, index } = buildFaceChunk(face, Math.floor((h.sling.v + 2) / CHUNK_HEIGHT), { step: 0.12, hatch: 0.2, grain: 0 }).surface;
      const v = h.sling.v + 1e-4;
      const back = Math.min(...h.sling.outline.map((p) => p[2]));
      const cut: [number, number][] = [];
      for (let i = 0; i < index.length; i += 3) {
        const tri = [0, 1, 2].map((k) => [...position.slice(index[i + k] * 3, index[i + k] * 3 + 3)]);
        for (let k = 0; k < 3; k++) {
          const [a, b] = [tri[k], tri[(k + 1) % 3]];
          if (a[1] < v === b[1] < v) continue;
          const t = (v - a[1]) / (b[1] - a[1]);
          const [u, w] = [a[0] + (b[0] - a[0]) * t, a[2] + (b[2] - a[2]) * t];
          // Only this horn: in front of its own back, near its own width.
          if (w > back - 0.005 && Math.abs(u - h.sling.centre[0]) < h.width / 2 + 0.01) cut.push([u, w]);
        }
      }
      expect(cut.length, h.id).toBeGreaterThanOrEqual(h.sling.outline.length);
      for (const [u, w] of cut) expect(toOutline(h.sling.outline, u, w), `${h.id} (${u}, ${w})`).toBeLessThan(0.003);
      for (const p of h.sling.outline) expect(Math.min(...cut.map(([u, w]) => Math.hypot(u - p[0], w - p[2]))), h.id).toBeLessThan(0.003);
    }
  });

  it("do not cover open cracks at the sling line, or bolt sites", () => {
    for (const h of horns) {
      const [left, right] = [Math.min(...h.sling.outline.map((p) => p[0])), Math.max(...h.sling.outline.map((p) => p[0]))];
      for (let k = 0; k < CRACK_COUNT; k++) {
        const c = face.crackAt(k, h.sling.v);
        if (c.width > 0.01) expect(c.u + c.width / 2 < left || c.u - c.width / 2 > right, `${h.id} over crack ${k}`).toBe(true);
      }
      for (const b of face.bolts) {
        const over = b.position[0] > left && b.position[0] < right && Math.abs(b.position[1] - h.sling.v) < h.height / 2;
        expect(over, `${h.id} over ${b.id}`).toBe(false);
      }
    }
  });
});
