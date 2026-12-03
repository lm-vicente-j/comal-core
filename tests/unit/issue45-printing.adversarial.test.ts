import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_NETWORK_PRINTER_SETTINGS, DEFAULT_RECEIPT_BUSINESS_INFO } from "@/lib/printing/types";

const mocks = vi.hoisted(() => ({
    auth: vi.fn(),
    canCurrentUser: vi.fn(),
    findSales: vi.fn(),
    findJornada: vi.fn(),
    claimDrawer: vi.fn(),
    readSettings: vi.fn(),
    readRaster: vi.fn(),
    send: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/server-permissions", () => ({ canCurrentUser: mocks.canCurrentUser }));
vi.mock("@/lib/prisma", () => ({ default: {
    sales: { findMany: mocks.findSales, updateMany: mocks.claimDrawer },
    jornada: { findFirst: mocks.findJornada },
} }));
vi.mock("@/lib/printing/server-config", () => ({
    readBusinessReceiptAndPrinterSettings: mocks.readSettings,
    readReceiptLogoRaster: mocks.readRaster,
}));
// Keep the real encoder/builder/validators; replace only the physical TCP write.
vi.mock("@/lib/printing/network-transport", async (importOriginal) => ({
    ...await importOriginal<typeof import("@/lib/printing/network-transport")>(),
    sendEscPosOverTcp: mocks.send,
}));

import { printPosReceiptNetworkAction } from "@/lib/actions/printing";
import { validatePngDataUrl } from "@/lib/printing/logo";
import { ReceiptSettingsPatchSchema } from "@/lib/printing/validation";

function sale(id: number, source: string, status: "PAID" | "UNPAID" = "PAID") {
    return {
        id, source_type: source, customerID: null, ticketAccountId: null, receiptCollectionId: "f880744f-93b7-44b0-84a1-8c493c9ed66a", collectedBy: 1, status, jornadaId: 7,
        paidJornadaId: status === "PAID" ? 7 : null,
        payment_method: status === "PAID" ? "CASH" : null,
        paidAt: status === "PAID" ? new Date("2026-12-02T18:00:00Z") : null,
        collectedByUser: status === "PAID" ? { name: "Cajero" } : null,
        sale_items: [{
            productID: id, quantity: 1, unitPriceCents: BigInt(2500),
            subtotalCents: BigInt(2500), products: { name: `Producto ${id}` },
        }],
    };
}

function payloadText(call = 0) {
    return Buffer.from(mocks.send.mock.calls[call][0].payload).toString("latin1");
}

beforeEach(() => {
    vi.resetAllMocks();
    mocks.auth.mockResolvedValue({ user: { id: "1", name: "Cajero", role: "STAFF" } });
    mocks.canCurrentUser.mockResolvedValue(true);
    mocks.findJornada.mockResolvedValue({ id: 7 });
    mocks.readSettings.mockResolvedValue({
        business: DEFAULT_RECEIPT_BUSINESS_INFO,
        networkPrinter: {
            ...DEFAULT_NETWORK_PRINTER_SETTINGS,
            enabled: true, host: "192.168.1.50", openDrawerOnCash: true,
        },
    });
    mocks.readRaster.mockResolvedValue(null);
    mocks.claimDrawer.mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 0 });
    mocks.send.mockImplementation(async ({ payload }: { payload: Uint8Array }) => ({ bytesSent: payload.byteLength }));
});

describe("issue #45 — adversarial printing regressions", () => {
    it.each([true, false])("honors logo visibility (%s) without hiding the business name", async (showLogo) => {
        mocks.findSales.mockResolvedValue([sale(101, "MESA_1")]);
        const settings = await mocks.readSettings();
        mocks.readSettings.mockResolvedValue({
            ...settings,
            business: { ...settings.business, businessName: "Mi negocio", showLogo },
        });
        mocks.readRaster.mockResolvedValue({ widthBytes: 1, height: 1, dataBase64: "/w==" });
        expect((await printPosReceiptNetworkAction({
            kind: "RECEIPT", saleIds: [101], accountLabel: "Mesa 1",
        })).success).toBe(true);
        expect(payloadText()).toContain("Mi negocio");
        expect(payloadText().includes("\x1d\x76\x30\x00")).toBe(showLogo);
    });

    it("control: prints two sales belonging to the same paid account", async () => {
        mocks.findSales.mockResolvedValue([sale(101, "MESA_1"), sale(102, "MESA_1")]);
        const result = await printPosReceiptNetworkAction({
            kind: "RECEIPT", saleIds: [101, 102], accountLabel: "Mesa 1",
        });
        expect(result.success).toBe(true);
        expect(mocks.send).toHaveBeenCalledOnce();
        expect(payloadText()).toContain("$50.00");
    });

    it.each(["PRE_CHECK", "RECEIPT"] as const)(
        "rejects %s that combines sales from different accounts before writing to TCP",
        async (kind) => {
            const status = kind === "PRE_CHECK" ? "UNPAID" : "PAID";
            mocks.findSales.mockResolvedValue([
                sale(101, "MESA_1", status), sale(102, "MESA_2", status),
            ]);
            const result = await printPosReceiptNetworkAction({
                kind, saleIds: [101, 102], accountLabel: "Mesa 1",
            });
            expect.soft(result.success, "Two distinct accounts must not become one receipt").toBe(false);
            expect(mocks.send.mock.calls.length, "No combined receipt should reach the printer").toBe(0);
        },
    );

    it("does not reopen the cash drawer when reprinting the same settled sale", async () => {
        mocks.findSales.mockResolvedValue([sale(101, "MESA_1")]);
        const input = { kind: "RECEIPT", saleIds: [101], accountLabel: "Mesa 1" } as const;
        // A successful first print and the LastReceiptBanner reprint take this same route.
        expect((await printPosReceiptNetworkAction({ ...input, openCashDrawer: true })).success).toBe(true);
        expect(payloadText()).toContain("\x1b\x70\x00\x19\xfa");
        expect((await printPosReceiptNetworkAction(input)).success).toBe(true);
        expect(mocks.send).toHaveBeenCalledTimes(2);
        expect(payloadText(1), "Reprinting is not a new cash collection").not.toContain("\x1b\x70\x00\x19\xfa");
    });

    it("rejects a truncated PNG containing only a signature and partial IHDR", () => {
        // 24 bytes: no complete IHDR, image data, CRC, or IEND; image decoders reject it.
        const bytes = Buffer.from("89504e470d0a1a0a0000000d494844520000000100000001", "hex");
        const dataUrl = `data:image/png;base64,${bytes.toString("base64")}`;
        expect.soft(validatePngDataUrl(dataUrl).valid).toBe(false);
        expect(ReceiptSettingsPatchSchema.safeParse({ receiptLogoDataUrl: dataUrl }).success).toBe(false);
    });

    it("round 4: rejects an oversized payload before consuming the drawer claim", async () => {
        const row = sale(101, "MESA_1");
        row.sale_items = Array.from({ length: 2000 }, (_, productID) => ({
            productID, quantity: 1, unitPriceCents: BigInt(2500), subtotalCents: BigInt(2500),
            products: { name: "Producto de nombre largo para ticket termico" },
        }));
        mocks.findSales.mockResolvedValue([row]);
        expect(await printPosReceiptNetworkAction({
            kind: "RECEIPT", saleIds: [101], accountLabel: "Mesa 1", openCashDrawer: true,
        })).toMatchObject({ success: false, error: "PAYLOAD_TOO_LARGE" });
        expect(mocks.claimDrawer).not.toHaveBeenCalled();
        expect(mocks.send).not.toHaveBeenCalled();
    });
});
