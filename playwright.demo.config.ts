import { defineConfig } from "@playwright/test";
import { demoTestEnv, DEMO_TEST_ORIGIN } from "./tests/helpers/demo-env";
import { testEnv } from "./tests/helpers/test-env";

export default defineConfig({
  testDir: "tests/demo",
  outputDir: "ci_results/demo",
  globalSetup: "./tests/helpers/demo-global-setup.ts",
  workers: 1,
  retries: 0,
  timeout: 360_000,
  expect: { timeout: 60_000 },
  use: {
    actionTimeout: 30_000,
    navigationTimeout: 45_000,
    baseURL: DEMO_TEST_ORIGIN,
    viewport: { width: 1800, height: 1100 },
    launchOptions: { executablePath: testEnv("CHROMIUM_EXECUTABLE_PATH") },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    // Build with COMAL_DEMO=true before running: exercise production behavior.
    command: "node scripts/server.mjs -p 3140",
    // Static health check: schema and seed are installed by globalSetup next.
    url: `${DEMO_TEST_ORIGIN}/icon.svg`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: demoTestEnv(),
  },
});
