"use server";

import prisma from "../prisma"
import { revalidatePath } from "next/cache";
import { publishChange } from "@/lib/realtime/broker";
import { Customer, CustomerSchema } from "./schemas";
import { actionFail, actionOk, type ActionResult } from "../action-result";
import { auth } from "../auth";
import { canCurrentUser } from "../server-permissions";
import { toBusinessCalendarDate } from "../analytics";
import { createPaginationSchema, escapeListSearch, getPaginationMeta, getPaginationOffset } from "@/lib/pagination";
import { toSafeInteger } from "@/lib/scaled-values";
import { Prisma } from "@/app/generated/prisma/client";


export async function getAllCustomers() {

    const session = await auth();
    if (!session?.user) return [];

    try {
        const customers = await prisma.customer.findMany({
            ...(session.user.role !== "ADMIN" && { select: { id: true, customerName: true, alias: true, lastConsumption: true, registeredDate: true } }),
            orderBy: {
                customerName: 'desc'
            }
        });
        return customers.map((c) => {
            const { currentBalanceCents, ...rest } = c;
            return { ...rest, currentBalance: currentBalanceCents === undefined ? undefined : toSafeInteger(currentBalanceCents) };
        });
    } catch (e) {
        console.error(e);
        return [];
    }

}

// Debounced, server-side customer search for the POS picker. Mirrors
// searchUsers (Roster): filtering happens in the database so the picker
// scales past a client-side list, and only the fields the picker needs are
// returned.
export async function getCustomerPage(query: unknown = {}) {
    const session = await auth();
    if (!session?.user) return actionFail("UNAUTHENTICATED");
    if (!await canCurrentUser("customers.manage")) return actionFail("FORBIDDEN");
    const input = createPaginationSchema({ sortFields: ["customerName", "alias", "phone", "currentBalance", "registeredDate"], defaultSort: "registeredDate" }).safeParse(query);
    if (!input.success) return actionFail("INVALID_INPUT");
    const { search, sort: field = "registeredDate", order } = input.data;
    const direction = order ?? (field === "registeredDate" ? "desc" : "asc");
    const term = escapeListSearch(search);
    const where = term ? { OR: [
        { customerName: { contains: term, mode: "insensitive" as const } },
        { alias: { contains: term, mode: "insensitive" as const } },
    ] } : undefined;
    try {
        return await prisma.$transaction(async (tx) => {
            const total = await tx.customer.count({ where });
            const meta = getPaginationMeta(total, input.data);
            const offset = getPaginationOffset(meta);
            const nameDirection = direction === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
            const rows = field === "customerName"
                ? await tx.$queryRaw<Prisma.customerGetPayload<Record<string, never>>[]>(Prisma.sql`
                    SELECT c.* FROM "customer" c
                    ${term ? Prisma.sql`WHERE (c."customerName" ILIKE ${`%${term}%`} OR c."alias" ILIKE ${`%${term}%`})` : Prisma.empty}
                    ORDER BY coalesce(c."customerName", '') COLLATE "comal_customer_name_es" ${nameDirection}, c."id" ${nameDirection}
                    LIMIT ${meta.pageSize} OFFSET ${offset}
                `)
                : await tx.customer.findMany({ where, orderBy: [
                    field === "currentBalance" ? { currentBalanceCents: direction } : { [field]: { sort: direction, nulls: "last" } },
                    { id: direction },
                ], take: meta.pageSize, skip: offset });
            return actionOk({ ...meta, items: rows.map(({ currentBalanceCents, ...customer }) => ({ ...customer, currentBalance: toSafeInteger(currentBalanceCents) })) });
        }, { isolationLevel: "RepeatableRead" });
    } catch (error) { console.error(error); return actionFail("QUERY_FAILED"); }
}

export async function searchCustomers(query: string, limit = 20) {
    const session = await auth();
    if (!session?.user) return [];

    if (typeof query !== "string") return [];

    const safeLimit = Math.min(100, Math.max(1, Number.isInteger(limit) ? limit : 20));
    const trimmed = query.trim();

    try {
        return await prisma.customer.findMany({
            where: trimmed
                ? {
                      OR: [
                          { customerName: { contains: trimmed, mode: "insensitive" } },
                          { alias: { contains: trimmed, mode: "insensitive" } },
                      ],
                  }
                : undefined,
            select: { id: true, customerName: true, alias: true },
            orderBy: { customerName: "asc" },
            take: safeLimit,
        });
    } catch (e) {
        console.error(e);
        return [];
    }
}

export async function saveCustomer(data: Partial<Customer>): Promise<ActionResult> {

    const session = await auth();
    if (!session?.user) return actionFail("UNAUTHORIZED");
    if (!await canCurrentUser("customers.manage")) return actionFail("UNAUTHORIZED");

    const parsed = CustomerSchema.pick({ id: true, customerName: true, phone: true, alias: true }).partial({ id: true }).safeParse(data);

    if (!parsed.success) {
        return actionFail("Datos inválidos", {
            fieldErrors: parsed.error.flatten().fieldErrors,
        });
    }

    try{
        const { id, customerName, alias } = parsed.data;
        // Only update phone if explicitly provided in input; preserve existing phone if omitted
        const phone = parsed.data.phone !== undefined
            ? (parsed.data.phone?.trim() ? parsed.data.phone.trim() : null)
            : undefined;

        if (id !== undefined) {
            const existing = await prisma.customer.findUnique({
                where: { id },
                select: { id: true },
            });
            if (!existing) {
                return actionFail("Cliente no encontrado");
            }

            await prisma.customer.update({
                where: { id },
                data: {
                    customerName,
                    ...(alias !== undefined && { alias: alias || null }),
                    ...(phone !== undefined && { phone }),
                },
            });
        } else {
            await prisma.customer.create({
                data: {
                    customerName,
                    alias: alias || null,
                    phone: phone ?? null,
                    currentBalanceCents: BigInt(0),
                    registeredDate: toBusinessCalendarDate(),
                },
            });
        }

        revalidatePath("/admin/crm");
        revalidatePath("/pos");
        publishChange(["customers"]);
        return actionOk();

    } catch {
      return actionFail("Error on save client");
    }
}
