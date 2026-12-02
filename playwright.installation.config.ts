import { defineConfig, devices } from "@playwright/test";
import { assertTestDatabase, testEnv } from "./tests/helpers/test-env";

const database = process.env.INSTALLATION_DATABASE_URL;
assertTestDatabase(database);
const executablePath = testEnv("CHROMIUM_EXECUTABLE_PATH");
const shared = {
  DATABASE_URL: database, VERCEL_ENV: "", AUTH_TRUST_HOST: "true",
  AUTH_SECRET: "installation-e2e-auth-secret-0123456789",
  PIN_LOOKUP_SECRET: "installation-e2e-pin-secret-0123456789",
  INSTALLATION_SECRET: "installation-e2e-setup-secret-0123456789",
};
const server = (port: number, AUTH_URL: string, overrides = {}) => ({
  command: `node scripts/server.mjs -p ${port}`,
  url: `http://localhost:${port}/login`,
  timeout: 60_000, reuseExistingServer: false,
  env: { ...shared, AUTH_URL, ...overrides },
});

export default defineConfig({
  testDir: "tests/installation", workers: 1, retries: 0, fullyParallel: false,
  timeout: 60_000, expect: { timeout: 10_000 },
  globalSetup: "./tests/helpers/installation-global-setup.ts",
  outputDir: "ci_results/installation", reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:3210", ignoreHTTPSErrors: true,
    launchOptions: executablePath ? { executablePath } : {}, trace: "retain-on-failure" },
  webServer: [
    server(3210, "http://localhost:3210"),
    server(3211, "http://localhost:3211", { AUTH_SECRET: "" }),
    server(3212, "invalid-origin", { AUTH_SECRET: "" }),
    server(3216, "http://localhost:3216", { DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unreachable" }),
    server(3217, "http://localhost:3217", { VERCEL_ENV: "preview", PREVIEW_DATABASE_URL: "" }),
    // Health probe uses the configured host too; localhost intentionally fails 421.
    { ...server(3213, "http://127.0.0.1:3213"), url: "http://127.0.0.1:3213/login" },
    { ...server(3215, "https://localhost:3214"), url: undefined, port: 3215 },
    { command: "node tests/helpers/installation-tls-proxy.mjs", url: "https://localhost:3214/login", ignoreHTTPSErrors: true, reuseExistingServer: false },
  ],
});
