import { isValidElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { ReceiptPrintErrorDialog } from "@/components/printing/ReceiptDialog";
import { buildTestReceiptDocument } from "@/lib/printing/receipt-builder";
import { DEFAULT_RECEIPT_BUSINESS_INFO } from "@/lib/printing/types";

type Props = { children?: ReactNode; onClick?: () => void };
function retryButton(node: ReactNode): Props | undefined {
    if (Array.isArray(node)) {
        for (const child of node) {
            const button = retryButton(child);
            if (button) return button;
        }
    }
    if (!isValidElement<Props>(node)) return;
    if (node.props.children === "Reintentar" || (Array.isArray(node.props.children) && node.props.children.includes("Reintentar"))) return node.props;
    return retryButton(node.props.children);
}

it("round 4: retry carries the original cash-drawer intent", () => {
    const document = buildTestReceiptDocument(DEFAULT_RECEIPT_BUSINESS_INFO, "Caja", null);
    const error = { message: "Request failed before reaching the server", document, openCashDrawer: true };
    const print = vi.fn();
    const button = retryButton(ReceiptPrintErrorDialog({
        error, printing: false,
        onPrint: print, onBrowserPrint: vi.fn(), onClose: vi.fn(),
    }));
    expect(button).toBeDefined();
    button!.onClick!();
    expect(print).toHaveBeenCalledWith(document, true);
});
