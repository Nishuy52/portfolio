import type { NextConfig } from "next";
import { readManifest } from "./scripts/fingerprint.mjs";

// Cache Components (the create-next-app default) is deliberately left off.
// This site is fully static content; without it, `dynamicParams = false`
// lets unknown slugs return a real HTTP 404 instead of a streamed 200
// soft-404. Revisit if a future Next major makes it mandatory.
const nextConfig: NextConfig = {
  // The drawings made by scripts/bake.mjs, if there are any (lib/scene/jobs).
  env: { JOURNEY_DRAWINGS: process.env.NO_JOURNEY_DRAWINGS ? "" : (readManifest(process.cwd())?.version ?? "") },
  // Their address changes whenever they do.
  headers: async () => [{ source: "/journey/:version/:file", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }],
};

export default nextConfig;
