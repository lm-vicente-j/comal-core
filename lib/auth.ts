import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import type { NextRequest } from "next/server";
import { authConfig } from "@/app/auth.config";
import { authorizeCredentials } from "./auth-credentials";
import { canonicalOrigin } from "./canonical-origin";
import { requestIsReady } from "./deployment-request";
import { deploymentResponse } from "./deployment-response";

export { authorizeCredentials };

// Construct Auth.js only after deployment validation. Explicit settings prevent
// its provider/environment heuristics from changing our canonical policy.
function authentication() {
  return NextAuth({
    ...authConfig,
    basePath: "/api/auth",
    secret: process.env.AUTH_SECRET!,
    trustHost: true, // original headers have already passed our strict validator
    useSecureCookies: canonicalOrigin().protocol === "https:",
    providers: [Credentials({ authorize: authorizeCredentials })],
  });
}

export async function auth() {
  if (!(await requestIsReady())) return null;
  return authentication().auth();
}

export async function signIn(...args: Parameters<ReturnType<typeof authentication>["signIn"]>) {
  if (!(await requestIsReady())) throw new Error("DEPLOYMENT_UNAVAILABLE");
  return authentication().signIn(...args);
}

export async function signOut(...args: Parameters<ReturnType<typeof authentication>["signOut"]>) {
  if (!(await requestIsReady())) throw new Error("DEPLOYMENT_UNAVAILABLE");
  return authentication().signOut(...args);
}

async function handle(request: NextRequest) {
  const unavailable = await deploymentResponse(request);
  if (unavailable) return unavailable;
  return authentication().handlers[request.method === "POST" ? "POST" : "GET"](request);
}
export const handlers = { GET: handle, POST: handle };
