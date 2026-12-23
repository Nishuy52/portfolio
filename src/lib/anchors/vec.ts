// Minimal plain-object vector maths for the anchor model. No three.js here:
// the scene converts {x,y,z} to its own types at the boundary.

export type Vec3 = { x: number; y: number; z: number };

export const vec = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
export const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const length = (a: Vec3): number => Math.sqrt(dot(a, a));
export const distance = (a: Vec3, b: Vec3): number => length(sub(a, b));

export function normalize(a: Vec3): Vec3 {
  const l = length(a);
  if (l < 1e-12) throw new Error("Cannot normalise a zero vector");
  return scale(a, 1 / l);
}

/** Angle between two non-zero vectors, in degrees (0 to 180). */
export function angleDeg(a: Vec3, b: Vec3): number {
  const c = dot(a, b) / (length(a) * length(b));
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
}

/** Any unit vector perpendicular to `n` (deterministic). */
export function perpendicular(n: Vec3): Vec3 {
  const ref = Math.abs(n.z) < 0.9 ? vec(0, 0, 1) : vec(1, 0, 0);
  return normalize(cross(n, ref));
}

export function centroid(points: Vec3[]): Vec3 {
  const s = points.reduce(add, vec(0, 0, 0));
  return scale(s, 1 / points.length);
}

/** Solve a 3x3 linear system m·x = b by Gaussian elimination; null if singular. */
export function solve3(m: number[][], b: number[]): number[] | null {
  const a = m.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-14) return null;
    [a[c], a[p]] = [a[p], a[c]];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = a[r][c] / a[c][c];
      for (let k = c; k < 4; k++) a[r][k] -= f * a[c][k];
    }
  }
  return [a[0][3] / a[0][0], a[1][3] / a[1][1], a[2][3] / a[2][2]];
}
