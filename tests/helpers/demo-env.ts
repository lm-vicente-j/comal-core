import { assertTestDatabase, testEnv } from "./test-env";

export const DEMO_DATABASE_URL = testEnv("E2E_DATABASE_URL") ?? "";
export const DEMO_TEST_ORIGIN = "http://localhost:3140";

export function demoTestEnv() {
  assertTestDatabase(DEMO_DATABASE_URL);
  return {
    COMAL_DEMO: "true",
    DATABASE_URL: DEMO_DATABASE_URL,
    DIRECT_URL: DEMO_DATABASE_URL,
    VERCEL_ENV: "",
    AMPLIFY_BACKEND_BRANCH_ARN: "",
    AMPLIFY_BACKEND_URL: "",
    AUTH_URL: DEMO_TEST_ORIGIN,
    AUTH_TRUST_HOST: "true",
    AUTH_SECRET: "demo-test-session-secret-01234567890123456789",
    PIN_LOOKUP_SECRET: "demo-test-pin-lookup-secret-01234567890123456789",
    INSTALLATION_SECRET: "demo-test-installation-secret-01234567890123456789",
  };
}
