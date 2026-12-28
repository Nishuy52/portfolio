import { existsSync, writeFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { vDist } from "@/lib/gear/math";
import type { StopId } from "./contract";
import type { Stop } from "./model";
import { ACCURACY, FINEST, Player, bake, handPlayer, packHands, toBytes, toText } from "./pack";
import { BAKED, loadStop } from "./sample";
import { STOPS } from "./stops";

/**
 * Writes the baked stops: `BAKE_RIGS=1 npx vitest run src/lib/rigs/bake.test.ts`,
 * or `BAKE_RIGS=p2-belay,last-belay` for some of them. Without it, checks that
 * what is stored is what the generators and the site's rock give today.
 */
vi.setConfig({ testTimeout: 1_800_000 });

const wanted = process.env.BAKE_RIGS;
const ids = Object.keys(STOPS) as StopId[];
const rounded = (stop: Stop): Stop => ({ ...stop, origin: stop.origin.map((v) => +v.toFixed(3)) as unknown as Stop["origin"] });

it.runIf(!wanted)("every stop is baked", () => expect(Object.keys(BAKED).sort()).toEqual([...ids].sort()));

describe.each(ids)("baked %s", (id) => {
  it.runIf(wanted && (wanted === "1" || wanted.split(",").includes(id)))("is written", () => {
    const { baked, hands } = bake(rounded(STOPS[id]!()));
    const { rows, ...track } = packHands(baked.head.origin, hands);
    const packed = deflateRawSync(toBytes(baked, { ...track, rows }), { level: 9 });
    const file = `src/lib/rigs/baked/${id}.ts`;
    if (!existsSync("src/lib/rigs/baked")) throw new Error("Run from the project");
    writeFileSync(file, `/** Written by bake.test.ts from stops/: do not edit. */\nimport type { StopFile } from "../pack";\nexport const HEAD: StopFile = ${JSON.stringify({ head: baked.head, hands: track })};\nexport const DATA =\n  "${toText(packed)}";\n`);
    console.log(`${id}: ${baked.head.times.length} frames x ${baked.head.width}, ${(packed.length / 1024).toFixed(1)} kB`);
  });

  it.runIf(!wanted)("is as its generator and the rock have it", async () => {
    const stop = STOPS[id]!();
    const { baked, hands } = await loadStop(id);
    const { head } = baked;
    expect(head.items.map((i) => [i.name, i.spec]), "run the bake again").toEqual(Object.entries(stop.items));
    expect(head.strands.map((i) => [i.name, i.spec]), "run the bake again").toEqual(Object.entries(stop.strands));
    const player = new Player(baked), hand = handPlayer(hands);
    let worst = 0;
    const off = (d: number) => (worst = Math.max(worst, d));
    // Between its frames, and on the nearest one where they are as close as they get: a loose end can flick faster than that.
    const near = (p: number) => {
      const i = head.times.findIndex((t) => t >= p), [a, b] = [head.times[Math.max(0, i - 1)], head.times[i]];
      return b - a > FINEST ? p : p - a < b - p ? a : b;
    };
    for (let i = 0; i <= 40; i++) {
      const p = near(i / 40), m = stop.at(p), f = hand(p);
      player.seek(p);
      head.items.forEach((h, k) => {
        const [is, was] = [m.items[h.name], player.items[k]];
        expect(was.shown, `${h.name} at ${p}`).toBe(!!is);
        if (is) off(vDist(is.pose.position, [was.position[0], was.position[1], was.position[2]]));
      });
      head.strands.forEach((h, k) => {
        const [is, was] = [m.strands[h.name], player.strands[k]];
        expect(was.shown, `${h.name} at ${p}`).toBe(!!is);
        if (!is) return;
        for (const [q, j] of [[is.points[0], 0], [is.points[is.points.length - 1], h.points - 1]] as const) off(vDist(q, [was.points[j * 3], was.points[j * 3 + 1], was.points[j * 3 + 2]]));
        // What is stored lies on the line.
        for (let j = 0; j < h.points; j += 7) {
          const q = [was.points[j * 3], was.points[j * 3 + 1], was.points[j * 3 + 2]] as const;
          off(is.points.reduce((d, x, n) => Math.min(d, n ? toSegment(q, is.points[n - 1], x) : Infinity), Infinity));
        }
      });
      for (const h of ["left", "right"] as const) {
        // It lets go or takes hold just here: either will do.
        if (!!stop.at(p - FINEST).grips[h] !== !!stop.at(p + FINEST).grips[h]) continue;
        expect(!!f.grips[h], `${h} hand at ${p}`).toBe(!!m.grips[h]);
        if (m.grips[h]) off(vDist(m.grips[h].position, f.grips[h]!.position) / 5);
      }
      for (const e of ["ropeIn", "ropeOut"] as const) {
        expect(!!f[e], `${e} at ${p}`).toBe(!!m[e]);
        if (m[e]) off(vDist(m[e], f[e]!));
      }
    }
    expect(worst, "run the bake again").toBeLessThan(ACCURACY * 3);
  });
});

type P = readonly [number, number, number];
function toSegment(q: P, a: P, b: P): number {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e = [q[0] - a[0], q[1] - a[1], q[2] - a[2]];
  const l = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
  const t = l ? Math.max(0, Math.min(1, (d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) / l)) : 0;
  return Math.hypot(e[0] - t * d[0], e[1] - t * d[1], e[2] - t * d[2]);
}
