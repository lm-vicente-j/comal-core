import { isIP } from "node:net";

/** @typedef {Readonly<Record<string, string | undefined>>} Environment */

/** @param {Environment} [env] */
export function trustHost(env = process.env) {
  if (env.AUTH_TRUST_HOST === undefined || env.AUTH_TRUST_HOST === "false") return false;
  if (env.AUTH_TRUST_HOST === "true") return true;
  throw new Error("INVALID_TRUST_HOST");
}

/** AUTH_URL is an origin, never a provider URL or an incoming header. */
/** @param {Environment} [env] */
export function canonicalOrigin(env = process.env) {
  const raw = env.AUTH_URL;
  if (!raw || /[\u0000-\u0020\u007f%]/.test(raw) || raw !== raw.trim() || !/^https?:\/\/[^/?#\\]+\/?$/.test(raw)) throw new Error("INVALID_AUTH_URL");
  const rawAuthority = raw.split("/")[2];
  if (!/^(?:\[[0-9a-f:.]+\]|[^:@]+)(?::[0-9]{1,5})?$/i.test(rawAuthority)) throw new Error("INVALID_AUTH_URL");
  const url = new URL(raw);
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("INVALID_AUTH_URL");
  if (url.port && Number(url.port) < 1) throw new Error("INVALID_AUTH_URL");
  const host = url.hostname;
  const ip = host.startsWith("[") ? host.slice(1, -1) : host;
  if (!isIP(ip) && (host.length > 253 || !host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))) throw new Error("INVALID_AUTH_URL");
  // Reject URL-parser conveniences such as hexadecimal or abbreviated IPv4.
  const authority = raw.split("/")[2].toLowerCase();
  const suppliedHost = authority.startsWith("[") ? authority.slice(0, authority.indexOf("]") + 1) : authority.split(":")[0];
  if (isIP(ip) === 4 && suppliedHost !== host) throw new Error("INVALID_AUTH_URL");
  const loopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  const octets = ip.split(".").map(Number);
  const privateLan = (isIP(ip) === 4 && (octets[0] === 10 || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) || (octets[0] === 192 && octets[1] === 168)))
    || (isIP(ip) === 6 && /^(?:f[cd]|fe[89ab])/i.test(ip));
  if (url.protocol === "http:" && !loopback && !(env.NODE_ENV !== "production" && privateLan)) throw new Error("HTTPS_REQUIRED");
  return url;
}

/** @param {string} destination @param {Environment} [env] */
export function absoluteUrl(destination, env = process.env) {
  const origin = canonicalOrigin(env);
  if (/[\\\u0000-\u0020\u007f]/.test(destination) || destination.startsWith("//")) throw new Error("INVALID_REDIRECT");
  const url = new URL(destination, origin);
  if (url.origin !== origin.origin || url.username || url.password) throw new Error("INVALID_REDIRECT");
  return url.href;
}

/** @param {Headers} headers @param {string} name */
function singleHeader(headers, name) {
  const value = headers.get(name);
  if (value === null) return null;
  if (!value || value !== value.trim() || /[,\s]/.test(value)) throw new Error("INVALID_REQUEST_ORIGIN");
  return value;
}

/** @param {string | null} host @param {URL} origin */
function hostMatches(host, origin) {
  if (!host || !/^(?:\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::[0-9]{1,5})?$/i.test(host)) return false;
  try {
    const candidate = new URL(`${origin.protocol}//${host}`);
    return candidate.host === origin.host && candidate.hostname === origin.hostname;
  } catch { return false; }
}

/** @param {Headers} headers @param {Environment} [env] */
export function validateRequestHost(headers, env = process.env) {
  if (!hostMatches(singleHeader(headers, "host"), canonicalOrigin(env))) throw new Error("INVALID_REQUEST_ORIGIN");
}

/** Check supplied forwarding values independently of deployment readiness.
 * @param {Headers} headers @param {string | undefined} protocol @param {URL} origin
 */
function validateForwardedHeaders(headers, protocol, origin) {
  const forwardedHost = singleHeader(headers, "x-forwarded-host");
  const forwardedProto = singleHeader(headers, "x-forwarded-proto");
  // RFC Forwarded is not used by this deployment contract: accepting a second
  // representation would make disagreement between proxy parsers ambiguous.
  if (headers.has("forwarded")) throw new Error("INVALID_REQUEST_ORIGIN");
  if (forwardedHost !== null && !hostMatches(forwardedHost, origin)) throw new Error("INVALID_REQUEST_ORIGIN");
  if (forwardedProto !== null && forwardedProto !== origin.protocol.slice(0, -1)) throw new Error("INVALID_REQUEST_ORIGIN");
  if (origin.protocol === "http:" && protocol && protocol !== "http:") {
    throw new Error("INVALID_REQUEST_ORIGIN");
  }
  return { forwardedHost, forwardedProto };
}

/** Run on original headers before Auth.js replaces request.nextUrl. */
/** @param {Headers} headers @param {string} [protocol] @param {Environment} [env] */
export function validateRequestOrigin(headers, protocol, env = process.env) {
  const origin = canonicalOrigin(env);
  validateRequestHost(headers, env);
  const { forwardedHost, forwardedProto } = validateForwardedHeaders(headers, protocol, origin);
  const trusted = trustHost(env);
  if (origin.protocol === "https:" && (!trusted || !forwardedHost || forwardedProto !== "https")) throw new Error("INVALID_REQUEST_ORIGIN");
}

/** Configuration failures preserve diagnostics; mismatched requests never redirect.
 * @param {Headers} headers @param {string} [protocol] @param {Environment} [env]
 * @returns {200 | 421 | 503}
 */
export function requestOriginStatus(headers, protocol, env = process.env) {
  let origin;
  try { origin = canonicalOrigin(env); } catch { return 503; }
  try {
    validateRequestHost(headers, env);
    validateForwardedHeaders(headers, protocol, origin);
  } catch { return 421; }
  try {
    if (origin.protocol === "https:" && !trustHost(env)) return 503;
    trustHost(env);
  } catch { return 503; }
  try { validateRequestOrigin(headers, protocol, env); } catch { return 421; }
  return 200;
}

/** Normalize only after checking every original host/protocol value. Next's
 * Server Action CSRF check compares these strings with the browser's Origin.
 * @param {Headers} headers @param {string} [protocol] @param {Environment} [env]
 */
export function canonicalRequestHeaders(headers, protocol, env = process.env) {
  validateRequestOrigin(headers, protocol, env);
  const canonical = canonicalOrigin(env);
  const normalized = new Headers(headers);
  normalized.set("host", canonical.host);
  if (headers.has("x-forwarded-host")) normalized.set("x-forwarded-host", canonical.host);
  return normalized;
}
