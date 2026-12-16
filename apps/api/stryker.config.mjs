/**
 * Stryker (mutation testing). Measured section by section with the koul-mutation-testing batch
 * scripts; tracking in docs/tests-mutation/.
 * @type {import('@stryker-mutator/api/core').PartialStrykerOptions}
 */
// @ts-nocheck

export default {
  // Explicit under pnpm: automatic plugin discovery does not find the runner
  plugins: ["@stryker-mutator/vitest-runner"],
  testRunner: "vitest",
  vitest: { configFile: "vitest.config.ts" },
  mutate: ["src/**/*.ts", "!src/**/*.test.ts", "!src/**/*.d.ts"],
  // In place, no sandbox: the sandbox breaks workspace-relative paths (tsconfig extends, globalSetup)
  // and needs the TypeScript JS API to rewrite tsconfig files, which TypeScript 7 no longer ships.
  // Consequence: one Stryker run at a time and no edits to src/ while it runs.
  inPlace: true,
  coverageAnalysis: "perTest",
  // The initial run executes every test under instrumentation
  dryRunTimeoutMinutes: 30,
  reporters: ["clear-text", "json", "progress"],
  jsonReporter: { fileName: "reports/mutation/mutation.json" },
  // Two workers: the machine stays usable
  concurrency: 2,
};
