"use server";

import { TextEncoder } from "node:util";
import bcrypt from "bcryptjs";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { actionFail, actionOk, type ActionResult } from "@/lib/action-result";
import { constantTimeEqual } from "@/lib/auth-crypto";
import { hasBusinessData, installationSecret } from "@/lib/installation";
import { migrationsComplete } from "@/lib/deployment";
import { requestIsReady } from "@/lib/deployment-request";

const ownerSchema = z.object({
  name: z.string().trim().min(2).max(50),
  email: z.string().trim().email().max(150),
  password: z.string().min(12),
  confirmPassword: z.string().min(12),
  installSecret: z.string().min(1),
});

export async function getSetupStatus(): Promise<{ available: boolean }> {
  return { available: await requestIsReady("READY_FOR_ADMIN_SETUP") };
}

export async function createInitialOwner(formData: FormData): Promise<ActionResult> {
  if (!(await requestIsReady("READY_FOR_ADMIN_SETUP"))) return actionFail("SETUP_UNAVAILABLE");
  if (!formData || typeof formData.get !== "function") return actionFail("INVALID_INPUT");
  const parsed = ownerSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
    installSecret: formData.get("installSecret"),
  });
  if (!parsed.success) return actionFail("INVALID_INPUT", { fieldErrors: z.flattenError(parsed.error).fieldErrors });
  const data = parsed.data;
  const expectedSecret = installationSecret();
  if (!expectedSecret || !constantTimeEqual(data.installSecret, expectedSecret)) return actionFail("INVALID_INSTALLATION_SECRET");
  if (data.password !== data.confirmPassword) return actionFail("PASSWORDS_DO_NOT_MATCH", { fieldErrors: { confirmPassword: ["Passwords do not match"] } });
  if (new TextEncoder().encode(data.password).byteLength > 72) return actionFail("PASSWORD_TOO_LONG", { fieldErrors: { password: ["Password must be at most 72 bytes"] } });

  const email = data.email.toLowerCase();
  const password = await bcrypt.hash(data.password, 12);
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(742910284611)`;
      const marker = await tx.installationState.findUnique({ where: { id: 1 } });
      if (!marker || marker.initializedAt) return false;
      if (!(await migrationsComplete(tx)) || await tx.users.count() !== 0 || await hasBusinessData(tx)) return false;
      await tx.users.create({
        data: { name: data.name, email, password, role: "ADMIN", active: true, credentialVersion: 1 },
      });
      await tx.installationState.update({ where: { id: 1 }, data: { initializedAt: new Date() } });
      await tx.securityAudit.create({ data: { action: "INITIAL_OWNER_CREATED", subjectId: email } });
      return true;
    }, { isolationLevel: "Serializable" });
    return result ? actionOk() : actionFail("SETUP_UNAVAILABLE");
  } catch {
    return actionFail("SETUP_UNAVAILABLE");
  }
}
