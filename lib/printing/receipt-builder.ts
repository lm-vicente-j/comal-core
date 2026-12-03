import { toSafeInteger } from "@/lib/scaled-values";
import type {
  ReceiptBusinessInfo,
  ReceiptDocument,
  ReceiptDocumentKind,
  ReceiptLineItem,
} from "./types";

export interface ReceiptSourceSaleItem {
  productID: number;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  products?: { name?: string | null } | null;
}

export interface ReceiptSourceSale {
  sale_items: ReceiptSourceSaleItem[];
}

/**
 * Aggregates sale items for receipt presentation by `(productID, unitPriceCents, name)`
 * so historical price differences on the same account remain separate lines.
 */
export function aggregateReceiptLines(
  sales: readonly ReceiptSourceSale[],
): ReceiptLineItem[] {
  const grouped = new Map<
    string,
    {
      productId: number;
      name: string;
      quantity: number;
      unitPriceCents: number;
      subtotalCentsBig: bigint;
    }
  >();

  for (const sale of sales) {
    for (const item of sale.sale_items) {
      const unitPriceCents = toSafeInteger(item.unitPrice);
      const subtotalCents = BigInt(toSafeInteger(item.subtotal));
      const name = (item.products?.name ?? "Producto").trim() || "Producto";
      const key = `${item.productID}|${unitPriceCents}|${name}`;

      const existing = grouped.get(key);
      if (existing) {
        existing.quantity += item.quantity;
        existing.subtotalCentsBig += subtotalCents;
      } else {
        grouped.set(key, {
          productId: item.productID,
          name,
          quantity: item.quantity,
          unitPriceCents,
          subtotalCentsBig: subtotalCents,
        });
      }
    }
  }

  return Array.from(grouped.values()).map((entry) => ({
    productId: entry.productId,
    name: entry.name,
    quantity: entry.quantity,
    unitPriceCents: entry.unitPriceCents,
    subtotalCents: toSafeInteger(entry.subtotalCentsBig),
  }));
}

export function formatReceiptFolio(
  receiptCollectionId: string | null | undefined,
): string | null {
  return receiptCollectionId ? `R-${receiptCollectionId}` : null;
}

function formatAccountReference(
  jornadaId: number | null,
  saleIds: readonly number[],
): string {
  const positiveIds = saleIds.filter((id) => Number.isInteger(id) && id > 0);
  if (positiveIds.length === 0) return "PRUEBA";
  let minId = positiveIds[0];
  for (const id of positiveIds) {
    if (id < minId) minId = id;
  }
  return jornadaId != null ? `J${jornadaId}-${minId}` : `#${minId}`;
}

export function buildReceiptDocument(params: {
  kind: ReceiptDocumentKind;
  receiptCollectionId?: string | null;
  saleIds: number[];
  jornadaId: number | null;
  accountLabel: string;
  issuedAt: string;
  operatorName: string | null;
  terminalName: string | null;
  sales: readonly ReceiptSourceSale[];
  business: ReceiptBusinessInfo;
  paymentMethod?: "CASH" | "TRANSFER";
  cashReceivedCents?: number | null;
}): ReceiptDocument {
  const items = aggregateReceiptLines(params.sales);
  const totalBig = items.reduce(
    (acc, item) => acc + BigInt(item.subtotalCents),
    BigInt(0),
  );
  const totalCents = toSafeInteger(totalBig);

  const isCashReceipt =
    params.kind === "RECEIPT" && params.paymentMethod === "CASH";
  const validReceived =
    isCashReceipt &&
    params.cashReceivedCents != null &&
    Number.isSafeInteger(params.cashReceivedCents) &&
    params.cashReceivedCents >= totalCents
      ? params.cashReceivedCents
      : null;

  const changeCents =
    validReceived !== null ? toSafeInteger(BigInt(validReceived) - totalBig) : null;

  return {
    kind: params.kind,
    folio: params.kind === "RECEIPT" ? formatReceiptFolio(params.receiptCollectionId) : null,
    accountReference: formatAccountReference(params.jornadaId, params.saleIds),
    saleIds: [...params.saleIds],
    jornadaId: params.jornadaId,
    accountLabel: params.accountLabel,
    issuedAt: params.issuedAt,
    operatorName: params.operatorName?.trim() || null,
    terminalName: params.terminalName?.trim() || null,
    items,
    totalCents,
    ...(params.kind === "RECEIPT" && params.paymentMethod
      ? { paymentMethod: params.paymentMethod }
      : {}),
    ...(validReceived !== null
      ? { cashReceivedCents: validReceived, changeCents }
      : {}),
    business: { ...params.business },
  };
}

export function buildTestReceiptDocument(
  business: ReceiptBusinessInfo,
  operatorName: string | null,
  terminalName: string | null,
): ReceiptDocument {
  return {
    kind: "RECEIPT",
    folio: "PRUEBA",
    accountReference: "PRUEBA",
    saleIds: [],
    jornadaId: null,
    accountLabel: "Ticket de prueba",
    issuedAt: new Date().toISOString(),
    operatorName: operatorName?.trim() || "Administrador",
    terminalName: terminalName?.trim() || null,
    items: [
      {
        productId: 1,
        name: "Taco al Pastor",
        quantity: 2,
        unitPriceCents: 2500,
        subtotalCents: 5000,
      },
      {
        productId: 2,
        name: "Agua Fresca",
        quantity: 1,
        unitPriceCents: 2500,
        subtotalCents: 2500,
      },
    ],
    totalCents: 7500,
    paymentMethod: "CASH",
    cashReceivedCents: 10000,
    changeCents: 2500,
    business: { ...business },
  };
}
