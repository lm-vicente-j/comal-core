import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const request = vi.hoisted(() => ({ host: "localhost:3000" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: request.host, "x-forwarded-proto": "http" }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/auth", async () => ({ auth: (await import("../helpers/database")).authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import prisma from "@/lib/prisma";
import { getDeploymentStatus, migrationsComplete } from "@/lib/deployment";
import { deploymentResponse } from "@/lib/deployment-response";
import { createInitialOwner } from "@/lib/actions/setup";
import { authorizeCredentials } from "@/lib/auth-credentials";
import { requestTerminalLink, getBrowserTerminalAccess } from "@/lib/actions/terminal";
import { getCurrentAuthorization } from "@/lib/server-permissions";
import { authConfig } from "@/app/auth.config";
import { hasBusinessData } from "@/lib/installation";
import { loginAs, resetDb } from "../helpers/database";

const migration = "20261126120100_cash_handovers";
const ownerForm = () => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ name: "First Owner", email: "first@owner.test", password: "installation-password", confirmPassword: "installation-password", installSecret: process.env.INSTALLATION_SECRET! })) form.set(key, value);
  return form;
};

beforeEach(async () => { await resetDb(); request.host = "localhost:3000"; });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); request.host = "localhost:3000"; });

describe("deployment readiness", () => {
  it("keeps public business data blocking bootstrap when search_path contains an empty shadow table", async () => {
    const rollback = new Error("Roll back the shadow business-data fixture");
    try {
      await prisma.$transaction(async tx => {
        await tx.products.create({ data: { name: "Historic public product", priceCents: 100 } });
        await tx.$executeRawUnsafe('CREATE SCHEMA "issue64_shadow_business"');
        await tx.$executeRawUnsafe('CREATE TABLE "issue64_shadow_business"."products" AS TABLE public."products" WITH NO DATA');
        await tx.$executeRawUnsafe('SET LOCAL search_path TO "issue64_shadow_business", public');
        expect(await hasBusinessData(tx)).toBe(true);
        throw rollback;
      });
    } catch (error) {
      if (error !== rollback) throw error;
    }
  });
  it("does not let search_path hide an incomplete public migration behind another ledger", async () => {
    expect(await migrationsComplete()).toBe(true);
    const rollback = new Error("Roll back the adversarial fixture even after a successful assertion");
    try {
      await prisma.$transaction(async tx => {
        await tx.$executeRawUnsafe('CREATE SCHEMA "issue64_shadow_readiness"');
        await tx.$executeRawUnsafe('CREATE TABLE "issue64_shadow_readiness"."_prisma_migrations" AS TABLE public."_prisma_migrations"');
        await tx.$executeRaw`UPDATE public."_prisma_migrations" SET finished_at = NULL WHERE migration_name = ${migration}`;
        await tx.$executeRawUnsafe('SET LOCAL search_path TO "issue64_shadow_readiness", public');

        expect(await migrationsComplete(tx)).toBe(false);
        throw rollback;
      });
    } catch (error) {
      if (error !== rollback) throw error;
    }
  });
  it("distinguishes eligible bootstrap, missing installation secret, and initialized login", async () => {
    expect((await getDeploymentStatus()).state).toBe("READY_FOR_LOGIN");
    vi.stubEnv("INSTALLATION_SECRET", "");
    expect((await getDeploymentStatus()).state).toBe("READY_FOR_LOGIN");
    await prisma.installationState.update({ where: { id: 1 }, data: { initializedAt: null } });
    expect((await getDeploymentStatus()).state).toBe("NOT_CONFIGURED");
    vi.stubEnv("INSTALLATION_SECRET", "fixture-only-installation-secret-0123456789");
    expect((await getDeploymentStatus()).state).toBe("READY_FOR_ADMIN_SETUP");
    expect(await createInitialOwner(ownerForm())).toMatchObject({ success: true });
    expect((await getDeploymentStatus()).state).toBe("READY_FOR_LOGIN");
  });
  it("keeps populated historical installations ineligible without demanding an installation secret", async () => {
    await prisma.installationState.update({ where: { id: 1 }, data: { initializedAt: null } });
    await prisma.products.create({ data: { name: "Historic product", priceCents: 100 } });
    vi.stubEnv("INSTALLATION_SECRET", "");
    expect((await getDeploymentStatus()).state).toBe("READY_FOR_LOGIN");
    expect(await createInitialOwner(ownerForm())).toMatchObject({ success: false });
  });
  it("does not recreate a lost marker or reopen setup", async () => {
    await prisma.installationState.deleteMany();
    expect((await getDeploymentStatus()).state).toBe("NOT_CONFIGURED");
    expect(await createInitialOwner(ownerForm())).toMatchObject({ success: false });
    expect(await prisma.installationState.count()).toBe(0);
  });
  it("sanitizes runtime database errors and checks fresh on each call", async () => {
    const failing = vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(new Error("postgresql://secret@private-db:5432/production SQL details"));
    const status = await getDeploymentStatus();
    expect(status.state).toBe("NOT_CONFIGURED");
    expect(JSON.stringify(status)).not.toMatch(/private-db|SQL details|postgresql/);
    failing.mockRestore();
    expect((await getDeploymentStatus()).state).toBe("READY_FOR_LOGIN");
  });
  it("requires the runtime URL even when a Prisma connection already exists", async () => {
    vi.stubEnv("DATABASE_URL", "");
    expect((await getDeploymentStatus()).checks).toContainEqual(expect.objectContaining({ id: "database", ok: false }));
  });
  it("checks the latest migration as well as the auth foundation and detects altered checksums", async () => {
    const original = await prisma.$queryRaw<Array<{ checksum: string }>>`SELECT checksum FROM "_prisma_migrations" WHERE migration_name = ${migration}`;
    try {
      await prisma.$executeRaw`UPDATE "_prisma_migrations" SET checksum = ${"0".repeat(64)} WHERE migration_name = ${migration}`;
      expect((await getDeploymentStatus()).state).toBe("NOT_CONFIGURED");
      expect(await authorizeCredentials({ authMode: "OWNER_PASSWORD", email: "first@owner.test", password: "installation-password" })).toBeNull();
      await prisma.$executeRaw`UPDATE "_prisma_migrations" SET checksum = ${original[0].checksum}, finished_at = NULL WHERE migration_name = ${migration}`;
      expect((await getDeploymentStatus()).state).toBe("NOT_CONFIGURED");
    } finally {
      await prisma.$executeRaw`UPDATE "_prisma_migrations" SET checksum = ${original[0].checksum}, finished_at = NOW() WHERE migration_name = ${migration}`;
    }
    expect((await getDeploymentStatus()).state).toBe("READY_FOR_LOGIN");
  });
  it.each(["AUTH_URL", "AUTH_SECRET", "PIN_LOOKUP_SECRET"])("blocks direct calls and stale sessions with missing %s", async key => {
    loginAs("ADMIN");
    vi.stubEnv(key, "");
    expect((await getDeploymentStatus()).state).toBe("NOT_CONFIGURED");
    expect(await createInitialOwner(ownerForm())).toMatchObject({ success: false });
    expect(await authorizeCredentials({ authMode: "FIXED_PIN", pin: "123456" })).toBeNull();
    expect(await requestTerminalLink()).toMatchObject({ success: false, error: "DEPLOYMENT_UNAVAILABLE" });
    expect(await getBrowserTerminalAccess()).toMatchObject({ success: false });
    expect(await getCurrentAuthorization()).toBeNull();
    expect(await authConfig.callbacks.jwt({ token: {} } as Parameters<typeof authConfig.callbacks.jwt>[0])).toBeNull();
    const diagnostic = new NextRequest("http://localhost:3000/login", { headers: { host: "localhost:3000" } });
    expect(await deploymentResponse(diagnostic)).toBeNull();
    expect((await deploymentResponse(new NextRequest("http://localhost:3000/api/auth/session", { headers: { host: "localhost:3000" } })))?.status).toBe(503);
  });
  it("keeps trust configuration diagnostic without accepting a foreign Host", async () => {
    vi.stubEnv("AUTH_URL", "https://comal.example");
    vi.stubEnv("AUTH_TRUST_HOST", "false");
    expect((await deploymentResponse(new NextRequest("https://comal.example/login", { headers: { host: "comal.example" } })))).toBeNull();
    expect((await deploymentResponse(new NextRequest("https://foreign.example/login", { headers: { host: "foreign.example" } })))?.status).toBe(421);
  });
  it("rejects foreign hosts before Auth.js can replace the URL", async () => {
    request.host = "foreign.example";
    expect(await getCurrentAuthorization()).toBeNull();
    expect(await requestTerminalLink()).toMatchObject({ success: false });
    const response = await deploymentResponse(new NextRequest("http://foreign.example/login", { headers: { host: "foreign.example" } }));
    expect(response?.status).toBe(421);
    expect(response?.headers.get("location")).toBeNull();
  });
});
