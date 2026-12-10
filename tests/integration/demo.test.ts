import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import prisma from "@/lib/prisma";
import { initializeDemo } from "@/lib/demo/seed";
import { demoRevision } from "@/lib/demo/revision";
import { migrationsComplete } from "@/lib/deployment";
import { resetDb, seedBase, authMock, loginAs, logout } from "../helpers/database";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth", () => ({ auth: authMock }));

beforeEach(async () => { vi.stubEnv("COMAL_DEMO", "true"); await resetDb(); });
afterAll(() => vi.unstubAllEnvs());

describe("demo initialization", () => {
  it("does not open printer TCP connections in the public demo", async () => {
    const { printPosReceiptNetworkAction, testNetworkPrinterAction } = await import("@/lib/actions/printing");
    expect(await printPosReceiptNetworkAction({})).toMatchObject({ success: false, error: "DEMO_BROWSER_PRINT_ONLY" });
    expect(await testNetworkPrinterAction()).toMatchObject({ success: false, error: "DEMO_BROWSER_PRINT_ONLY" });
  });
  it("initializes a migrated empty database once and preserves subsequent operations", async () => {
    await prisma.installationState.update({ where: { id: 1 }, data: { initializedAt: null } });
    expect(await migrationsComplete()).toBe(true);
    expect(await initializeDemo(prisma)).toBe("created");
    expect(await prisma.users.count()).toBe(3);
    expect(await prisma.products.count()).toBe(4);
    expect(await prisma.debtors.findFirst()).toMatchObject({ amountCents: BigInt(5000), status: "DEBT" });
    await prisma.customer.create({ data: { customerName: "Conservar", currentBalanceCents: BigInt(0) } });
    expect(await initializeDemo(prisma)).toBe("existing");
    expect(await prisma.customer.count()).toBe(5);
  });

  it("rejects existing non-demo data and a disabled demo", async () => {
    await seedBase();
    await expect(initializeDemo(prisma)).rejects.toThrow("fresh, empty installation");
    expect(await prisma.users.count()).toBe(1);
    vi.stubEnv("COMAL_DEMO", "false");
    await expect(initializeDemo(prisma)).rejects.toThrow("COMAL_DEMO=true");
  });
});

describe("cross-instance demo synchronization", () => {
  it("observes committed updates and deletes from an independent connection, and ignores rollbacks", async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    try {
      const original = await demoRevision();
      const result = await pool.query('INSERT INTO customer ("customerName", "currentBalanceCents") VALUES ($1, 0) RETURNING id', ["Otra instancia"]);
      const inserted = await demoRevision();
      expect(inserted).not.toBe(original);
      await pool.query('UPDATE customer SET "customerName" = $1 WHERE id = $2', ["Actualizado", result.rows[0].id]);
      const updated = await demoRevision();
      expect(updated).not.toBe(inserted);
      const connection = await pool.connect();
      try {
        await connection.query("BEGIN");
        await connection.query("DELETE FROM customer");
        expect(await demoRevision()).toBe(updated);
        await connection.query("ROLLBACK");
      } finally { connection.release(); }
      expect(await demoRevision()).toBe(updated);
      await pool.query("DELETE FROM customer");
      expect(await demoRevision()).toBe(original);
    } finally { await pool.end(); }
  });

  it("requires demo mode and a valid session, with no cached or sensitive response", async () => {
    const { GET } = await import("@/app/api/demo/sync/route");
    const request = () => new NextRequest("http://localhost:3000/api/demo/sync", { headers: { host: "localhost:3000", "x-forwarded-host": "localhost:3000", "x-forwarded-proto": "http" } });
    await seedBase();
    logout();
    expect((await GET(request())).status).toBe(401);
    loginAs("ADMIN");
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({ revision: expect.stringMatching(/^[a-f0-9]{64}$/) });
    vi.stubEnv("COMAL_DEMO", "false");
    expect((await GET(request())).status).toBe(404);
  });
});
