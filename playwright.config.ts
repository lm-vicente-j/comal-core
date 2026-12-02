import { defineConfig, devices } from "@playwright/test";
import { testEnv } from "./tests/helpers/test-env";

const PORT = 3100;
// From the environment or .env; global setup refuses it if empty or not a test database.
export const E2E_DATABASE_URL = testEnv("E2E_DATABASE_URL") ?? "";

// Use Edge on Windows, an explicit local override when supplied, or Playwright's
// version-matched Chromium installation (including on GitHub Actions).
const executablePath = testEnv("CHROMIUM_EXECUTABLE_PATH");
const chromium = process.platform === "win32"
    ? { channel: "msedge" as const }
    : executablePath ? { executablePath } : {};
const ADMIN_STATE = "tests/e2e/.auth/admin.json";

export default defineConfig({
    testDir: "tests/e2e",
    outputDir: "ci_results/browser",
    timeout: 60_000,
    expect: { timeout: 10_000 },
    // One worker, ordered files: the specs share the seeded database.
    fullyParallel: false,
    forbidOnly: !!process.env.CI,
    retries: 0,
    globalTimeout: process.env.CI ? 55 * 60_000 : undefined,
    workers: 1,
    reporter: process.env.CI
        ? [["list"], ["html", { open: "never", outputFolder: "ci_results/html" }], ["json", { outputFile: "ci_results/e2e-results.json" }]]
        : [["list"]],
    globalSetup: "./tests/helpers/e2e-global-setup.ts",
    use: {
        baseURL: `http://localhost:${PORT}`,
        launchOptions: chromium,
        trace: "retain-on-failure",
        screenshot: "only-on-failure",
    },
    projects: [
        { name: "setup", testMatch: /auth\.setup\.ts/ },
        {
            name: "desktop",
            grepInvert: /@mobile-only/,
            use: { ...devices["Desktop Chrome"], storageState: ADMIN_STATE, launchOptions: chromium },
            dependencies: ["setup"],
        },
        {
            // Mobile pass over the redesigned views (expenses) and the POS.
            name: "mobile",
            grepInvert: /@desktop-only/,
            use: { ...devices["Pixel 7"], storageState: ADMIN_STATE, launchOptions: chromium },
            dependencies: ["setup"],
            testMatch: /\d+-(expenses|pos|analytics|access)\.spec\.ts/,
        },
    ],
    webServer: {
        command: `node scripts/server.mjs --dev -p ${PORT}`,
        url: `http://localhost:${PORT}/login`,
        reuseExistingServer: false,
        timeout: 180_000,
        env: {
            DATABASE_URL: E2E_DATABASE_URL,
            VERCEL_ENV: "",
            AUTH_URL: `http://localhost:${PORT}`,
            AUTH_SECRET: "e2e-test-secret-key-01234567890123456789",
            AUTH_TRUST_HOST: "true",
            PIN_LOOKUP_SECRET: testEnv("PIN_LOOKUP_SECRET") ?? "e2e-only-pin-lookup-secret-0123456789",
            INSTALLATION_SECRET: "e2e-only-installation-secret-0123456789",
        },
    },
});
