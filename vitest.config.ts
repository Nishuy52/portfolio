import { defineConfig } from "vitest/config";

// Resolve the "@/..." import alias from tsconfig.json, as Next does.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  // The tests that build the mountain take their time on a busy machine.
  test: { testTimeout: 60_000 },
});
