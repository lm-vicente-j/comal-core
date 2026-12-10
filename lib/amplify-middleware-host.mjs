import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { canonicalOrigin, validateRequestOrigin } from "./canonical-origin.mjs";

/**
 * Run only at Amplify's HTTP boundary, where the router owns forwarding headers.
 * The adapter's main server restores Host; its 1.1.0 middleware server does not.
 * @param {Pick<import('node:http').IncomingMessage, 'headers' | 'rawHeaders'>} request
 * @param {Readonly<Record<string, string | undefined>>} [env]
 */
export function restoreAmplifyMiddlewareHost(request, env = process.env) {
  if (env.COMAL_DEMO !== "true" || env.AUTH_TRUST_HOST !== "true") return false;
  try {
    const origin = canonicalOrigin(env);
    if (origin.protocol !== "https:") return false;
    const transportHost = request.headers.host;
    if (!transportHost || /[,\s]/.test(transportHost)) return false;
    const forwardedHost = request.headers["x-forwarded-host"];
    if (typeof forwardedHost !== "string") return false;
    const candidate = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (value !== undefined) candidate.set(name, Array.isArray(value) ? value.join(",") : value);
    }
    candidate.set("host", forwardedHost);
    // Check the configured hostname, ports, TLS, single values and Forwarded
    // policy before changing the transport host. No wildcard domain trust.
    validateRequestOrigin(candidate, "https:", env);
    request.headers.host = origin.host;
    for (let i = 0; i < request.rawHeaders.length; i += 2) {
      if (request.rawHeaders[i].toLowerCase() === "host") request.rawHeaders[i + 1] = origin.host;
    }
    return true;
  } catch { return false; }
}

/** Installed only by the generated Amplify middleware entrypoint. */
export function installAmplifyMiddlewareHost() {
  const listener = message => { restoreAmplifyMiddlewareHost(message.request); };
  subscribe("http.server.request.start", listener);
  return () => unsubscribe("http.server.request.start", listener);
}
