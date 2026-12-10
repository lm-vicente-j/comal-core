"use server";

import prisma from "@/lib/prisma";
import { demoEnabled } from "@/lib/demo/config";
import { auth } from "@/lib/auth";
import { canCurrentUser } from "@/lib/server-permissions";
import { actionFail, actionOk, type ActionResult } from "@/lib/action-result";
import { toSafeInteger } from "@/lib/scaled-values";
import {
  buildReceiptDocument,
  buildTestReceiptDocument,
} from "@/lib/printing/receipt-builder";
import { encodeReceiptEscPos } from "@/lib/printing/escpos";
import {
  NetworkPrintError,
  sendEscPosOverTcp,
  validateNetworkPrintRequest,
} from "@/lib/printing/network-transport";
import {
  readBusinessReceiptAndPrinterSettings,
  readReceiptLogoRaster,
} from "@/lib/printing/server-config";
import {
  PrintNetworkReceiptInputSchema,
  isAllowedLanPrinterHost,
} from "@/lib/printing/validation";

export async function printPosReceiptNetworkAction(
  input: unknown,
): Promise<ActionResult<{ printedAt: string; bytesSent: number }>> {
  if (demoEnabled()) return actionFail("DEMO_BROWSER_PRINT_ONLY");
  const session = await auth();
  if (!session?.user) return actionFail("UNAUTHORIZED");
  if (!(await canCurrentUser("sales.create"))) return actionFail("FORBIDDEN");

  const parsed = PrintNetworkReceiptInputSchema.safeParse(input);
  if (!parsed.success) {
    return actionFail("INVALID_INPUT");
  }

  const uniqueSaleIds = Array.from(new Set(parsed.data.saleIds));
  if (uniqueSaleIds.length !== parsed.data.saleIds.length) {
    return actionFail("INVALID_INPUT");
  }

  try {
    const [{ business, networkPrinter }, logoRaster, dbSales] =
      await Promise.all([
        readBusinessReceiptAndPrinterSettings(),
        readReceiptLogoRaster(),
        prisma.sales.findMany({
          where: { id: { in: uniqueSaleIds } },
          select: {
            id: true,
            status: true,
            source_type: true,
            customerID: true,
            ticketAccountId: true,
            receiptCollectionId: true,
            jornadaId: true,
            paidJornadaId: true,
            payment_method: true,
            paidAt: true,
            collectedBy: true,
            collectedByUser: { select: { name: true } },
            sale_items: {
              select: {
                productID: true,
                quantity: true,
                unitPriceCents: true,
                subtotalCents: true,
                products: { select: { name: true } },
              },
            },
          },
          orderBy: { id: "asc" },
        }),
      ]);

    if (!networkPrinter.enabled || !isAllowedLanPrinterHost(networkPrinter.host)) {
      return actionFail("PRINTER_NOT_CONFIGURED");
    }

    if (dbSales.length !== uniqueSaleIds.length) {
      return actionFail("SALES_NOT_FOUND");
    }

    const firstSale = dbSales[0];
    // Guest ticket numbers and tables can be reused. For settled receipts also
    // require the same collection event, rather than trusting a client label.
    if (dbSales.some((sale) =>
      sale.source_type !== firstSale.source_type ||
      sale.customerID !== firstSale.customerID ||
      sale.ticketAccountId !== firstSale.ticketAccountId ||
      sale.jornadaId !== firstSale.jornadaId
    )) return actionFail("SALES_CHANGED");

    if (parsed.data.kind === "PRE_CHECK") {
      const activeJornada = await prisma.jornada.findFirst({
        where: { status: "OPEN" },
        select: { id: true },
      });
      if (!activeJornada) {
        return actionFail("NO_OPEN_JORNADA");
      }
      if (
        dbSales.some(
          (sale) =>
            sale.status !== "UNPAID" || sale.jornadaId !== activeJornada.id,
        )
      ) {
        return actionFail("SALES_CHANGED");
      }
    } else {
      if (dbSales.some((sale) => sale.status !== "PAID")) {
        return actionFail("SALES_CHANGED");
      }
      // Date has millisecond precision and cannot identify a collection. Legacy
      // rows without an event ID may only be printed individually.
      if ((dbSales.length > 1 && !firstSale.receiptCollectionId) ||
          dbSales.some(sale => sale.receiptCollectionId !== firstSale.receiptCollectionId)) {
        return actionFail("SALES_CHANGED");
      }
      const methods = new Set(dbSales.map((sale) => sale.payment_method));
      const onlyMethod = dbSales[0]?.payment_method ?? null;
      if (methods.size !== 1 || (onlyMethod !== "CASH" && onlyMethod !== "TRANSFER")) {
        return actionFail("SALES_CHANGED");
      }
      if (dbSales.some((sale) =>
        sale.paidJornadaId !== firstSale.paidJornadaId ||
        sale.paidAt?.getTime() !== firstSale.paidAt?.getTime() ||
        sale.collectedBy !== firstSale.collectedBy
      )) return actionFail("SALES_CHANGED");
    }

    const effectiveBusiness = parsed.data.paperWidthOverride
      ? { ...business, paperWidth: parsed.data.paperWidthOverride }
      : business;

    const isReceipt = parsed.data.kind === "RECEIPT";
    const paymentMethod = isReceipt
      ? (firstSale.payment_method as "CASH" | "TRANSFER")
      : undefined;
    const jornadaId = isReceipt
      ? (firstSale.paidJornadaId ?? firstSale.jornadaId ?? null)
      : (firstSale.jornadaId ?? null);
    const issuedAt = isReceipt
      ? (firstSale.paidAt ?? new Date()).toISOString()
      : new Date().toISOString();
    const operatorName = isReceipt
      ? (firstSale.collectedByUser?.name ?? session.user.name ?? null)
      : (session.user.name ?? null);

    const normalizedSales = dbSales.map((sale) => ({
      sale_items: sale.sale_items.map((item) => ({
        productID: item.productID,
        quantity: item.quantity,
        unitPrice: toSafeInteger(item.unitPriceCents),
        subtotal: toSafeInteger(item.subtotalCents),
        products: item.products,
      })),
    }));

    const doc = buildReceiptDocument({
      kind: parsed.data.kind,
      receiptCollectionId: isReceipt ? firstSale.receiptCollectionId : null,
      saleIds: uniqueSaleIds,
      jornadaId,
      accountLabel: parsed.data.accountLabel,
      issuedAt,
      operatorName,
      terminalName: parsed.data.terminalName ?? null,
      sales: normalizedSales,
      business: effectiveBusiness,
      paymentMethod,
      cashReceivedCents: parsed.data.cashReceivedCents ?? null,
    });

    const wantsDrawer = Boolean(parsed.data.openCashDrawer && networkPrinter.openDrawerOnCash &&
      isReceipt && paymentMethod === "CASH" && firstSale.receiptCollectionId);
    const encode = (openDrawerOnCash: boolean) => encodeReceiptEscPos(doc, {
      cutMode: networkPrinter.cutMode, openDrawerOnCash,
      codepage: networkPrinter.codepage, logoRaster,
    });
    let payload = encode(wantsDrawer);
    // Deterministic local failures must not consume a physical-drawer claim.
    validateNetworkPrintRequest({ host: networkPrinter.host, port: networkPrinter.port, payload });
    if (wantsDrawer) {
      // Claim before sending: retries after an uncertain TCP failure must not
      // kick again. Atomic updateMany also covers concurrent workers/restarts.
      const claim = await prisma.sales.updateMany({
        where: {
          receiptCollectionId: firstSale.receiptCollectionId!,
          status: "PAID", payment_method: "CASH",
          receiptDrawerClaimedAt: null,
        },
        data: { receiptDrawerClaimedAt: new Date() },
      });
      // Claim the whole collection, including rows omitted by a partial reprint.
      if (claim.count === 0) payload = encode(false);
    }

    const { bytesSent } = await sendEscPosOverTcp({
      host: networkPrinter.host,
      port: networkPrinter.port,
      payload,
    });

    return actionOk({
      printedAt: new Date().toISOString(),
      bytesSent,
    });
  } catch (err) {
    if (err instanceof NetworkPrintError) {
      return actionFail(err.code);
    }
    console.error("printPosReceiptNetworkAction failed:", err);
    return actionFail("PRINTER_WRITE_FAILED");
  }
}

export async function testNetworkPrinterAction(): Promise<
  ActionResult<{ printedAt: string; bytesSent: number }>
> {
  if (demoEnabled()) return actionFail("DEMO_BROWSER_PRINT_ONLY");
  const session = await auth();
  if (session?.user?.role !== "ADMIN") {
    return actionFail("PERMISSION_DENIED");
  }

  try {
    const [{ business, networkPrinter }, logoRaster] = await Promise.all([
      readBusinessReceiptAndPrinterSettings(),
      readReceiptLogoRaster(),
    ]);

    if (!networkPrinter.enabled || !isAllowedLanPrinterHost(networkPrinter.host)) {
      return actionFail("PRINTER_NOT_CONFIGURED");
    }

    const doc = buildTestReceiptDocument(
      business,
      session.user.name ?? "Administrador",
      null,
    );

    const payload = encodeReceiptEscPos(doc, {
      cutMode: networkPrinter.cutMode,
      // Never trigger the cash drawer on a test ticket.
      openDrawerOnCash: false,
      codepage: networkPrinter.codepage,
      logoRaster,
    });

    const { bytesSent } = await sendEscPosOverTcp({
      host: networkPrinter.host,
      port: networkPrinter.port,
      payload,
    });

    return actionOk({
      printedAt: new Date().toISOString(),
      bytesSent,
    });
  } catch (err) {
    if (err instanceof NetworkPrintError) {
      return actionFail(err.code);
    }
    console.error("testNetworkPrinterAction failed:", err);
    return actionFail("PRINTER_WRITE_FAILED");
  }
}
