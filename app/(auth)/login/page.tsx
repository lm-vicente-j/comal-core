import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDeploymentStatus } from "@/lib/deployment";
import { auth } from "@/lib/auth";
import LoginExperience from "./login-experience";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const status = await getDeploymentStatus(new Headers(await headers()));
  if (status.state === "NOT_CONFIGURED") {
    return <main className="mx-auto min-h-dvh max-w-xl px-6 py-12">
      <h1 className="text-2xl font-bold">Configuración pendiente</h1>
      <p className="mt-3">Completa estas comprobaciones y vuelve a cargar esta página.</p>
      <ul className="mt-6 list-disc space-y-3 pl-5">{status.checks.filter(check => !check.ok).map(check => <li key={check.id}>{check.message}</li>)}</ul>
    </main>;
  }
  if (status.state === "READY_FOR_LOGIN" && (await auth())?.user) redirect("/pos");
  return <LoginExperience setupAvailable={status.state === "READY_FOR_ADMIN_SETUP"} />;
}
