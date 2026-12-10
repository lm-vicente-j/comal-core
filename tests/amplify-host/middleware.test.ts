import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { patchAmplifyMiddlewareHost } from "../../scripts/amplify-middleware-host.mjs";

const publicHost = "comal-core.amplify.app";
let directory: string;
let child: ChildProcess | undefined;
let port: number;
let errors = "";

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  await new Promise<void>(resolve => server.close(() => resolve()));
  return address.port;
}

function get(headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string; headers: import("node:http").IncomingHttpHeaders }>((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port, path: "/login", headers: {
      host: `127.0.0.1:${port}`, "x-forwarded-host": publicHost, "x-forwarded-proto": "https", ...headers,
    } }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", chunk => { body += chunk; });
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body, headers: response.headers }));
    });
    req.setTimeout(3000, () => req.destroy(new Error("Middleware response timed out")));
    req.on("error", reject);
    req.end();
  });
}

async function start() {
  port = await freePort();
  errors = "";
  child = spawn(process.execPath, ["index.js"], { cwd: directory, env: {
    ...process.env, NODE_ENV: "production", COMAL_DEMO: "true", AUTH_TRUST_HOST: "true",
    AUTH_URL: `https://${publicHost}`, AWS_LAMBDA_HTTP_ENDPOINT: `127.0.0.1:${port}`,
    AMPLIFY_BACKEND_BRANCH_ARN: "", AMPLIFY_BACKEND_URL: "",
    DATABASE_URL: "postgresql://unconfigured:unconfigured@127.0.0.1:1/unconfigured",
  }, stdio: ["ignore", "ignore", "pipe"] });
  child.stderr?.on("data", chunk => { errors += chunk; });
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`Middleware exited: ${errors}`);
    try {
      const response = await get();
      if (response.status !== 503 || response.body !== "middleware not ready") return;
    } catch { /* Early-bind listener is not ready yet. */ }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Middleware did not start: ${errors}`);
}

async function stop() {
  const current = child;
  child = undefined;
  if (!current || current.exitCode !== null) return;
  await new Promise<void>(resolve => {
    const timer = setTimeout(() => current.kill("SIGKILL"), 3000);
    current.once("exit", () => { clearTimeout(timer); resolve(); });
    current.kill("SIGTERM");
  });
}

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "comal-amplify-host-"));
  await cp(".amplify/compute/middleware", directory, { recursive: true });
  // Compare against the official entrypoint even when the source bundle is patched.
  const entry = await readFile(path.join(directory, "index.js"), "utf8");
  const prefix = '// Comal: restore the validated public host before Amplify middleware runs.\nimport { installAmplifyMiddlewareHost } from "./comal-host-restore.mjs";\ninstallAmplifyMiddlewareHost();\n';
  if (entry.startsWith(prefix)) await writeFile(path.join(directory, "index.js"), entry.slice(prefix.length));
});
afterAll(async () => { await stop(); if (directory) await rm(directory, { recursive: true, force: true }); });

describe("built Amplify middleware", () => {
  it("reproduces the unmodified adapter's 421 with a loopback transport host", async () => {
    await start();
    try {
      const response = await get();
      expect(response.status).toBe(421);
      expect(response.body).toBe("Misdirected Request");
    } finally { await stop(); }
  });

  it("accepts the canonical HTTPS request and still rejects foreign forwarding", async () => {
    await patchAmplifyMiddlewareHost(directory);
    const once = await readFile(path.join(directory, "index.js"), "utf8");
    await patchAmplifyMiddlewareHost(directory);
    expect(await readFile(path.join(directory, "index.js"), "utf8")).toBe(once);
    await start();
    try {
      const response = await get();
      expect(response.status, errors).toBe(200);
      expect(response.headers["x-amplify-middleware-result"]).toBe("modifiedRequest");
      const rejectedRequests: Array<Record<string, string>> = [
        { "x-forwarded-host": "foreign.example" },
        { "x-forwarded-host": `${publicHost}.foreign.example` },
        { "x-forwarded-host": `${publicHost},foreign.example` },
        { "x-forwarded-proto": "http" },
        { forwarded: `host=${publicHost};proto=https` },
      ];
      for (const headers of rejectedRequests) expect((await get(headers)).status).toBe(421);
    } finally { await stop(); }
  });
});
