/**
 * Small deterministic 2D gradient noise for the generated peak. Pure and
 * seedable so the mountain is identical on every load, in tests and on the
 * server; no Math.random anywhere.
 */

export type Noise2D = (x: number, y: number) => number;

function hash(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return (h ^ (h >>> 16)) >>> 0;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Unit gradients for the 1024 hash values noise uses. */
const GRAD = Float64Array.from({ length: 2048 }, (_, i) => {
  const a = ((i >> 1) / 1024) * Math.PI * 2;
  return i & 1 ? Math.sin(a) : Math.cos(a);
});

/** Deterministic pseudo-random number in [0, 1) for an integer pair. */
export function hash01(ix: number, iy: number, seed: number): number {
  return hash(ix, iy, seed) / 4294967296;
}

/** Perlin-style gradient noise, roughly in [-1, 1]. */
export function makeNoise2D(seed: number): Noise2D {
  const grad = (ix: number, iy: number, dx: number, dy: number) => {
    const g = (hash(ix, iy, seed) & 1023) * 2;
    return GRAD[g] * dx + GRAD[g + 1] * dy;
  };
  return (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const u = fade(fx);
    const v = fade(fy);
    const n00 = grad(ix, iy, fx, fy);
    const n10 = grad(ix + 1, iy, fx - 1, fy);
    const n01 = grad(ix, iy + 1, fx, fy - 1);
    const n11 = grad(ix + 1, iy + 1, fx - 1, fy - 1);
    const nx0 = n00 + (n10 - n00) * u;
    const nx1 = n01 + (n11 - n01) * u;
    return (nx0 + (nx1 - nx0) * v) * 1.41;
  };
}

/** Fractal sum of `octaves` noise layers, roughly in [-1, 1]. */
export function fbm(noise: Noise2D, x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x * freq, y * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

/** Ridged multifractal: sharp crests, in [0, 1]. Reads as rock ribs and gullies. */
export function ridged(noise: Noise2D, x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const r = 1 - Math.abs(noise(x * freq, y * freq));
    sum += amp * r * r;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}
