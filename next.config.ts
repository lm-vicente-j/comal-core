import type { NextConfig } from "next";
import { canonicalOrigin } from "./lib/canonical-origin.mjs";
import { demoEnabled } from "./lib/demo/config";

function developmentOrigins(): string[] {
  if (process.env.NODE_ENV !== "development") return [];
  try { return [canonicalOrigin().hostname]; }
  catch { return []; }
}

const securityHeaders = [
  {
    key: "X-DNS-Prefetch-Control",
    value: "on",
  },
  {
    key: "X-Frame-Options",
    value: demoEnabled() ? "SAMEORIGIN" : "DENY",
  },
  {
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

const nextConfig: NextConfig = {
  agentRules: false,
  allowedDevOrigins: developmentOrigins(),
  outputFileTracingIncludes: { "/*": ["./prisma/migrations/**/*"] },
  // Credential actions must never be logged with their argument values.
  logging: { serverFunctions: false },
  experimental: {
    agentUpgrade: false,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
