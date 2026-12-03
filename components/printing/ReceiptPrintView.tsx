"use client";

import { businessDateTimeLabel } from "@/lib/analytics";
import { formatCurrencyCents } from "@/lib/scaled-values";
import { PRE_RECEIPT_HEADING, type ReceiptDocument } from "@/lib/printing/types";

export function ReceiptPrintView({ document: doc, preview = false }: { document: ReceiptDocument; preview?: boolean }) {
  const isPreCheck = doc.kind === "PRE_CHECK";

  return (
    <section
      id={preview ? undefined : "pos-print-receipt"}
      data-paper-width={doc.business.paperWidth}
      aria-label={preview ? "Vista previa del recibo" : "Recibo para impresión"}
      className={preview ? "pos-receipt-document mx-auto" : "pos-receipt-document"}
    >
      <header className="text-center">
        {doc.business.showLogo && doc.business.logoDataUrl ? (
          // Plain <img> ensures immediate synchronous decoding of the PNG data URL before window.print().
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={doc.business.logoDataUrl}
            alt={doc.business.businessName || "Logotipo del negocio"}
            className="pos-receipt-logo"
          />
        ) : null}

        <h1 className="text-base font-bold leading-tight">
          {doc.business.businessName || "Comal Core"}
        </h1>

        {doc.business.businessAddress ? (
          <p className="mt-0.5 whitespace-pre-line text-xs">
            {doc.business.businessAddress}
          </p>
        ) : null}

        {doc.business.businessPhone ? (
          <p className="text-xs">Tel: {doc.business.businessPhone}</p>
        ) : null}

        {isPreCheck ? (
          <div className="mt-2 border-y border-dashed border-black py-1">
            <p className="text-xs font-bold uppercase tracking-wide">
              {PRE_RECEIPT_HEADING}
            </p>
            <p className="text-[11px]">No es comprobante de pago</p>
          </div>
        ) : <p className="mt-2 text-sm font-bold uppercase">Recibo</p>}
      </header>

      <div className="my-2 border-t border-dashed border-black pt-1.5 text-xs">
        {doc.folio ? (
          <p className="break-all">Folio: {doc.folio}</p>
        ) : (
          <p className="break-words">Referencia de cuenta: {doc.accountReference}</p>
        )}
        <p>Fecha: {businessDateTimeLabel(doc.issuedAt)}</p>
        <p className="break-words">Cuenta: {doc.accountLabel}</p>
        {doc.operatorName ? <p>Atendió: {doc.operatorName}</p> : null}
        {doc.terminalName ? <p>Terminal: {doc.terminalName}</p> : null}
      </div>

      <div className="border-y border-dashed border-black py-1.5">
        <ul className="space-y-1 text-xs">
          {doc.items.map((item) => (
            <li
              key={`${item.productId}-${item.unitPriceCents}-${item.name}`}
              className="pos-receipt-item"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 flex-1 break-words">
                  {item.quantity}x {item.name}
                </span>
                <span className="shrink-0 tabular-nums">
                  {formatCurrencyCents(item.subtotalCents)}
                </span>
              </div>
              {item.quantity > 1 ? (
                <p className="pl-3 text-[11px]">
                  {formatCurrencyCents(item.unitPriceCents)} c/u
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-1.5 space-y-0.5 text-xs">
        <div className="flex items-center justify-between text-sm font-bold">
          <span>TOTAL</span>
          <span className="tabular-nums">{formatCurrencyCents(doc.totalCents)}</span>
        </div>

        {!isPreCheck && doc.paymentMethod ? (
          <>
            <div className="flex items-center justify-between">
              <span>Método de pago</span>
              <span>
                {doc.paymentMethod === "CASH" ? "Efectivo" : "Transferencia"}
              </span>
            </div>
            {doc.paymentMethod === "CASH" && doc.cashReceivedCents != null ? (
              <>
                <div className="flex items-center justify-between">
                  <span>Recibido</span>
                  <span className="tabular-nums">
                    {formatCurrencyCents(doc.cashReceivedCents)}
                  </span>
                </div>
                {doc.changeCents != null ? (
                  <div className="flex items-center justify-between font-semibold">
                    <span>Cambio</span>
                    <span className="tabular-nums">
                      {formatCurrencyCents(doc.changeCents)}
                    </span>
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        ) : null}
      </div>

      {doc.business.receiptFooter ? (
        <footer className="mt-3 border-t border-dashed border-black pt-1.5 text-center whitespace-pre-line text-xs">
          {doc.business.receiptFooter}
        </footer>
      ) : null}
    </section>
  );
}
