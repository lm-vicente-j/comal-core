import type { Prisma } from "@/app/generated/prisma/client";
import prisma from "@/lib/prisma";
import {
  deserializeLogoRaster,
  serializeLogoRaster,
  validateMonochromeRaster,
  validatePngDataUrl,
} from "./logo";
import {
  DEFAULT_NETWORK_PRINTER_SETTINGS,
  DEFAULT_RECEIPT_BUSINESS_INFO,
  RECEIPT_SETTING_KEYS,
  type EscPosCodepage,
  type NetworkPrinterCutMode,
  type NetworkPrinterSettings,
  type PaperWidth,
  type PosReceiptConfig,
  type ReceiptBusinessInfo,
  type ReceiptLogoRaster,
} from "./types";
import { isAllowedLanPrinterHost, isValidPrinterPort } from "./validation";

function parsePaperWidth(value: string | undefined): PaperWidth {
  return value === "58mm" ? "58mm" : DEFAULT_RECEIPT_BUSINESS_INFO.paperWidth;
}

function parseCutMode(value: string | undefined): NetworkPrinterCutMode {
  if (value === "full" || value === "none" || value === "partial") return value;
  return DEFAULT_NETWORK_PRINTER_SETTINGS.cutMode;
}

function parseCodepage(value: string | undefined): EscPosCodepage {
  if (value === "wpc1252" || value === "cp850") return value;
  return DEFAULT_NETWORK_PRINTER_SETTINGS.codepage;
}

function parsePort(value: string | undefined): number {
  if (!value) return DEFAULT_NETWORK_PRINTER_SETTINGS.port;
  const parsed = Number(value);
  return isValidPrinterPort(parsed) ? parsed : DEFAULT_NETWORK_PRINTER_SETTINGS.port;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

const PUBLIC_AND_NETWORK_KEYS = [
  RECEIPT_SETTING_KEYS.BUSINESS_NAME,
  RECEIPT_SETTING_KEYS.BUSINESS_ADDRESS,
  RECEIPT_SETTING_KEYS.BUSINESS_PHONE,
  RECEIPT_SETTING_KEYS.RECEIPT_FOOTER,
  RECEIPT_SETTING_KEYS.RECEIPT_PAPER_WIDTH,
  RECEIPT_SETTING_KEYS.RECEIPT_LOGO_DATA_URL,
  RECEIPT_SETTING_KEYS.RECEIPT_SHOW_LOGO,
  RECEIPT_SETTING_KEYS.PRINTER_NETWORK_ENABLED,
  RECEIPT_SETTING_KEYS.PRINTER_NETWORK_HOST,
  RECEIPT_SETTING_KEYS.PRINTER_NETWORK_PORT,
  RECEIPT_SETTING_KEYS.PRINTER_NETWORK_CUT,
  RECEIPT_SETTING_KEYS.PRINTER_NETWORK_DRAWER_ON_CASH,
  RECEIPT_SETTING_KEYS.PRINTER_NETWORK_CODEPAGE,
];

function mapSettingsRows(
  rows: { key: string; value: string | null }[],
): { business: ReceiptBusinessInfo; networkPrinter: NetworkPrinterSettings } {
  const byKey = new Map(rows.map((r) => [r.key, r.value ?? ""]));
  const rawLogo = byKey.get(RECEIPT_SETTING_KEYS.RECEIPT_LOGO_DATA_URL) ?? "";
  const logoDataUrl =
    rawLogo && validatePngDataUrl(rawLogo).valid ? rawLogo : "";

  const rawHost = (
    byKey.get(RECEIPT_SETTING_KEYS.PRINTER_NETWORK_HOST) ?? ""
  ).trim();
  const host = isAllowedLanPrinterHost(rawHost) ? rawHost : "";

  return {
    business: {
      businessName: byKey.get(RECEIPT_SETTING_KEYS.BUSINESS_NAME) ?? "",
      businessAddress: byKey.get(RECEIPT_SETTING_KEYS.BUSINESS_ADDRESS) ?? "",
      businessPhone: byKey.get(RECEIPT_SETTING_KEYS.BUSINESS_PHONE) ?? "",
      receiptFooter: byKey.get(RECEIPT_SETTING_KEYS.RECEIPT_FOOTER) ?? "",
      paperWidth: parsePaperWidth(
        byKey.get(RECEIPT_SETTING_KEYS.RECEIPT_PAPER_WIDTH),
      ),
      logoDataUrl,
      showLogo: parseBoolean(
        byKey.get(RECEIPT_SETTING_KEYS.RECEIPT_SHOW_LOGO),
        DEFAULT_RECEIPT_BUSINESS_INFO.showLogo,
      ),
    },
    networkPrinter: {
      enabled: parseBoolean(
        byKey.get(RECEIPT_SETTING_KEYS.PRINTER_NETWORK_ENABLED),
        DEFAULT_NETWORK_PRINTER_SETTINGS.enabled,
      ),
      host,
      port: parsePort(byKey.get(RECEIPT_SETTING_KEYS.PRINTER_NETWORK_PORT)),
      cutMode: parseCutMode(
        byKey.get(RECEIPT_SETTING_KEYS.PRINTER_NETWORK_CUT),
      ),
      openDrawerOnCash: parseBoolean(
        byKey.get(RECEIPT_SETTING_KEYS.PRINTER_NETWORK_DRAWER_ON_CASH),
        DEFAULT_NETWORK_PRINTER_SETTINGS.openDrawerOnCash,
      ),
      codepage: parseCodepage(
        byKey.get(RECEIPT_SETTING_KEYS.PRINTER_NETWORK_CODEPAGE),
      ),
    },
  };
}

export async function readBusinessReceiptAndPrinterSettings(
  db: Pick<Prisma.TransactionClient, "setting"> = prisma,
): Promise<{
  business: ReceiptBusinessInfo;
  networkPrinter: NetworkPrinterSettings;
}> {
  const rows = await db.setting.findMany({
    where: { key: { in: PUBLIC_AND_NETWORK_KEYS } },
  });
  return mapSettingsRows(rows);
}

export async function readPosReceiptConfig(): Promise<PosReceiptConfig> {
  const { business, networkPrinter } =
    await readBusinessReceiptAndPrinterSettings();
  return {
    ...business,
    networkPrinterConfigured:
      networkPrinter.enabled && isAllowedLanPrinterHost(networkPrinter.host),
  };
}

export async function readReceiptLogoRaster(): Promise<ReceiptLogoRaster | null> {
  const row = await prisma.setting.findUnique({
    where: { key: RECEIPT_SETTING_KEYS.RECEIPT_LOGO_RASTER },
    select: { value: true },
  });
  return deserializeLogoRaster(row?.value);
}

export interface ReceiptSettingsTxPatch {
  businessName?: string;
  businessAddress?: string;
  businessPhone?: string;
  receiptFooter?: string;
  receiptPaperWidth?: PaperWidth;
  receiptLogoDataUrl?: string;
  receiptShowLogo?: boolean;
  receiptLogoRaster?: ReceiptLogoRaster | null;
  networkPrinterEnabled?: boolean;
  networkPrinterHost?: string;
  networkPrinterPort?: number;
  networkPrinterCutMode?: NetworkPrinterCutMode;
  networkPrinterOpenDrawerOnCash?: boolean;
  networkPrinterCodepage?: EscPosCodepage;
}

async function upsertSetting(
  tx: Prisma.TransactionClient,
  key: string,
  value: string,
) {
  await tx.setting.upsert({
    where: { key },
    update: { value },
    create: { key, value },
  });
}

export async function upsertReceiptSettingsInTx(
  tx: Prisma.TransactionClient,
  patch: ReceiptSettingsTxPatch,
) {
  if (patch.businessName !== undefined) {
    await upsertSetting(tx, RECEIPT_SETTING_KEYS.BUSINESS_NAME, patch.businessName);
  }
  if (patch.businessAddress !== undefined) {
    await upsertSetting(
      tx,
      RECEIPT_SETTING_KEYS.BUSINESS_ADDRESS,
      patch.businessAddress,
    );
  }
  if (patch.businessPhone !== undefined) {
    await upsertSetting(
      tx,
      RECEIPT_SETTING_KEYS.BUSINESS_PHONE,
      patch.businessPhone,
    );
  }
  if (patch.receiptFooter !== undefined) {
    await upsertSetting(
      tx,
      RECEIPT_SETTING_KEYS.RECEIPT_FOOTER,
      patch.receiptFooter,
    );
  }
  if (patch.receiptPaperWidth !== undefined) {
    await upsertSetting(
      tx,
      RECEIPT_SETTING_KEYS.RECEIPT_PAPER_WIDTH,
      patch.receiptPaperWidth,
    );
  }

  if (patch.receiptShowLogo !== undefined) {
    await upsertSetting(tx, RECEIPT_SETTING_KEYS.RECEIPT_SHOW_LOGO, String(patch.receiptShowLogo));
  }

  if (patch.receiptLogoDataUrl !== undefined) {
    await upsertSetting(
      tx,
      RECEIPT_SETTING_KEYS.RECEIPT_LOGO_DATA_URL,
      patch.receiptLogoDataUrl,
    );
    if (patch.receiptLogoDataUrl === "") {
      await upsertSetting(tx, RECEIPT_SETTING_KEYS.RECEIPT_LOGO_RASTER, "");
    }
  }

  if (patch.receiptLogoRaster === null) {
    await upsertSetting(tx, RECEIPT_SETTING_KEYS.RECEIPT_LOGO_RASTER, "");
  } else if (
    patch.receiptLogoRaster !== undefined &&
    patch.receiptLogoDataUrl !== "" &&
    validateMonochromeRaster(patch.receiptLogoRaster)
  ) {
    await upsertSetting(
      tx,
      RECEIPT_SETTING_KEYS.RECEIPT_LOGO_RASTER,
      serializeLogoRaster(patch.receiptLogoRaster),
    );
  }

  if (patch.networkPrinterEnabled !== undefined) {
    await upsertSetting(
      tx,
      RECEIPT_SETTING_KEYS.PRINTER_NETWORK_ENABLED,
      String(patch.networkPrinterEnabled),
    );
  }
  if (patch.networkPrinterHost !== undefined) {
    await upsertSetting(
      tx,
      RECEIPT_SETTING_KEYS.PRINTER_NETWORK_HOST,
      patch.networkPrinterHost,
    );
  }
  if (patch.networkPrinterPort !== undefined) {
    await upsertSetting(
      tx,
      RECEIPT_SETTING_KEYS.PRINTER_NETWORK_PORT,
      String(patch.networkPrinterPort),
    );
  }
  if (patch.networkPrinterCutMode !== undefined) {
    await upsertSetting(
      tx,
      RECEIPT_SETTING_KEYS.PRINTER_NETWORK_CUT,
      patch.networkPrinterCutMode,
    );
  }
  if (patch.networkPrinterOpenDrawerOnCash !== undefined) {
    await upsertSetting(
      tx,
      RECEIPT_SETTING_KEYS.PRINTER_NETWORK_DRAWER_ON_CASH,
      String(patch.networkPrinterOpenDrawerOnCash),
    );
  }
  if (patch.networkPrinterCodepage !== undefined) {
    await upsertSetting(
      tx,
      RECEIPT_SETTING_KEYS.PRINTER_NETWORK_CODEPAGE,
      patch.networkPrinterCodepage,
    );
  }
}
