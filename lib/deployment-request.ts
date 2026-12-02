import { headers } from "next/headers";
import { getDeploymentStatus, type DeploymentState } from "./deployment";

export async function requestIsReady(state: DeploymentState = "READY_FOR_LOGIN"): Promise<boolean> {
  try { return (await getDeploymentStatus(new Headers(await headers()))).state === state; }
  catch { return false; }
}
