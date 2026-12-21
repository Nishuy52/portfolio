import type { NextConfig } from "next";

// Cache Components (the create-next-app default) is deliberately left off.
// This site is fully static content; without it, `dynamicParams = false`
// lets unknown slugs return a real HTTP 404 instead of a streamed 200
// soft-404. Revisit if a future Next major makes it mandatory.
const nextConfig: NextConfig = {};

export default nextConfig;
