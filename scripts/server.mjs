import next from "next";
import nextEnv from "@next/env";
import { fileURLToPath } from "node:url";
import { createCanonicalServer } from "../lib/http-server.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const { loadEnvConfig } = nextEnv;
const args = process.argv.slice(2);
const dev = args.includes("--dev");
process.env.NODE_ENV = dev ? "development" : "production";
if (dev) process.env.TURBOPACK ??= "1";
loadEnvConfig(root, dev);
process.chdir(root);

function option(short, long, fallback) {
  const index = args.findIndex(argument => argument === short || argument === long);
  if (index !== -1) {
    if (!args[index + 1] || args[index + 1].startsWith("-")) throw new Error(`Missing value for ${long}`);
    return args[index + 1];
  }
  return fallback;
}

const port = Number(option("-p", "--port", process.env.PORT ?? "3000"));
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid server port");
const hostname = option("-H", "--hostname", "0.0.0.0");
let handler;
const server = createCanonicalServer((request, response) => {
  Promise.resolve(handler(request, response)).catch(() => {
    if (!response.headersSent) response.writeHead(500, { "Cache-Control": "no-store" });
    response.end("Internal Server Error");
  });
});
const app = next({ dev, dir: root, hostname, port, httpServer: server });
await app.prepare();
handler = app.getRequestHandler();
server.listen(port, hostname, () => process.stdout.write(`Comal Core listening on port ${port}\n`));

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    globalThis.__comalCloseRealtimeStreams?.();
    const deadline = setTimeout(() => process.exit(0), 5000);
    deadline.unref();
    server.close(() => Promise.resolve(app.close()).finally(() => {
      clearTimeout(deadline);
      process.exit(0);
    }));
    server.closeIdleConnections();
  });
}
