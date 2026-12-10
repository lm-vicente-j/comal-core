import bcrypt from "bcryptjs";
import type { PrismaClient } from "@/app/generated/prisma/client";
import { createPinLookupHash } from "../auth-crypto";
import { hasBusinessData } from "../installation";
import { DEMO_ACCOUNTS, demoEnabled } from "./config";
import { customerSource } from "../pos-source";

/** Initialize once; never erase an installation or reset an active demonstration. */
export async function initializeDemo(db: PrismaClient) {
  if (!demoEnabled()) throw new Error("Demo initialization requires COMAL_DEMO=true");
  if (!process.env.PIN_LOOKUP_SECRET || process.env.PIN_LOOKUP_SECRET.length < 32) throw new Error("Configure PIN_LOOKUP_SECRET before initializing the demo");
  const [password, staffPin, supervisorPin] = await Promise.all([
    bcrypt.hash(DEMO_ACCOUNTS.owner.password, 10),
    bcrypt.hash(DEMO_ACCOUNTS.staff.pin, 10),
    bcrypt.hash(DEMO_ACCOUNTS.supervisor.pin, 10),
  ]);
  return db.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(782164903)`;
    if (await tx.setting.findUnique({ where: { key: "demo.installation" } })) return "existing";
    const marker = await tx.installationState.findUnique({ where: { id: 1 } });
    if (!marker || marker.initializedAt || await hasBusinessData(tx)) throw new Error("Demo initialization requires a fresh, empty installation; existing data was preserved");
    const owner = await tx.users.create({ data: { name: DEMO_ACCOUNTS.owner.name, email: DEMO_ACCOUNTS.owner.email, password, role: "ADMIN", active: true } });
    await tx.users.create({ data: { name: DEMO_ACCOUNTS.staff.name, username: DEMO_ACCOUNTS.staff.username, pin: staffPin, pinLookupHash: createPinLookupHash(DEMO_ACCOUNTS.staff.pin), role: "STAFF", active: true } });
    await tx.users.create({ data: { name: DEMO_ACCOUNTS.supervisor.name, username: DEMO_ACCOUNTS.supervisor.username, pin: supervisorPin, pinLookupHash: createPinLookupHash(DEMO_ACCOUNTS.supervisor.pin), role: "SUPERVISOR", active: true } });
    const tortilla = await tx.supplies.create({ data: { name: "Tortilla", measureUnit: "pieza", currentStockMilliunits: BigInt(298000), unitCostCents: BigInt(150) } });
    const meat = await tx.supplies.create({ data: { name: "Carne al pastor", measureUnit: "kg", currentStockMilliunits: BigInt(19900), unitCostCents: BigInt(12000) } });
    const taco = await tx.products.create({ data: { name: "Taco al pastor", priceCents: BigInt(2500), recipes: { create: [
      { supplyID: tortilla.id, quantityUsedMilliunits: BigInt(1000) },
      { supplyID: meat.id, quantityUsedMilliunits: BigInt(50) },
    ] } } });
    await tx.products.createMany({ data: [
      { name: "Quesadilla", priceCents: BigInt(3500) },
      { name: "Agua de jamaica", priceCents: BigInt(2000) },
      { name: "Café de olla", priceCents: BigInt(2500) },
    ] });
    const customer = await tx.customer.create({ data: { customerName: "Ana Demo", alias: "Vecina", currentBalanceCents: BigInt(5000) } });
    await tx.customer.createMany({ data: ["Luis Demo", "María Demo", "Pedro Demo"].map(customerName => ({ customerName, currentBalanceCents: BigInt(0) })) });
    const shift = await tx.jornada.create({ data: { openedBy: owner.id, openingAmountCents: BigInt(50000), status: "OPEN" } });
    await tx.sales.create({ data: {
      placedBy: owner.id, customerID: customer.id, source_type: customerSource(customer.id), jornadaId: shift.id,
      status: "DEBT", totalCents: BigInt(5000),
      sale_items: { create: [{ productID: taco.id, quantity: 2, unitPriceCents: BigInt(2500), subtotalCents: BigInt(5000), consumptionRecorded: true,
        consumptions: { create: [{ supplyID: tortilla.id, quantityUsedMilliunits: BigInt(1000) }, { supplyID: meat.id, quantityUsedMilliunits: BigInt(50) }] } }] },
      debtors: { create: { customerID: customer.id, amountCents: BigInt(5000), status: "DEBT", createdJornadaId: shift.id } },
    } });
    await tx.setting.create({ data: { key: "demo.installation", value: "1" } });
    await tx.installationState.update({ where: { id: 1 }, data: { initializedAt: new Date() } });
    return "created";
  }, { timeout: 30_000 });
}
