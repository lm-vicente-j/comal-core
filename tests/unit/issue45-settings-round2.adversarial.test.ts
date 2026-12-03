import { isValidElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { BusinessSettings } from "@/lib/actions/settings";

const harness = vi.hoisted(() => ({ cursor: 0, states: [] as unknown[], save: vi.fn() }));
vi.mock("react", async (original) => ({
    ...await original<typeof import("react")>(),
    // Execute the component's actual handlers with a small state harness; no DOM required.
    useState: (initial: unknown) => {
        const index = harness.cursor++;
        if (!(index in harness.states)) harness.states[index] = initial;
        return [harness.states[index], (next: unknown) => {
            harness.states[index] = typeof next === "function"
                ? (next as (previous: unknown) => unknown)(harness.states[index]) : next;
        }];
    },
    useRef: (current: unknown) => ({ current }),
}));
vi.mock("@/lib/actions/settings", () => ({ saveSettings: harness.save }));
vi.mock("@/lib/actions/printing", () => ({ testNetworkPrinterAction: vi.fn() }));

import { ReceiptSettingsSection } from "@/components/printing/ReceiptSettingsSection";

const settings: BusinessSettings = {
    clabe: "", cashCountToleranceCents: 0,
    businessName: "Comal", businessAddress: "", businessPhone: "", receiptFooter: "",
    receiptPaperWidth: "80mm", receiptLogoDataUrl: "", receiptShowLogo: true,
    networkPrinterEnabled: false, networkPrinterHost: "", networkPrinterPort: 9100,
    networkPrinterCutMode: "none", networkPrinterOpenDrawerOnCash: false,
    networkPrinterCodepage: "cp850",
};

type ButtonProps = { children?: ReactNode; disabled?: boolean; onClick?: () => Promise<void> };
function findSaveButton(node: ReactNode): ButtonProps | undefined {
    if (Array.isArray(node)) {
        for (const child of node) {
            const result = findSaveButton(child);
            if (result) return result;
        }
    }
    if (!isValidElement<ButtonProps>(node)) return;
    if (node.props.children === "Guardar recibos e impresora" || node.props.children === "Guardando...") return node.props;
    return findSaveButton(node.props.children);
}
function renderSaveButton() {
    harness.cursor = 0;
    const button = findSaveButton(ReceiptSettingsSection({ settings }));
    expect(button).toBeDefined();
    return button!;
}

beforeEach(() => {
    harness.cursor = 0;
    harness.states = [];
    harness.save.mockReset();
});

it("round 2: re-enables saving after the Server Action rejects on network failure", async () => {
    harness.save.mockRejectedValue(new Error("Network disconnected"));
    const initial = renderSaveButton();
    expect(initial.disabled).toBe(false);
    // Catch the rejection here so the assertion exposes the stuck UI state.
    await initial.onClick!().catch(() => {});
    expect(harness.save).toHaveBeenCalledOnce();
    expect(renderSaveButton().disabled, "A failed request must allow retrying without a reload").toBe(false);
});
