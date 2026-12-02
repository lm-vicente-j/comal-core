import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { once } from "node:events";
import { request } from "node:http";
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import { createCanonicalServer } from "@/lib/http-server.mjs";

const env: Record<string, string | undefined> = {
  AUTH_URL: "http://localhost", AUTH_TRUST_HOST: "true", NODE_ENV: "production",
};
let handled = 0;
let upgrades = 0;
const server = createCanonicalServer((incoming, response) => {
  handled++;
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify({ host: incoming.headers.host, forwardedHost: incoming.headers["x-forwarded-host"] }));
}, env);
server.on("upgrade", (_request, socket) => {
  upgrades++;
  socket.end("HTTP/1.1 101 Switching Protocols\r\n\r\n");
});
let port: number;

beforeAll(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  port = (server.address() as AddressInfo).port;
});
beforeEach(() => {
  handled = upgrades = 0;
  env.AUTH_URL = "http://localhost";
  env.AUTH_TRUST_HOST = "true";
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

function get(pathname: string, host: string, extraHeaders: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port, path: pathname, headers: { host, "x-forwarded-host": host, "x-forwarded-proto": "http", ...extraHeaders } }, response => {
      const chunks: Buffer[] = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode!, body: Buffer.concat(chunks).toString() }));
    });
    req.on("error", reject);
    req.end();
  });
}

function raw(headers: string) {
  return new Promise<string>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(`GET /login HTTP/1.1\r\n${headers}\r\n\r\n`));
    let response = "";
    socket.on("data", chunk => { response += chunk.toString(); });
    socket.on("end", () => resolve(response));
    socket.on("error", reject);
  });
}

describe("HTTP ingress before framework routing", () => {
  it.each(["false", "invalid"])("rejects contradictory forwarded headers before diagnostics when HTTPS trust is %s", async trust => {
    env.AUTH_URL = "https://localhost";
    env.AUTH_TRUST_HOST = trust;
    expect((await get("/login", "localhost", { "x-forwarded-proto": "https" })).status).toBe(200);
    const contradictions: Record<string, string>[] = [
      { "x-forwarded-host": "foreign.invalid" },
      { "x-forwarded-proto": "http" },
      { "x-forwarded-host": "localhost,foreign.invalid" },
      { forwarded: "host=foreign.invalid;proto=http" },
    ];
    for (const values of contradictions) {
      expect.soft((await get("/login", "localhost", { "x-forwarded-proto": "https", ...values })).status).toBe(421);
    }
    expect(handled).toBe(1);
  });
  it("normalizes case and default ports before the application receives the request", async () => {
    const response = await get("/login", "LOCALHOST:80");
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ host: "localhost", forwardedHost: "localhost" });
  });

  it.each(["/login/", "/login//", "/api/auth/callback/credentials/"])("rejects a foreign host on %s before dispatch", async pathname => {
    expect((await get(pathname, "foreign.invalid")).status).toBe(421);
    expect(handled).toBe(0);
  });

  it("rejects original duplicate Host headers rather than trusting Node's first value", async () => {
    const response = await raw("Host: localhost\r\nHost: foreign.invalid\r\nConnection: close");
    expect(response).toMatch(/^HTTP\/1\.1 421 /);
    expect(handled).toBe(0);
  });

  it("runs the same guard before websocket upgrade listeners", async () => {
    const response = await raw("Host: foreign.invalid\r\nConnection: Upgrade\r\nUpgrade: websocket");
    expect(response).toMatch(/^HTTP\/1\.1 421 /);
    expect(upgrades).toBe(0);
  });

  it("closes a rejected upgrade even when the client keeps its sending half open", async () => {
    const connected = once(server, "connection");
    const client = connect({ port, host: "127.0.0.1", allowHalfOpen: true });
    const [incoming] = await connected;
    try {
      const ended = once(client, "end");
      client.resume();
      client.write("GET /_next/hmr HTTP/1.1\r\nHost: foreign.invalid\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
      await ended;
      await new Promise(resolve => setImmediate(resolve));
      expect(incoming.destroyed).toBe(true);
    } finally {
      client.destroy();
      incoming.destroy();
    }
  });

  it("keeps diagnostics and assets available with invalid configuration while blocking operations", async () => {
    env.AUTH_URL = "invalid";
    expect((await get("/login", "localhost")).status).toBe(200);
    expect((await get("/icon.svg", "localhost")).status).toBe(200);
    expect((await get("/pos", "localhost")).status).toBe(503);
    expect(handled).toBe(2);
  });
});
