import path from "node:path";
import { defineConfig } from "vitest/config";

const pkg = (name: string) => path.resolve(import.meta.dirname, `packages/${name}/src/index.ts`);

export default defineConfig({
  resolve: {
    // Tests run against package sources, not built output.
    alias: {
      "@reroof/db": pkg("db"),
      "@reroof/i18n": pkg("i18n"),
      "@reroof/theme": pkg("theme"),
      "@reroof/pricing": pkg("pricing"),
      "@reroof/workflow": pkg("workflow"),
      "@reroof/interior": pkg("interior"),
      "@reroof/roof": pkg("roof"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    globalSetup: ["./test-support/postgres.global.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    // Each test file gets its own database, so files can run in parallel.
    fileParallelism: true,
  },
});
