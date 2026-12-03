import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { ReceiptPrintView } from "@/components/printing/ReceiptPrintView";
import { buildReceiptDocument } from "@/lib/printing/receipt-builder";
import { encodeReceiptEscPos } from "@/lib/printing/escpos";
import { DEFAULT_RECEIPT_BUSINESS_INFO, PRE_RECEIPT_HEADING } from "@/lib/printing/types";

const printOptions = { cutMode: "none", openDrawerOnCash: false, codepage: "cp850" } as const;
const receiptCollectionId = "550e8400-e29b-41d4-a716-446655440000";
const source = {
    saleIds: [12, 13], jornadaId: 7, accountLabel: "Mesa 1",
    issuedAt: "2026-12-02T18:00:00Z", operatorName: null, terminalName: null,
    sales: [], business: DEFAULT_RECEIPT_BUSINESS_INFO, receiptCollectionId,
};

describe("permanent receipt folios", () => {
    it("uses the complete collection UUID across reordered, partial and later reprints", () => {
        for (const saleIds of [[12, 13], [13, 12], [13]]) {
            const doc = buildReceiptDocument({ ...source, kind: "RECEIPT", saleIds });
            expect(doc.folio).toBe(`R-${receiptCollectionId}`);
            expect(renderToStaticMarkup(createElement(ReceiptPrintView, { document: doc, preview: true })))
                .toContain(`Folio: R-${receiptCollectionId}`);
            expect(Buffer.from(encodeReceiptEscPos(doc, printOptions)).toString("latin1"))
                .toContain(`Folio: R-${receiptCollectionId}`);
        }
    });

    it("shows the pending heading and account reference without a folio on pre-receipts", () => {
        const doc = buildReceiptDocument({ ...source, kind: "PRE_CHECK" });
        expect(doc.folio).toBeNull();
        const html = renderToStaticMarkup(createElement(ReceiptPrintView, { document: doc, preview: true }));
        expect(html).toContain(PRE_RECEIPT_HEADING);
        expect(html).toContain("Referencia de cuenta:");
        expect(html).not.toContain("Folio:");
        const thermal = Buffer.from(encodeReceiptEscPos(doc, printOptions)).toString("latin1");
        expect(thermal).toContain("PRE-RECIBO");
        expect(thermal).toContain("CUENTA PENDIENTE DE PAGO");
        expect(thermal).toContain(`Referencia de cuenta: ${doc.accountReference}`);
        expect(thermal).not.toContain("Folio:");
        expect(thermal).not.toContain(`R-${receiptCollectionId}`);
    });

    it("does not invent a permanent folio for legacy payments without a collection UUID", () => {
        const doc = buildReceiptDocument({ ...source, kind: "RECEIPT", receiptCollectionId: null });
        expect(doc.folio).toBeNull();
        expect(Buffer.from(encodeReceiptEscPos(doc, printOptions)).toString("latin1")).not.toContain("Folio:");
    });
});
