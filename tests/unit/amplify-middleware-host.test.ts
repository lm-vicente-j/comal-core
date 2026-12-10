import { describe, expect, it } from "vitest";
import { restoreAmplifyMiddlewareHost } from "../../lib/amplify-middleware-host.mjs";
import { requestOriginStatus } from "@/lib/canonical-origin";

const env = { COMAL_DEMO: "true", AUTH_TRUST_HOST: "true", AUTH_URL: "https://comal-core.amplify.app", NODE_ENV: "production" };
function incoming(values: Record<string, string | string[] | undefined> = {}) {
  const headers = { host: "127.0.0.1:3000", "x-forwarded-host": "comal-core.amplify.app", "x-forwarded-proto": "https", ...values };
  return { headers, rawHeaders: Object.entries(headers).flatMap(([name, value]) => value === undefined ? [] : [name, Array.isArray(value) ? value.join(",") : value]) };
}

describe("Amplify middleware HTTP boundary", () => {
  it("restores the public Host only after checking the router's forwarded origin", () => {
    const request = incoming();
    expect(requestOriginStatus(new Headers(request.headers), "https:", env)).toBe(421);
    expect(restoreAmplifyMiddlewareHost(request, env)).toBe(true);
    expect(request.headers.host).toBe("comal-core.amplify.app");
    expect(request.rawHeaders.slice(0, 2)).toEqual(["host", "comal-core.amplify.app"]);
    expect(requestOriginStatus(new Headers(request.headers), "https:", env)).toBe(200);
  });

  it.each([
    { "x-forwarded-host": "foreign.example" },
    { "x-forwarded-host": "comal-core.amplify.app.foreign.example" },
    { "x-forwarded-host": "comal-core.amplify.app:444" },
    { "x-forwarded-host": "comal-core.amplify.app,foreign.example" },
    { "x-forwarded-host": ["comal-core.amplify.app", "foreign.example"] },
    { "x-forwarded-host": undefined },
    { "x-forwarded-proto": "http" },
    { "x-forwarded-proto": "https,https" },
    { "x-forwarded-proto": undefined },
    { forwarded: "host=comal-core.amplify.app;proto=https" },
    { host: "localhost,foreign.example" },
    { host: undefined },
  ])("preserves the rejected request instead of repairing invalid headers %j", values => {
    const request = incoming(values);
    const original = structuredClone(request);
    expect(restoreAmplifyMiddlewareHost(request, env)).toBe(false);
    expect(request).toEqual(original);
  });

  it("does not alter ordinary mode, local HTTP or a deployment without host trust", () => {
    for (const config of [{ COMAL_DEMO: "false" }, { AUTH_TRUST_HOST: "false" }, { AUTH_URL: "http://localhost:3000" }, { AUTH_URL: "invalid" }]) {
      const request = incoming();
      expect(restoreAmplifyMiddlewareHost(request, { ...env, ...config })).toBe(false);
      expect(request.headers.host).toBe("127.0.0.1:3000");
    }
  });
});
