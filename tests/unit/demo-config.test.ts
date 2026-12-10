import { describe, expect, it } from "vitest";
import { amplifyDatabaseEnabled, demoEnabled } from "@/lib/demo/config";

describe("demo activation", () => {
  it("requires an explicit true flag, even when Amplify bindings exist", () => {
    for (const flag of [undefined, "", "false", "TRUE", "1"]) {
      const env = { COMAL_DEMO: flag, AMPLIFY_BACKEND_BRANCH_ARN: "branch" };
      expect(demoEnabled(env)).toBe(false);
      expect(amplifyDatabaseEnabled(env)).toBe(false);
    }
    expect(amplifyDatabaseEnabled({ COMAL_DEMO: "true" })).toBe(false);
    expect(amplifyDatabaseEnabled({ COMAL_DEMO: "true", AMPLIFY_BACKEND_BRANCH_ARN: "branch" })).toBe(true);
    expect(amplifyDatabaseEnabled({ COMAL_DEMO: "true", AMPLIFY_BACKEND_URL: "http://localhost:54321" })).toBe(true);
  });
});
