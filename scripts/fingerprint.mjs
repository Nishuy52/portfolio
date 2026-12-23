/** What the drawings were made from: one hash over the text of the sources. */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** `files`, relative to `root`; null if one of them is gone. */
export function fingerprint(root, files) {
  const hash = createHash("sha256");
  for (const f of [...files].sort()) {
    const path = join(root, f);
    if (!existsSync(path)) return null;
    hash.update(f).update("\0").update(readFileSync(path, "utf8").replaceAll("\r\n", "\n")).update("\0");
  }
  return hash.digest("hex").slice(0, 12);
}

/** Where the drawings go, and what is known about them. */
export const OUT = "public/journey";
export const MANIFEST = `${OUT}/manifest.json`;

export function readManifest(root) {
  const path = join(root, MANIFEST);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
}

/** Whether the files on disk are still what the sources would draw. */
export const isFresh = (root, manifest) => !!manifest && fingerprint(root, manifest.sources) === manifest.version;
