"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ReceiptDocument } from "@/lib/printing/types";
import type { ReceiptPrintErrorState } from "./use-receipt-printer";
import { ReceiptPrintView } from "./ReceiptPrintView";

export function ReceiptDialog({ document: doc, printing, error, onPrint, onBrowserPrint, onClose }: {
  document: ReceiptDocument;
  printing: boolean;
  error: ReceiptPrintErrorState | null;
  onPrint: (doc: ReceiptDocument, openCashDrawer: boolean) => void;
  onBrowserPrint: (doc: ReceiptDocument) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={open => { if (!open && !printing) onClose(); }}>
      <DialogContent className="flex max-h-[90dvh] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-md" showCloseButton={!printing}>
        <DialogHeader className="shrink-0 border-b p-4 pr-10 text-left">
          <DialogTitle>Recibo</DialogTitle>
          <DialogDescription>El pago se registró correctamente.</DialogDescription>
        </DialogHeader>
        <div data-testid="receipt-preview-scroll" className="min-h-0 flex-1 overflow-auto bg-gray-50 p-4">
          <ReceiptPrintView document={doc} preview />
        </div>
        {error && (
          <div role="alert" className="shrink-0 border-t px-4 py-3 text-sm text-red-700">
            <p>{error.message}</p>
            <Button type="button" variant="link" disabled={printing} onClick={() => onBrowserPrint(doc)} className="h-auto px-0 text-sm">
              Imprimir en navegador
            </Button>
          </div>
        )}
        <DialogFooter className="shrink-0 flex-row gap-2 border-t bg-white p-4">
          <Button type="button" variant="outline" disabled={printing} onClick={onClose} className="flex-1 cursor-pointer">Cerrar</Button>
          <Button type="button" disabled={printing} onClick={() => onPrint(doc, true)} className="flex-1 cursor-pointer gap-2">
            <Printer className="h-4 w-4" aria-hidden />
            {printing ? "Imprimiendo..." : "Imprimir"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReceiptPrintErrorDialog({ error, printing, onPrint, onBrowserPrint, onClose }: {
  error: ReceiptPrintErrorState;
  printing: boolean;
  onPrint: (doc: ReceiptDocument, openCashDrawer: boolean) => void;
  onBrowserPrint: (doc: ReceiptDocument) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={open => { if (!open && !printing) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>No se pudo imprimir</DialogTitle>
          <DialogDescription>{error.message}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-wrap gap-2">
          <Button variant="outline" disabled={printing} onClick={onClose}>Cerrar</Button>
          <Button variant="outline" disabled={printing} onClick={() => onBrowserPrint(error.document)}>Imprimir en navegador</Button>
          <Button disabled={printing} onClick={() => onPrint(error.document, error.openCashDrawer ?? false)}>Reintentar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
