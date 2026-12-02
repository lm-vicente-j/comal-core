import { Server } from "node:http";
import { canonicalRequestHeaders, requestOriginStatus } from "./canonical-origin.mjs";

const uniqueHeaders = new Set(["host", "x-forwarded-host", "x-forwarded-proto", "forwarded", "origin"]);

/** @param {import('node:http').IncomingMessage} request */
function hasDuplicateHeaders(request) {
  const seen = new Set();
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    const name = request.rawHeaders[index].toLowerCase();
    if (!uniqueHeaders.has(name)) continue;
    if (seen.has(name)) return true;
    seen.add(name);
  }
  return false;
}

/** @param {import('node:http').IncomingMessage} request */
function incomingHeaders(request) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (Array.isArray(value)) value.forEach(item => headers.append(name, item));
    else if (value !== undefined) headers.set(name, value);
  }
  return headers;
}

/** A Node ingress guard also runs before Next's redirects and HMR handlers.
 * @param {import('node:http').RequestListener} listener
 * @param {Readonly<Record<string, string | undefined>>} [env]
 */
export function createCanonicalServer(listener, env = process.env) {
  return new class extends Server {
    emit(event, ...args) {
      if (event === "request" || event === "upgrade") {
        const [request, response] = args;
        const headers = incomingHeaders(request);
        const protocol = request.socket.encrypted ? "https:" : "http:";
        const pathname = (request.url ?? "").split("?")[0];
        const diagnostic = pathname === "/login" && ["GET", "HEAD"].includes(request.method);
        const asset = ["GET", "HEAD"].includes(request.method)
          && (pathname.startsWith("/_next/") || pathname === "/icon.svg" || pathname === "/favicon.ico");
        const status = hasDuplicateHeaders(request) ? 421 : requestOriginStatus(headers, protocol, env);

        if (status === 421 || (status === 503 && !diagnostic && !asset)) {
          if (event === "upgrade") {
            // Node detaches its HTTP error handler on upgrade. Rejected sockets
            // never reach Next, so this ingress owns both errors and teardown.
            response.on("error", () => response.destroy());
            response.end(`HTTP/1.1 ${status} ${status === 421 ? "Misdirected Request" : "Service Unavailable"}\r\nConnection: close\r\nCache-Control: no-store\r\nContent-Length: 0\r\n\r\n`, () => response.destroy());
          } else {
            response.writeHead(status, { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" });
            response.end(status === 421 ? "Misdirected Request" : "Servicio no disponible. Consulta /login.");
          }
          return true;
        }

        if (status === 200) {
          const normalized = canonicalRequestHeaders(headers, protocol, env);
          request.headers.host = normalized.get("host");
          if (headers.has("x-forwarded-host")) request.headers["x-forwarded-host"] = normalized.get("x-forwarded-host");
        }
      }
      return super.emit(event, ...args);
    }
  }(listener);
}
