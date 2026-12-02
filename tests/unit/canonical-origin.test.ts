import { describe, expect, it } from "vitest";
import { absoluteUrl, canonicalOrigin, trustHost, validateRequestOrigin } from "@/lib/canonical-origin";

const env = { AUTH_URL: "https://comal.example:443/", NODE_ENV: "production", AUTH_TRUST_HOST: "true" };
const headers = (values: Record<string, string> = {}) => new Headers({ host: "comal.example", "x-forwarded-host": "comal.example:443", "x-forwarded-proto": "https", ...values });

describe("canonical origin policy", () => {
  it.each(["https://COMAL.example:443/", "https://comal.example", "https://comal.example:8443", "https://[2001:db8::1]:8443", "http://localhost:3000", "http://127.0.0.1", "http://[::1]:80"])("accepts explicit origins %s", AUTH_URL => {
    expect(canonicalOrigin({ ...env, AUTH_URL }).origin).toBe(new URL(AUTH_URL).origin);
  });
  it.each([undefined, "", "comal.example", "//comal.example", "ftp://comal.example", "https://user:pass@comal.example", "https://comal.example/login", "https://comal.example/?x=1", "https://comal.example/#", "https://comal.example:", "https://comal.example:0", "https://comal.example:65536", "https://comal.example:abc", "https://bad_host", "https://co\tmal.example", "https://%63omal.example", "https://.example", "https://comal.example\\evil", "https://comal.example ", "http://192.168.1.5", "http://[fd12::1]", "http://comal.example", "http://127.1", "http://0x7f000001"])("rejects invalid production origins %s", AUTH_URL => {
    expect(() => canonicalOrigin({ ...env, AUTH_URL })).toThrow();
  });
  it.each(["http://10.1.2.3:3000", "http://172.16.1.1", "http://192.168.0.2", "http://[fd12:3456::1]:3000", "http://[fe80::1]:3000"])("allows private LAN development %s", AUTH_URL => {
    expect(canonicalOrigin({ ...env, NODE_ENV: "development", AUTH_URL }).protocol).toBe("http:");
  });
  it.each(["http://172.32.0.1", "http://8.8.8.8", "http://my-lan.local"])("does not extend the LAN exception to %s", AUTH_URL => {
    expect(() => canonicalOrigin({ ...env, NODE_ENV: "development", AUTH_URL })).toThrow();
  });
  it("does not infer Preview origin from Vercel or legacy variables", () => {
    expect(() => canonicalOrigin({ VERCEL_ENV: "preview", VERCEL_URL: "preview.example", NEXTAUTH_URL: "https://old.example" })).toThrow();
  });
  it("parses trust strictly without JavaScript truthiness", () => {
    expect(trustHost({})).toBe(false);
    expect(trustHost({ AUTH_TRUST_HOST: "false" })).toBe(false);
    expect(trustHost({ AUTH_TRUST_HOST: "true" })).toBe(true);
    for (const AUTH_TRUST_HOST of ["1", "0", "TRUE", "False", "", " true", "yes"]) expect(() => trustHost({ AUTH_TRUST_HOST })).toThrow();
  });
  it("accepts only same-origin redirects", () => {
    expect(absoluteUrl("/pos?view=1#ticket", env)).toBe("https://comal.example/pos?view=1#ticket");
    expect(absoluteUrl("https://comal.example:443/pos", env)).toBe("https://comal.example/pos");
    for (const target of ["//evil.example", "https://evil.example", "http://comal.example/pos", "https://comal.example:444/pos", "javascript:alert(1)", "/\\evil.example", " https://evil.example", "https://user@comal.example"]) expect(() => absoluteUrl(target, env)).toThrow();
  });
});

describe("original request headers", () => {
  it("accepts coherent forwarded TLS with effective default ports", () => {
    expect(() => validateRequestOrigin(headers(), "http:", env)).not.toThrow();
  });
  it.each([
    { host: "evil.example" }, { host: "comal.example:444" }, { host: "comal.example:" },
    { host: "comal.example, evil.example" }, { "x-forwarded-host": "evil.example" },
    { "x-forwarded-host": "comal.example,comal.example" }, { "x-forwarded-host": "comal.example:444" },
    { "x-forwarded-proto": "http" }, { "x-forwarded-proto": "https,https" },
    { "x-forwarded-proto": "HTTPS" }, { forwarded: "host=comal.example;proto=https" },
  ])("rejects contradictory or multiple headers %j", values => {
    expect(() => validateRequestOrigin(headers(Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === "string"))), "http:", env)).toThrow();
  });
  it("requires both forwarding headers and explicit trust on HTTPS", () => {
    for (const name of ["host", "x-forwarded-host", "x-forwarded-proto"]) {
      const missing = headers(); missing.delete(name);
      expect(() => validateRequestOrigin(missing, "http:", env)).toThrow();
    }
    expect(() => validateRequestOrigin(headers(), "https:", { ...env, AUTH_TRUST_HOST: "false" })).toThrow();
  });
  it("checks HTTP protocol and IPv6 effective ports", () => {
    const local = { AUTH_URL: "http://[::1]:3000", AUTH_TRUST_HOST: "false", NODE_ENV: "production" };
    expect(() => validateRequestOrigin(new Headers({ host: "[::1]:3000" }), "http:", local)).not.toThrow();
    expect(() => validateRequestOrigin(new Headers({ host: "[::1]" }), "http:", local)).toThrow();
    expect(() => validateRequestOrigin(new Headers({ host: "[::1]:3000", "x-forwarded-proto": "https" }), "http:", local)).toThrow();
  });
});
