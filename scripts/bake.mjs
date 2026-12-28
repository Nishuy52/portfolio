/**
 * Draws the journey once, when the site is built, so that readers download it
 * instead of computing it (SPEC §17). Every drawing the home page asks for
 * (src/lib/scene/jobs.ts) becomes one gzipped file in public/journey/<version>.
 * Does nothing if the sources have not changed. `--force` draws anyway.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { gzipSync } from "node:zlib";
import { MANIFEST, OUT, fingerprint, isFresh, readManifest } from "./fingerprint.mjs";
import { loaded, root } from "./typescript.mjs";

if (isMainThread) await main();
else await work();

async function jobs() {
  const { openingJobs, laterJobs, nameOf } = await import("../src/lib/scene/jobs.ts");
  const { DETAIL } = await import("../src/lib/scene/sceneMode.ts");
  const byName = new Map();
  for (const [quality, detail] of Object.entries(DETAIL)) {
    for (const [part, list] of [[quality, openingJobs(detail)], [`${quality} later`, laterJobs(detail)]])
      for (const job of list) {
        const name = nameOf(job);
        byName.set(name, { name, job, for: [...(byName.get(name)?.for ?? []), part] });
      }
  }
  return [...byName.values()];
}

async function main() {
  const before = readManifest(root);
  if (!process.argv.includes("--force") && isFresh(root, before)) {
    console.log(`Journey drawings are up to date (${before.version}).`);
    return;
  }
  const start = performance.now();
  const all = await jobs();
  // Whatever the drawings themselves import, and how they are written.
  await import("../src/lib/scene/drawing.ts");
  await import("../src/lib/scene/pack.ts");
  const sources = [...loaded, "scripts/bake.mjs"].sort();
  const version = fingerprint(root, sources);
  rmSync(join(root, OUT), { recursive: true, force: true });
  mkdirSync(join(root, OUT, version), { recursive: true });

  const files = {};
  const queue = [...all];
  await Promise.all(
    Array.from({ length: Math.min(8, availableParallelism()) }, () => new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url));
      const next = () => {
        const job = queue.shift();
        if (job) worker.postMessage(job);
        else void worker.terminate().then(resolve);
      };
      worker.on("message", ({ name, bytes }) => {
        writeFileSync(join(root, OUT, version, `${name}.bin`), bytes);
        files[name] = bytes.length;
        next();
      });
      worker.on("error", reject);
      next();
    })),
  );
  const total = (quality) => all.filter((j) => j.for.includes(quality)).reduce((n, j) => n + files[j.name], 0);
  const bytes = { full: total("full"), lite: total("lite"), later: { full: total("full later"), lite: total("lite later") } };
  // Last, so that a run that was cut short is not taken for a whole one.
  writeFileSync(join(root, MANIFEST), JSON.stringify({ version, bytes, sources, files }, null, 1));
  const mb = (n) => `${(n / 1e6).toFixed(2)} MB`;
  console.log(`Drew the climb (${all.length} files) in ${((performance.now() - start) / 1000).toFixed(1)} s: the opening ${mb(bytes.full)} full, ${mb(bytes.lite)} lite; later ${mb(bytes.later.full)} and ${mb(bytes.later.lite)}.`);
}

/** Positions are kept to this power of a half: metres for what is within
 *  reach; for what is far away, its own larger units. */
const finestOf = (kind) => (kind === "mountain" || kind === "scenery" ? 6 : 11);

async function work() {
  const { draw } = await import("../src/lib/scene/drawing.ts");
  const { pack } = await import("../src/lib/scene/pack.ts");
  parentPort.on("message", ({ name, job }) => {
    const { answer } = draw({ id: 0, ...job });
    parentPort.postMessage({ name, bytes: gzipSync(pack(answer, finestOf(job.kind), (b) => gzipSync(b, { level: 6 }).length), { level: 9 }) });
  });
}
