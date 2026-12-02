import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { blockCrossSiteDEV } from "next/dist/server/lib/router-utils/block-cross-site-dev";
import { requestOriginStatus } from "@/lib/canonical-origin";

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.resetModules(); });

it("permits HMR from the canonical IPv4 origin when development binds all interfaces", async () => {
  vi.stubEnv("AUTH_URL", "http://127.0.0.1:3100");
  vi.stubEnv("NODE_ENV", "development");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { default: config } = await import("../../next.config");
  const request = new IncomingMessage(new Socket());
  request.url = "/_next/hmr";
  request.headers = { host: "127.0.0.1:3100", origin: "http://localhost:3100" };
  const response = new ServerResponse(request);
  try {
    expect(blockCrossSiteDEV(request, response, config.allowedDevOrigins, "0.0.0.0")).toBe(false);
    request.headers.origin = process.env.AUTH_URL;
    expect(requestOriginStatus(new Headers({ host: "127.0.0.1:3100" }), "http:", {
      AUTH_URL: process.env.AUTH_URL, NODE_ENV: "development", AUTH_TRUST_HOST: "false",
    })).toBe(200);
    expect(blockCrossSiteDEV(request, response, config.allowedDevOrigins, "0.0.0.0")).toBe(false);
  } finally {
    response.destroy();
    request.socket.destroy();
  }
});
