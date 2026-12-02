// Disposable TLS endpoint exercising the documented overwrite-only proxy contract.
import https from "node:https";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const directory = mkdtempSync(path.join(tmpdir(), "comal-installation-tls-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", path.join(directory, "key.pem"), "-out", path.join(directory, "cert.pem"), "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], { stdio: "ignore" });
const server = https.createServer({ key: readFileSync(path.join(directory, "key.pem")), cert: readFileSync(path.join(directory, "cert.pem")) }, (request, response) => {
  const headers = { ...request.headers, host: "localhost:3214", "x-forwarded-host": "localhost:3214", "x-forwarded-proto": "https" };
  delete headers.forwarded;
  const upstream = http.request({ hostname: "127.0.0.1", port: 3215, path: request.url, method: request.method, headers }, result => {
    response.writeHead(result.statusCode, result.headers);
    result.pipe(response);
  });
  upstream.on("error", () => { response.writeHead(502); response.end(); });
  request.pipe(upstream);
});
server.listen(3214);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => { rmSync(directory, { recursive: true }); process.exit(0); }));
