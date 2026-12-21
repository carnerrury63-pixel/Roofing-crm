import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    globalSetup: ["./test-support/postgres.global.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    // Each test file gets its own database, so files can run in parallel.
    fileParallelism: true,
  },
});
