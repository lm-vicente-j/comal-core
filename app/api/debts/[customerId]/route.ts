import type { NextRequest } from "next/server";
import { getCustomerDebtAccounts } from "@/lib/actions/debts";
import { actionFail } from "@/lib/action-result";
import { deploymentResponse } from "@/lib/deployment-response";
import { getCurrentAuthorization } from "@/lib/server-permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A small authenticated read keeps open payments out of the RSC/action queue. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ customerId: string }> },
) {
  const unavailable = await deploymentResponse(request);
  if (unavailable) return unavailable;
  if (!await getCurrentAuthorization()) {
    return Response.json(actionFail("UNAUTHORIZED"), {
      status: 401, headers: { "Cache-Control": "private, no-store" },
    });
  }
  const { customerId } = await params;
  const result = /^[1-9]\d*$/.test(customerId)
    ? await getCustomerDebtAccounts(Number(customerId))
    : actionFail("INVALID_INPUT");
  const status = result.success ? 200
    : result.error === "UNAUTHORIZED" ? 401
      : result.error === "INVALID_INPUT" ? 400 : 503;
  return Response.json(result, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
