"use server";
import { z } from "zod";
import prisma from "../prisma";
import { revalidatePath } from "next/cache";
import { publishChange } from "@/lib/realtime/broker";
import { auth } from "../auth";
import { actionFail, actionOk, type ActionResult } from "../action-result";
import { decodeReceiptPngRaster } from "../printing/logo-server";
import {
  DEFAULT_NETWORK_PRINTER_SETTINGS,
  DEFAULT_POS_RECEIPT_CONFIG,
  DEFAULT_RECEIPT_BUSINESS_INFO,
  type EscPosCodepage,
  type NetworkPrinterCutMode,
  type PaperWidth,
  type PosReceiptConfig,
  type ReceiptLogoRaster,
} from "../printing/types";
import {
  ReceiptSettingsPatchShape,
  isAllowedLanPrinterHost,
} from "../printing/validation";
import {
  readBusinessReceiptAndPrinterSettings,
  readPosReceiptConfig,
  upsertReceiptSettingsInTx,
} from "../printing/server-config";

// Keys of the business-wide settings kept on the server. Device-specific
// preferences (terminal label, local print mode, etc.) live in the browser's
// localStorage via lib/device-settings.ts. Kept local — a "use server" module
// can only export async functions (and types).
const SETTING_KEYS = {
  CLABE: "CLABE",
  CASH_COUNT_TOLERANCE_CENTS: "CASH_COUNT_TOLERANCE_CENTS",
} as const;

export type BusinessSettings = {
  clabe: string;
  cashCountToleranceCents: number;
  businessName: string;
  businessAddress: string;
  businessPhone: string;
  receiptFooter: string;
  receiptPaperWidth: PaperWidth;
  receiptLogoDataUrl: string;
  receiptShowLogo: boolean;
  networkPrinterEnabled: boolean;
  networkPrinterHost: string;
  networkPrinterPort: number;
  networkPrinterCutMode: NetworkPrinterCutMode;
  networkPrinterOpenDrawerOnCash: boolean;
  networkPrinterCodepage: EscPosCodepage;
};

export type SaveBusinessSettingsInput = Partial<BusinessSettings> & {
  receiptLogoRaster?: ReceiptLogoRaster | null;
};

const EMPTY_BUSINESS_SETTINGS: BusinessSettings = {
  clabe: "",
  cashCountToleranceCents: 0,
  businessName: DEFAULT_RECEIPT_BUSINESS_INFO.businessName,
  businessAddress: DEFAULT_RECEIPT_BUSINESS_INFO.businessAddress,
  businessPhone: DEFAULT_RECEIPT_BUSINESS_INFO.businessPhone,
  receiptFooter: DEFAULT_RECEIPT_BUSINESS_INFO.receiptFooter,
  receiptPaperWidth: DEFAULT_RECEIPT_BUSINESS_INFO.paperWidth,
  receiptLogoDataUrl: DEFAULT_RECEIPT_BUSINESS_INFO.logoDataUrl,
  receiptShowLogo: DEFAULT_RECEIPT_BUSINESS_INFO.showLogo,
  networkPrinterEnabled: DEFAULT_NETWORK_PRINTER_SETTINGS.enabled,
  networkPrinterHost: DEFAULT_NETWORK_PRINTER_SETTINGS.host,
  networkPrinterPort: DEFAULT_NETWORK_PRINTER_SETTINGS.port,
  networkPrinterCutMode: DEFAULT_NETWORK_PRINTER_SETTINGS.cutMode,
  networkPrinterOpenDrawerOnCash:
    DEFAULT_NETWORK_PRINTER_SETTINGS.openDrawerOnCash,
  networkPrinterCodepage: DEFAULT_NETWORK_PRINTER_SETTINGS.codepage,
};

const BusinessSettingsSchema = z
  .object({
    // A Mexican CLABE is exactly 18 digits. Empty is allowed so the account
    // can be cleared.
    clabe: z
      .string()
      .trim()
      .refine((v) => v === "" || /^\d{18}$/.test(v), {
        message: "La CLABE debe tener 18 dígitos.",
      })
      .optional(),
    cashCountToleranceCents: z
      .number()
      .int()
      .safe()
      .min(0)
      .max(100_000_000_000_000)
      .optional(),
    ...ReceiptSettingsPatchShape,
  })
  .strict();

export async function getSettings(): Promise<BusinessSettings> {
  const session = await auth();
  if (!session?.user) return { ...EMPTY_BUSINESS_SETTINGS };

  try {
    if (session.user.role !== "ADMIN") {
      const row = await prisma.setting.findUnique({ where: { key: SETTING_KEYS.CLABE } });
      return { ...EMPTY_BUSINESS_SETTINGS, clabe: row?.value ?? "" };
    }
    const [coreRows, receiptAndPrinter] = await Promise.all([
      prisma.setting.findMany({
        where: { key: { in: Object.values(SETTING_KEYS) } },
      }),
      readBusinessReceiptAndPrinterSettings(),
    ]);
    const byKey = new Map(coreRows.map((r) => [r.key, r.value ?? ""]));
    const toleranceValue = byKey.get(SETTING_KEYS.CASH_COUNT_TOLERANCE_CENTS);
    const tolerance =
      toleranceValue === undefined ? 0 : Number(toleranceValue);

    return {
      clabe: byKey.get(SETTING_KEYS.CLABE) ?? "",
      cashCountToleranceCents:
        Number.isSafeInteger(tolerance) &&
        tolerance >= 0 &&
        tolerance <= 100_000_000_000_000
          ? tolerance
          : 0,
      businessName: receiptAndPrinter.business.businessName,
      businessAddress: receiptAndPrinter.business.businessAddress,
      businessPhone: receiptAndPrinter.business.businessPhone,
      receiptFooter: receiptAndPrinter.business.receiptFooter,
      receiptPaperWidth: receiptAndPrinter.business.paperWidth,
      receiptLogoDataUrl: receiptAndPrinter.business.logoDataUrl,
      receiptShowLogo: receiptAndPrinter.business.showLogo,
      networkPrinterEnabled: receiptAndPrinter.networkPrinter.enabled,
      networkPrinterHost: receiptAndPrinter.networkPrinter.host,
      networkPrinterPort: receiptAndPrinter.networkPrinter.port,
      networkPrinterCutMode: receiptAndPrinter.networkPrinter.cutMode,
      networkPrinterOpenDrawerOnCash:
        receiptAndPrinter.networkPrinter.openDrawerOnCash,
      networkPrinterCodepage: receiptAndPrinter.networkPrinter.codepage,
    };
  } catch (e) {
    console.error(e);
    return { ...EMPTY_BUSINESS_SETTINGS };
  }
}

/**
 * Public receipt metadata safe for authenticated POS operators (STAFF/SUPERVISOR/ADMIN).
 * Never exposes internal LAN printer IP/port, CLABE, tolerance, or raw ESC/POS raster bytes.
 */
export async function getPosReceiptConfig(): Promise<PosReceiptConfig> {
  const session = await auth();
  if (!session?.user) return { ...DEFAULT_POS_RECEIPT_CONFIG };

  try {
    return await readPosReceiptConfig();
  } catch (e) {
    console.error(e);
    return { ...DEFAULT_POS_RECEIPT_CONFIG };
  }
}

export async function saveSettings(
  data: SaveBusinessSettingsInput,
): Promise<ActionResult> {
  const session = await auth();
  if (session?.user?.role !== "ADMIN") {
    return actionFail("PERMISSION DENIED");
  }

  const parsed = BusinessSettingsSchema.safeParse(data);
  if (!parsed.success) {
    return actionFail("Datos inválidos", {
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
    });
  }

  try {
    const patch = parsed.data;
    if (patch.receiptLogoDataUrl) {
      const raster = await decodeReceiptPngRaster(patch.receiptLogoDataUrl);
      if (!raster) {
        return actionFail("Datos inválidos", {
          fieldErrors: { receiptLogoDataUrl: ["El archivo PNG del logotipo está dañado."] },
        });
      }
      // Both outputs must depict the same image, even for PNG-only patches.
      patch.receiptLogoRaster = raster;
    } else if (patch.receiptLogoRaster ||
               (patch.receiptLogoRaster === null && patch.receiptLogoDataUrl === undefined)) {
      return actionFail("Datos inválidos", {
        fieldErrors: { receiptLogoDataUrl: ["Incluye el PNG al actualizar el logotipo de impresora."] },
      });
    }

    // upsert keeps the table as an append-free key/value store: the same
    // call works whether the setting has been saved before or not.
    const result = await prisma.$transaction(async (tx) => {
      // Serialize partial patches so validation sees the same committed state
      // that this transaction updates, including enable/host cross-field rules.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(290004::int4, 0::int4)`;
      if (
        patch.networkPrinterEnabled !== undefined ||
        patch.networkPrinterHost !== undefined ||
        patch.receiptLogoRaster !== undefined
      ) {
        const current = await readBusinessReceiptAndPrinterSettings(tx);
        const nextEnabled =
          patch.networkPrinterEnabled ?? current.networkPrinter.enabled;
        const nextHost = patch.networkPrinterHost ?? current.networkPrinter.host;
        if (nextEnabled && !isAllowedLanPrinterHost(nextHost)) {
          return actionFail("Datos inválidos", {
            fieldErrors: {
              networkPrinterHost: [
                "Ingresa una IPv4 local válida antes de habilitar la impresora de red.",
              ],
            },
          });
        }

        const nextLogoUrl =
          patch.receiptLogoDataUrl ?? current.business.logoDataUrl;
        if (patch.receiptLogoRaster && !nextLogoUrl) {
          return actionFail("Datos inválidos", {
            fieldErrors: {
              receiptLogoDataUrl: [
                "El mapa de impresora requiere un logotipo PNG válido.",
              ],
            },
          });
        }
      }
      if (patch.clabe !== undefined)
        await tx.setting.upsert({
          where: { key: SETTING_KEYS.CLABE },
          update: { value: patch.clabe },
          create: { key: SETTING_KEYS.CLABE, value: patch.clabe },
        });
      if (patch.cashCountToleranceCents !== undefined)
        await tx.setting.upsert({
          where: { key: SETTING_KEYS.CASH_COUNT_TOLERANCE_CENTS },
          update: { value: String(patch.cashCountToleranceCents) },
          create: {
            key: SETTING_KEYS.CASH_COUNT_TOLERANCE_CENTS,
            value: String(patch.cashCountToleranceCents),
          },
        });

      await upsertReceiptSettingsInTx(tx, patch);
      return actionOk();
    });
    if (!result.success) return result;

    revalidatePath("/admin/settings");
    revalidatePath("/pos");
    publishChange(["settings"]);
    return actionOk();
  } catch (e) {
    console.error(e);
    return actionFail("Error al guardar la configuración.");
  }
}
