import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { deploymentResponse } from "@/lib/deployment-response";
import { absoluteUrl, canonicalOrigin, canonicalRequestHeaders, requestOriginStatus } from "@/lib/canonical-origin";
import { isUserRole } from "@/lib/auth-types";
import { canAccessRoute } from "@/lib/permissions";
import { demoEnabled } from "@/lib/demo/config";

function forward(request: NextRequest) {
  if (requestOriginStatus(request.headers, request.nextUrl.protocol) !== 200) return NextResponse.next();
  return NextResponse.next({ request: { headers: canonicalRequestHeaders(request.headers, request.nextUrl.protocol) } });
}

async function intercept(request: NextRequest) {
  if (request.nextUrl.pathname === "/demo" && !demoEnabled()) return new NextResponse(null, { status: 404 });
  const unavailable = await deploymentResponse(request);
  if (unavailable) return unavailable;
  if (demoEnabled() && request.nextUrl.pathname === "/demo") return forward(request);
  if (request.nextUrl.pathname === "/login" || request.nextUrl.pathname.startsWith("/api/")) return forward(request);
  const session = await auth();
  if (!session?.user || !isUserRole(session.user.role)) return NextResponse.redirect(absoluteUrl("/login"));
  if (!canAccessRoute(session.user.role, request.nextUrl.pathname)) return NextResponse.redirect(absoluteUrl("/pos"));
  return forward(request);
}

export default async function proxy(request: NextRequest) {
  const response = await intercept(request);
  response.headers.set("Cache-Control", "no-store");
  try {
    if (response.status !== 421 && canonicalOrigin().protocol === "https:") response.headers.set("Strict-Transport-Security", "max-age=63072000");
  } catch { /* /login remains available without a valid canonical origin */ }
  return response;
}

export const config = { matcher: "/((?!_next/static|_next/image|icon\\.svg$|favicon\\.ico$).*)" };
