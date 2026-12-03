import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

vi.mock("@/lib/auth", async () => ({ auth: (await import("../helpers/database")).authMock }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const transport = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/lib/printing/network-transport", async (original) => ({
    ...await original<typeof import("@/lib/printing/network-transport")>(),
    sendEscPosOverTcp: transport.send,
}));

import prisma from "@/lib/prisma";
import { loginAs, resetDb, seedBase } from "../helpers/database";
import { printPosReceiptNetworkAction } from "@/lib/actions/printing";
import { saveSettings } from "@/lib/actions/settings";
import { createSale, closeAccountAction } from "@/lib/actions/sales";
import { payAccount } from "@/lib/actions/debts";
import { customerSource } from "@/lib/pos-source";

let adminId: number;
let jornadaId: number;
const kick = Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]);
const hasKick = (call: unknown[]) => Buffer.from((call[0] as { payload: Uint8Array }).payload).includes(kick);

async function paidSales(source = "MESA_1", ticketAccountId: string | null = null) {
    const paidAt = new Date();
    const receiptCollectionId = randomUUID();
    const ids: number[] = [];
    for (let i = 0; i < 2; i++) {
        const row = await prisma.sales.create({ data: {
            placedBy: adminId, source_type: source, ticketAccountId, jornadaId, receiptCollectionId,
            status: "PAID", payment_method: "CASH", paidAt,
            paidJornadaId: jornadaId, collectedBy: adminId, totalCents: 0,
        } });
        ids.push(row.id);
    }
    return ids;
}

describe("issue #45 printing against PostgreSQL", () => {
    beforeAll(async () => {
        await resetDb();
        const base = await seedBase();
        adminId = base.admin.id;
        jornadaId = base.jornada.id;
        loginAs("ADMIN", adminId);
        expect((await saveSettings({
            networkPrinterEnabled: true, networkPrinterHost: "192.168.1.50",
            networkPrinterOpenDrawerOnCash: true,
        })).success).toBe(true);
    });
    beforeEach(() => {
        transport.send.mockReset().mockImplementation(async ({ payload }: { payload: Uint8Array }) => ({ bytesSent: payload.byteLength }));
    });

    it("claims the drawer only once across concurrent printing requests", async () => {
        const saleIds = await paidSales();
        const input = { kind: "RECEIPT", saleIds, accountLabel: "Mesa 1", openCashDrawer: true };
        const results = await Promise.all(Array.from({ length: 8 }, () => printPosReceiptNetworkAction(input)));
        expect(results.every(r => r.success)).toBe(true);
        expect(transport.send).toHaveBeenCalledTimes(8);
        expect(transport.send.mock.calls.filter(hasKick)).toHaveLength(1);
        expect(await prisma.sales.count({ where: { id: { in: saleIds }, receiptDrawerClaimedAt: { not: null } } })).toBe(2);
        transport.send.mockClear();
        expect((await printPosReceiptNetworkAction({ ...input, saleIds: [saleIds[0]] })).success).toBe(true);
        expect(transport.send.mock.calls.some(hasKick)).toBe(false);
    });

    it("does not open the drawer for a first-time manual reprint", async () => {
        const saleIds = await paidSales();
        expect((await printPosReceiptNetworkAction({ kind: "RECEIPT", saleIds, accountLabel: "Mesa 1" })).success).toBe(true);
        expect(transport.send.mock.calls.some(hasKick)).toBe(false);
    });

    it("persists one shared collection UUID for a multi-sale account checkout", async () => {
        const product = await prisma.products.create({ data: { name: "Checkout Taco", priceCents: 2500 } });
        const saleIds: number[] = [];
        for (let i = 0; i < 2; i++) {
            const result = await createSale([{ productID: product.id, quantity: 1 }], "UNPAID", "MESA_78", -1);
            if (!result.success) throw new Error(result.error);
            saleIds.push(result.data.saleId);
        }
        const result = await closeAccountAction("MESA_78", "CASH", saleIds, 5000);
        expect(result.success).toBe(true);
        if (!result.success) throw new Error(result.error);
        const rows = await prisma.sales.findMany({ where: { id: { in: saleIds } } });
        expect(rows.every(row => row.receiptCollectionId !== null)).toBe(true);
        expect(new Set(rows.map(row => row.receiptCollectionId)).size).toBe(1);
        expect(result.data.receiptCollectionId).toBe(rows[0].receiptCollectionId);
        expect((await printPosReceiptNetworkAction({ kind: "RECEIPT", saleIds, accountLabel: "Mesa 78" })).success).toBe(true);
        expect(Buffer.from(transport.send.mock.calls[0][0].payload).toString("latin1"))
            .toContain(`Folio: R-${result.data.receiptCollectionId}`);
    });

    it("persists one shared collection UUID for a multi-sale debt collection", async () => {
        const product = await prisma.products.create({ data: { name: "Debt Taco", priceCents: 2500 } });
        const customer = await prisma.customer.create({ data: { customerName: "Debt receipt", currentBalanceCents: 0 } });
        const saleIds: number[] = [];
        for (let i = 0; i < 2; i++) {
            const result = await createSale([{ productID: product.id, quantity: 1 }], "DEBT", customerSource(customer.id), customer.id);
            if (!result.success) throw new Error(result.error);
            saleIds.push(result.data.saleId);
        }
        expect((await payAccount(customer.id, saleIds.map(id => ({ id })), "CASH")).success).toBe(true);
        const rows = await prisma.sales.findMany({ where: { id: { in: saleIds } } });
        expect(rows.every(row => row.receiptCollectionId !== null)).toBe(true);
        expect(new Set(rows.map(row => row.receiptCollectionId)).size).toBe(1);
        expect((await printPosReceiptNetworkAction({ kind: "RECEIPT", saleIds, accountLabel: "Debt receipt" })).success).toBe(true);
    });

    it("keeps an uncertain TCP failure consumed so retry cannot kick again", async () => {
        const saleIds = await paidSales();
        const input = { kind: "RECEIPT", saleIds, accountLabel: "Mesa 1", openCashDrawer: true };
        const { NetworkPrintError } = await import("@/lib/printing/network-transport");
        transport.send.mockRejectedValueOnce(new NetworkPrintError("PRINTER_TIMEOUT", "test"));
        expect(await printPosReceiptNetworkAction(input)).toMatchObject({ success: false, error: "PRINTER_TIMEOUT" });
        expect((await printPosReceiptNetworkAction(input)).success).toBe(true);
        expect(hasKick(transport.send.mock.calls[0])).toBe(true);
        expect(hasKick(transport.send.mock.calls[1])).toBe(false);
    });

    it("rejects two guest tickets after their source has become VENTA_LIBRE", async () => {
        const a = await paidSales("VENTA_LIBRE", randomUUID());
        const b = await paidSales("VENTA_LIBRE", randomUUID());
        expect((await printPosReceiptNetworkAction({ kind: "RECEIPT", saleIds: [a[0], b[0]], accountLabel: "Venta libre" })).success).toBe(false);
        expect(transport.send).not.toHaveBeenCalled();
    });

    it("rejects separate collections at a reused table", async () => {
        const saleIds = await paidSales();
        await prisma.sales.update({ where: { id: saleIds[1] }, data: { paidAt: new Date("2026-01-01") } });
        expect((await printPosReceiptNetworkAction({ kind: "RECEIPT", saleIds, accountLabel: "Mesa 1" })).success).toBe(false);
        expect(transport.send).not.toHaveBeenCalled();
    });

    it("saves a decodable logo and rejects a truncated replacement without overwriting it", async () => {
        const png = await sharp({ create: { width: 8, height: 8, channels: 4, background: "white" } }).png().toBuffer();
        const dataUrl = `data:image/png;base64,${png.toString("base64")}`;
        expect((await saveSettings({ receiptLogoDataUrl: dataUrl })).success).toBe(true);
        const truncated = `data:image/png;base64,${png.subarray(0, 24).toString("base64")}`;
        expect((await saveSettings({ receiptLogoDataUrl: truncated })).success).toBe(false);
        expect((await prisma.setting.findUnique({ where: { key: "RECEIPT_LOGO_DATA_URL" } }))?.value).toBe(dataUrl);
    });

    it("round 2: splitting one collection into disjoint subsets must not kick twice", async () => {
        const saleIds = await paidSales();
        const collection = await prisma.sales.findUniqueOrThrow({ where: { id: saleIds[0] } });
        for (const id of saleIds) {
            expect((await printPosReceiptNetworkAction({
                kind: "RECEIPT", saleIds: [id], accountLabel: "Mesa 1", openCashDrawer: true,
            })).success).toBe(true);
        }
        expect(transport.send.mock.calls.filter(hasKick), "Only one drawer opening per collection").toHaveLength(1);
        for (const [request] of transport.send.mock.calls) {
            expect(Buffer.from(request.payload).toString("latin1")).toContain(`Folio: R-${collection.receiptCollectionId}`);
        }
    });

    it("round 3: replacing only the PNG must also replace the network raster", async () => {
        const { rgbaToMonochromeRaster, deserializeLogoRaster } = await import("@/lib/printing/logo");
        const white = await sharp({ create: { width: 8, height: 8, channels: 4, background: "white" } }).png().toBuffer();
        const black = await sharp({ create: { width: 8, height: 8, channels: 4, background: "black" } }).png().toBuffer();
        const whiteUrl = `data:image/png;base64,${white.toString("base64")}`;
        const blackUrl = `data:image/png;base64,${black.toString("base64")}`;
        const whiteRaster = rgbaToMonochromeRaster(new Uint8Array(8 * 8 * 4).fill(255), 8, 8);
        expect((await saveSettings({ receiptLogoDataUrl: whiteUrl, receiptLogoRaster: whiteRaster })).success).toBe(true);
        expect((await saveSettings({ receiptLogoDataUrl: blackUrl })).success).toBe(true);
        const stored = await prisma.setting.findUnique({ where: { key: "RECEIPT_LOGO_RASTER" } });
        const raster = deserializeLogoRaster(stored?.value);
        expect(raster).not.toBeNull();
        expect(Buffer.from(raster!.dataBase64, "base64").every(byte => byte === 255)).toBe(true);
    });

    it("round 5: rejects clearing only the raster while retaining the browser logo", async () => {
        const png = await sharp({ create: { width: 8, height: 8, channels: 4, background: "black" } }).png().toBuffer();
        expect((await saveSettings({ receiptLogoDataUrl: `data:image/png;base64,${png.toString("base64")}` })).success).toBe(true);
        const keys = ["RECEIPT_LOGO_DATA_URL", "RECEIPT_LOGO_RASTER"];
        const before = await prisma.setting.findMany({ where: { key: { in: keys } }, orderBy: { key: "asc" } });
        expect.soft((await saveSettings({ receiptLogoRaster: null })).success).toBe(false);
        expect(await prisma.setting.findMany({ where: { key: { in: keys } }, orderBy: { key: "asc" } })).toEqual(before);
        expect((await saveSettings({ receiptLogoDataUrl: "", receiptLogoRaster: null })).success).toBe(true);
        expect((await prisma.setting.findMany({ where: { key: { in: keys } } })).every(row => row.value === "")).toBe(true);
    });

    it("round 6: serializes enabling the printer against clearing its host", async () => {
        expect((await saveSettings({ networkPrinterEnabled: false, networkPrinterHost: "192.168.1.50" })).success).toBe(true);
        const config = await import("@/lib/printing/server-config");
        const readSettings = config.readBusinessReceiptAndPrinterSettings;
        let release!: () => void;
        let arrived!: () => void;
        const resumed = new Promise<void>(resolve => { release = resolve; });
        const readArrived = new Promise<void>(resolve => { arrived = resolve; });
        const spy = vi.spyOn(config, "readBusinessReceiptAndPrinterSettings").mockImplementationOnce(async (...args) => {
            const current = await readSettings(...args);
            arrived();
            await resumed;
            return current;
        });
        const enabling = saveSettings({ networkPrinterEnabled: true });
        await readArrived;
        let clearingFinished = false;
        const clearing = saveSettings({ networkPrinterEnabled: false, networkPrinterHost: "" }).then(result => {
            clearingFinished = true;
            return result;
        });
        try {
            // Old implementation commits B before A. With a transaction lock B
            // waits instead; release A as soon as either state is observable.
            await expect.poll(async () => {
                if (clearingFinished) return true;
                const rows = await prisma.$queryRaw<{ waiting: boolean }[]>`
                    SELECT EXISTS(SELECT 1 FROM pg_stat_activity
                    WHERE datname=current_database() AND wait_event='advisory') AS waiting`;
                return rows[0].waiting;
            }).toBe(true);
        } finally {
            release();
            const results = await Promise.all([enabling, clearing]);
            spy.mockRestore();
            expect(results.every(result => result.success)).toBe(true);
        }
        const saved = await readSettings();
        expect(saved.networkPrinter.enabled).toBe(false);
        expect(saved.networkPrinter.host).toBe("");
        // Restore the printer for subsequent receipt tests.
        expect((await saveSettings({ networkPrinterEnabled: true, networkPrinterHost: "192.168.1.50" })).success).toBe(true);
    });

    it("round 2: rejects independent direct walk-in sales paid in the same millisecond", async () => {
        const product = await prisma.products.create({ data: { name: "Taco", priceCents: 2500 } });
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-12-02T19:00:00Z"));
        let saleIds: number[];
        try {
            const a = await createSale([{ productID: product.id, quantity: 1 }], "PAID", "VENTA_LIBRE", -1, "CASH");
            const b = await createSale([{ productID: product.id, quantity: 1 }], "PAID", "VENTA_LIBRE", -1, "CASH");
            expect(a.success).toBe(true);
            expect(b.success).toBe(true);
            if (!a.success || !b.success) throw new Error("Fixture creation failed");
            saleIds = [a.data.saleId, b.data.saleId];
        } finally {
            vi.useRealTimers();
        }
        const rows = await prisma.sales.findMany({ where: { id: { in: saleIds } } });
        expect(rows.every(row => row.ticketAccountId === null)).toBe(true);
        expect(rows[0].paidAt?.getTime()).toBe(rows[1].paidAt?.getTime());
        const result = await printPosReceiptNetworkAction({ kind: "RECEIPT", saleIds, accountLabel: "Venta libre" });
        expect.soft(result.success, "Independent sales must not become one customer receipt").toBe(false);
        expect(transport.send.mock.calls.length).toBe(0);
    });
});
