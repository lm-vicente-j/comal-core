"use client";

import { useState } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useDeviceSettings,
  type DevicePaperWidthPreference,
} from "@/lib/device-settings";
import { buildTestReceiptDocument } from "@/lib/printing/receipt-builder";
import type {
  ReceiptBusinessInfo,
  ReceiptPrintMode,
} from "@/lib/printing/types";
import { useReceiptPrinter } from "./use-receipt-printer";

interface DevicePrintingSectionProps {
  receiptBusiness: ReceiptBusinessInfo;
  networkPrinterConfigured: boolean;
  operatorName?: string | null;
}

export function DevicePrintingSection({
  receiptBusiness,
  networkPrinterConfigured,
  operatorName = null,
}: DevicePrintingSectionProps) {
  const deviceName = useDeviceSettings((s) => s.deviceName);
  const receiptPrintMode = useDeviceSettings((s) => s.receiptPrintMode);
  const receiptPaperWidth = useDeviceSettings((s) => s.receiptPaperWidth);

  const setReceiptPrintMode = useDeviceSettings((s) => s.setReceiptPrintMode);
  const setReceiptPaperWidth = useDeviceSettings((s) => s.setReceiptPaperWidth);

  const [draftMode, setDraftMode] =
    useState<ReceiptPrintMode>(receiptPrintMode);
  const [draftPaperWidth, setDraftPaperWidth] =
    useState<DevicePaperWidthPreference>(receiptPaperWidth);
  const [saved, setSaved] = useState(false);

  const printer = useReceiptPrinter({
    config: {
      ...receiptBusiness,
      networkPrinterConfigured,
    },
  });

  const handleSave = () => {
    setReceiptPrintMode(draftMode);
    setReceiptPaperWidth(draftPaperWidth);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 4000);
  };

  const handleTestBrowserPrint = () => {
    const effectiveWidth =
      draftPaperWidth === "inherit"
        ? receiptBusiness.paperWidth
        : draftPaperWidth;
    const doc = buildTestReceiptDocument(
      { ...receiptBusiness, paperWidth: effectiveWidth },
      operatorName ?? "Administrador",
      deviceName.trim() || null,
    );
    printer.printViaBrowser(doc, effectiveWidth);
  };

  return (
    <div className="space-y-4 border-t pt-4">
      <div>
        <h3 className="text-sm font-semibold">Impresión en este dispositivo</h3>
        <p className="text-xs text-muted-foreground">
          Define cómo imprime recibos este navegador.
        </p>
      </div>

      {saved && (
        <div
          role="status"
          className="rounded p-3 text-sm font-medium bg-green-100 text-green-700"
        >
          Preferencias de impresión guardadas en este dispositivo.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="deviceReceiptPrintMode">Modo de impresión</Label>
          <Select
            value={draftMode}
            onValueChange={(value) => setDraftMode(value as ReceiptPrintMode)}
          >
            <SelectTrigger id="deviceReceiptPrintMode" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="browser">
                Navegador (58 / 80 mm o PDF)
              </SelectItem>
              <SelectItem value="network">
                Impresora de red (ESC/POS)
              </SelectItem>
            </SelectContent>
          </Select>
          {draftMode === "network" && !networkPrinterConfigured ? (
            <p className="text-xs text-amber-700">
              La impresora de red aún no está configurada o habilitada en
              Negocio; se usará el navegador hasta configurarla.
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="deviceReceiptPaperWidth">Ancho de papel local</Label>
          <Select
            value={draftPaperWidth}
            onValueChange={(value) =>
              setDraftPaperWidth(value as DevicePaperWidthPreference)
            }
          >
            <SelectTrigger id="deviceReceiptPaperWidth" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="inherit">
                Usar valor del negocio ({receiptBusiness.paperWidth})
              </SelectItem>
              <SelectItem value="80mm">80 mm</SelectItem>
              <SelectItem value="58mm">58 mm</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={handleSave} className="cursor-pointer">
          Guardar impresión local
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={printer.printing}
          onClick={handleTestBrowserPrint}
          className="cursor-pointer gap-1.5"
        >
          <Printer className="h-4 w-4" aria-hidden />
          Probar impresión en navegador
        </Button>
      </div>

      {printer.receiptDialog}
      {printer.portal}
    </div>
  );
}
