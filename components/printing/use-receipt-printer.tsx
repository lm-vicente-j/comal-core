"use client";

import { createElement, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { trackAction } from "@/lib/action-tracker";
import { printPosReceiptNetworkAction } from "@/lib/actions/printing";
import {
  useDeviceSettings,
  useDeviceSettingsHydration,
} from "@/lib/device-settings";
import type {
  PaperWidth,
  PosReceiptConfig,
  ReceiptDocument,
  ReceiptPrintMode,
} from "@/lib/printing/types";
import { ReceiptPrintView } from "./ReceiptPrintView";
import { ReceiptDialog, ReceiptPrintErrorDialog } from "./ReceiptDialog";

export interface ReceiptPrintErrorState {
  message: string;
  document: ReceiptDocument;
  openCashDrawer?: boolean;
}

function mapNetworkErrorMessage(code: string | undefined): string {
  switch (code) {
    case "DEMO_BROWSER_PRINT_ONLY":
      return "En la demo, imprime el recibo desde el navegador.";
    case "PRINTER_NOT_CONFIGURED":
      return "La impresora de red no está configurada o está deshabilitada.";
    case "PRINTER_UNREACHABLE":
      return "No se pudo conectar con la impresora de red. Verifica que esté encendida y en la misma red.";
    case "PRINTER_TIMEOUT":
      return "La impresora de red tardó demasiado en responder.";
    case "SALES_CHANGED":
    case "SALES_NOT_FOUND":
    case "NO_OPEN_JORNADA":
      return "No se pudo imprimir en red porque la cuenta cambió o ya no está disponible.";
    default:
      return "No se pudo imprimir en la impresora de red.";
  }
}

async function waitForReceiptLogoDecode(timeoutMs = 500): Promise<void> {
  const img = document.querySelector<HTMLImageElement>("#pos-print-receipt img");
  if (!img) return;
  if (img.complete && img.naturalWidth > 0) return;

  await Promise.race([
    typeof img.decode === "function"
      ? img.decode().catch(() => {})
      : new Promise<void>((resolve) => {
          img.addEventListener("load", () => resolve(), { once: true });
          img.addEventListener("error", () => resolve(), { once: true });
        }),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
}

export function useReceiptPrinter({ config }: { config: PosReceiptConfig }) {
  useDeviceSettingsHydration();
  const deviceName = useDeviceSettings((s) => s.deviceName);
  const receiptPrintMode = useDeviceSettings((s) => s.receiptPrintMode);
  const receiptPaperWidth = useDeviceSettings((s) => s.receiptPaperWidth);

  const effectivePaperWidth: PaperWidth =
    receiptPaperWidth === "inherit" ? config.paperWidth : receiptPaperWidth;
  const effectiveMode: ReceiptPrintMode =
    receiptPrintMode === "network" && config.networkPrinterConfigured
      ? "network"
      : "browser";

  const [printDoc, setPrintDoc] = useState<ReceiptDocument | null>(null);
  const [printing, setPrinting] = useState(false);
  const [printError, setPrintError] = useState<ReceiptPrintErrorState | null>(
    null,
  );
  const [settledReceipt, setSettledReceipt] =
    useState<ReceiptDocument | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!printDoc) return;
    let cancelled = false;
    let secondFrame = 0;

    const cleanPrint = () => {
      document.body.classList.remove("pos-receipt-printing");
      if (mountedRef.current) {
        setPrintDoc(null);
        setPrinting(false);
      }
    };

    document.body.classList.add("pos-receipt-printing");
    window.addEventListener("afterprint", cleanPrint);

    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => {
        void waitForReceiptLogoDecode().then(() => {
          if (cancelled) return;
          try {
            window.print();
          } catch {
            const failedDoc = printDoc;
            cleanPrint();
            if (mountedRef.current) {
              setPrintError({
                message: "No se pudo abrir la impresión del navegador.",
                document: failedDoc,
              });
            }
          }
        });
      });
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
      window.removeEventListener("afterprint", cleanPrint);
      document.body.classList.remove("pos-receipt-printing");
    };
  }, [printDoc]);

  const withEffectiveSettings = useCallback(
    (doc: ReceiptDocument): ReceiptDocument => ({
      ...doc,
      terminalName: doc.terminalName ?? (deviceName.trim() || null),
      business: {
        ...doc.business,
        paperWidth: effectivePaperWidth,
      },
    }),
    [deviceName, effectivePaperWidth],
  );

  const printViaBrowser = useCallback(
    (doc: ReceiptDocument, paperWidthOverride?: PaperWidth) => {
      setPrintError(null);
      setPrinting(true);
      const normalized = withEffectiveSettings(doc);
      setPrintDoc(paperWidthOverride
        ? { ...normalized, business: { ...normalized.business, paperWidth: paperWidthOverride } }
        : normalized);
    },
    [withEffectiveSettings],
  );

  const printDocument = useCallback(
    async (doc: ReceiptDocument, openCashDrawer = false) => {
      const normalized = withEffectiveSettings(doc);
      setPrintError(null);

      if (effectiveMode === "network" && normalized.saleIds.length > 0) {
        setPrinting(true);
        try {
          const result = await trackAction(
            printPosReceiptNetworkAction({
              kind: normalized.kind,
              saleIds: normalized.saleIds,
              accountLabel: normalized.accountLabel,
              terminalName: normalized.terminalName ?? undefined,
              cashReceivedCents: normalized.cashReceivedCents ?? null,
              paperWidthOverride: effectivePaperWidth,
              openCashDrawer,
            }),
          );
          if (!mountedRef.current) return false;
          if (!result.success) {
            setPrintError({
              message: mapNetworkErrorMessage(result.error),
              document: normalized,
              openCashDrawer,
            });
            return false;
          }
          return true;
        } catch {
          if (mountedRef.current) {
            setPrintError({
              message: "No se pudo imprimir en la impresora de red.",
              document: normalized,
              openCashDrawer,
            });
          }
          return false;
        } finally {
          if (mountedRef.current) setPrinting(false);
        }
      }

      printViaBrowser(normalized);
      return true;
    },
    [effectiveMode, effectivePaperWidth, printViaBrowser, withEffectiveSettings],
  );

  const recordSettledReceipt = useCallback(
    (doc: ReceiptDocument, showReceipt: boolean) => {
      const normalized = withEffectiveSettings(doc);
      setSettledReceipt(showReceipt ? normalized : null);
      setPrintError(null);
    },
    [withEffectiveSettings],
  );

  const clearPrintError = useCallback(() => setPrintError(null), []);
  const dismissReceipt = useCallback(() => {
    setSettledReceipt(null);
    setPrintError(null);
  }, []);

  const portal =
    printDoc && typeof document !== "undefined"
      ? createPortal(
          createElement(ReceiptPrintView, { document: printDoc }),
          document.body,
        )
      : null;

  return {
    effectiveMode,
    effectivePaperWidth,
    deviceName,
    printing,
    printError,
    printDocument,
    printViaBrowser,
    recordSettledReceipt,
    clearPrintError,
    dismissReceipt,
    receiptDialog: settledReceipt
      ? <ReceiptDialog
          document={settledReceipt} printing={printing} error={printError}
          onPrint={(doc, openCashDrawer) => { void printDocument(doc, openCashDrawer); }}
          onBrowserPrint={printViaBrowser} onClose={dismissReceipt}
        />
      : printError ? <ReceiptPrintErrorDialog
          error={printError} printing={printing}
          onPrint={(doc, openCashDrawer) => { void printDocument(doc, openCashDrawer); }}
          onBrowserPrint={printViaBrowser} onClose={clearPrintError}
        /> : null,
    portal,
  };
}
