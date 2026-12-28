import { readFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { MANIFEST, OUT, fingerprint, readManifest } from "../../../scripts/fingerprint.mjs";
import { type DrawRequest, draw } from "./drawing";
import { groundInView, isCovered } from "./inView";
import { PARTS, jobOf, laterJobs, nameOf, openingJobs, partName } from "./jobs";
import { journeyAt } from "./journey";
import { pack, unpack } from "./pack";
import { DETAIL } from "./sceneMode";
import { walkPage } from "./testPage";

const drawn = (job: ReturnType<typeof jobOf>) => draw({ id: 0, ...job } as DrawRequest).answer;

/** The furthest any number of a drawing read back is from the original;
 *  directions of strokes by where they point. */
function worst(a: unknown, b: unknown, path = "", out: Record<string, number> = {}): Record<string, number> {
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    const [x, y] = [a as Float32Array, b as Float32Array];
    expect(y.length, path).toBe(x.length);
    const name = path.split(".").at(-1)!;
    if (name === "normal" || name === "direction") {
      for (let i = 0; i < x.length; i += 3) {
        const [p, q] = [x, y].map((v) => Math.hypot(v[i], v[i + 1], v[i + 2]));
        // Too short to have one.
        if (p < 0.004 || q < 0.004) continue;
        out[name] = Math.max(out[name] ?? 0, 1 - (x[i] * y[i] + x[i + 1] * y[i + 1] + x[i + 2] * y[i + 2]) / (p * q));
      }
    } else for (let i = 0; i < x.length; i++) out[name] = Math.max(out[name] ?? 0, Math.abs(x[i] - y[i]));
  } else if (a !== null && typeof a === "object" && !Array.isArray(a)) {
    for (const [k, v] of Object.entries(a)) worst(v, (b as Record<string, unknown>)[k], `${path}.${k}`, out);
  } else expect(b, path).toEqual(a);
  return out;
}

describe("packed drawings", () => {
  const same = (finest: number, job: ReturnType<typeof jobOf>) => {
    const answer = drawn(job);
    return worst(answer, unpack(pack(answer, finest, (b) => gzipSync(b).length)));
  };

  it("come back as they were, to within what can be seen", () => {
    for (const job of [jobOf({ chunk: 1, far: true }, DETAIL.lite), jobOf({ set: "aiguille" }, DETAIL.lite), { kind: "climber", ask: { pose: "reach" } } as const]) {
      const off = same(11, job);
      expect(off.position).toBeLessThan(0.0011);
      expect(off.normal).toBeLessThan(0.001);
      expect(off.index).toBe(0);
      expect(off.cover).toBeLessThan(0.02);
      expect(off.info).toBeLessThan(0.02);
    }
  });
});

// Made by `npm run bake`, before every dev server and build. A copy of the
// site that has none draws everything in the browser: nothing to compare.
const root = process.cwd();
const manifest = readManifest(root);
describe.skipIf(!manifest)(`the drawings in ${MANIFEST}`, () => {
  const read = (name: string) => unpack(new Uint8Array(gunzipSync(readFileSync(`${root}/${OUT}/${manifest!.version}/${name}.bin`))));

  it("were made from the sources as they are now (if not: npm run bake)", () => {
    expect(fingerprint(root, manifest!.sources)).toBe(manifest!.version);
  });

  it("are the opening of the climb and what is slow to draw, at both qualities", () => {
    const wanted = Object.values(DETAIL).flatMap((detail) => [...openingJobs(detail), ...laterJobs(detail)]).map(nameOf);
    expect(new Set(Object.keys(manifest!.files))).toEqual(new Set(wanted));
    expect(manifest!.bytes.full).toBeLessThan(2.1e6);
    expect(manifest!.bytes.lite).toBeLessThan(1.05e6);
    // Of these a reader has one quality, and only on the way there.
    const later = new Set(Object.values(DETAIL).flatMap(laterJobs).map(nameOf));
    expect([...later].reduce((sum, name) => sum + manifest!.files[name], 0)).toBeLessThan(3e6);
  });

  it("are what is drawn today", () => {
    for (const job of [...openingJobs(DETAIL.lite), ...laterJobs(DETAIL.lite)]) {
      const off = worst(drawn(job as ReturnType<typeof jobOf>), read(nameOf(job)));
      expect(off.position, nameOf(job)).toBeLessThan(job.kind === "mountain" || job.kind === "scenery" ? 0.02 : job.kind === "chunk" ? 0.0011 : 0.002);
      expect(off.normal, nameOf(job)).toBeLessThan(0.001);
    }
  });
});

describe("the parts of the ground", () => {
  const { layout } = walkPage(900);
  it("cover the whole journey, and a gap anywhere is noticed", () => {
    const all = new Set(PARTS.map(partName));
    expect(all.size).toBe(PARTS.length);
    for (let p = 0; p <= 1; p += 0.004) {
      const j = journeyAt(p, layout);
      expect(isCovered(j, PARTS, (name) => all.has(name)), `${p}`).toBe(true);
      expect(isCovered(j, PARTS, () => false), `${p}`).toBe(j.firstPerson <= 0);
      if (j.firstPerson >= 1 && groundInView(j).ridge) expect(isCovered(j, PARTS, (name) => name !== "ridge" && all.has(name)), `${p}`).toBe(false);
    }
  });
});
