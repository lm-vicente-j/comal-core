import { demoEnabled } from "@/lib/demo/config";
import { demoRevision } from "@/lib/demo/revision";
import { deploymentResponse } from "@/lib/deployment-response";
import { getCurrentAuthorization } from "@/lib/server-permissions";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store, private" };

export async function GET(request: NextRequest) {
  if (!demoEnabled()) return new Response(null, { status: 404, headers });
  const unavailable = await deploymentResponse(request);
  if (unavailable) return unavailable;
  if (!await getCurrentAuthorization()) return new Response(null, { status: 401, headers });
  try { return Response.json({ revision: await demoRevision() }, { headers }); }
  catch { return Response.json({ error: "SYNC_UNAVAILABLE" }, { status: 503, headers }); }
}
