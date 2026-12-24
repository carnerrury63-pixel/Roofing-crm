import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "tools/pressure-test/**",
      "apps/web/public/map-worker.js",
      "**/dist/**",
      "**/node_modules/**",
      "**/*.tsbuildinfo",
      "**/.next/**",
      "**/next-env.d.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "no-console": "error",
    },
  },
  {
    // TypeScript checks names itself; this rule doesn't understand TS globals.
    files: ["**/*.ts", "**/*.tsx"],
    rules: { "no-undef": "off" },
  },
  {
    // Tests may assert that a row exists.
    files: ["**/test/**/*.ts", "test-support/**/*.ts"],
    rules: { "@typescript-eslint/no-non-null-assertion": "off" },
  },
  {
    // Grid and point math: every index is bounded by its own loop, and a check per lookup would slow it badly.
    files: ["packages/roof/**/*.ts"],
    rules: { "@typescript-eslint/no-non-null-assertion": "off" },
  },
);
