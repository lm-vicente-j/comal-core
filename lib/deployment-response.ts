import { NextResponse, type NextRequest } from "next/server";
import { absoluteUrl, requestOriginStatus } from "./canonical-origin";
import { getDeploymentStatus } from "./deployment";

export function unavailableResponse(status = 503) {
  return new NextResponse(status === 421 ? "Misdirected Request" : "Servicio no disponible. Consulta /login para verificar la instalación.", {
    status, headers: { "Cache-Control": "no-store", ...(status === 503 ? { "Retry-After": "30" } : {}) },
  });
}

/** Shared by the proxy and catch-all handler; validation precedes Auth.js. */
export async function deploymentResponse(request: NextRequest): Promise<NextResponse | null> {
  const diagnostic = request.nextUrl.pathname === "/login" && (request.method === "GET" || request.method === "HEAD");
  const originStatus = requestOriginStatus(request.headers, request.nextUrl.protocol);
  if (originStatus === 421) return unavailableResponse(421);
  if (originStatus === 503) return diagnostic ? null : unavailableResponse();
  if (diagnostic) return null;
  const status = await getDeploymentStatus(request.headers, request.nextUrl.protocol);
  if (status.state === "NOT_CONFIGURED") return unavailableResponse();
  if (status.state === "READY_FOR_ADMIN_SETUP" && request.nextUrl.pathname !== "/login") {
    if (request.method === "GET" && !request.nextUrl.pathname.startsWith("/api/")) return NextResponse.redirect(absoluteUrl("/login"));
    return unavailableResponse();
  }
  return null;
}
