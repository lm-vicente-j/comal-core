import { z } from "zod";
import { validateMonochromeRaster, validatePngDataUrl } from "./logo";

const STRICT_IPV4_PATTERN =
  /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;

/**
 * Allows only literal private RFC 1918 IPv4 addresses or 127.0.0.1 (local
 * printer bridges / tests). Rejects hostnames, IPv6, 0.0.0.0, cloud metadata
 * (169.254.0.0/16), and public IP addresses to prevent SSRF and DNS rebinding.
 */
export function isAllowedLanPrinterHost(host: string): boolean {
  if (typeof host !== "string") return false;
  const match = STRICT_IPV4_PATTERN.exec(host);
  if (!match) return false;

  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);

  if (
    a < 0 ||
    a > 255 ||
    b < 0 ||
    b > 255 ||
    c < 0 ||
    c > 255 ||
    d < 0 ||
    d > 255
  ) {
    return false;
  }

  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 127 && b === 0 && c === 0 && d === 1) return true;

  return false;
}

export function isValidPrinterPort(port: number): boolean {
  return Number.isSafeInteger(port) && port >= 1 && port <= 65535;
}

export const PaperWidthSchema = z.enum(["58mm", "80mm"]);
export const NetworkPrinterCutModeSchema = z.enum(["partial", "full", "none"]);
export const EscPosCodepageSchema = z.enum(["cp850", "wpc1252"]);

export const ReceiptLogoRasterSchema = z
  .object({
    widthBytes: z.number().int().min(1).max(48),
    height: z.number().int().min(1).max(192),
    dataBase64: z.string().min(1),
  })
  .strict()
  .refine((value) => validateMonochromeRaster(value), {
    message: "El mapa monocromático del logotipo es inválido.",
  });

export const ReceiptSettingsPatchShape = {
  businessName: z
    .string()
    .trim()
    .max(80, { message: "El nombre del negocio no puede exceder 80 caracteres." })
    .optional(),
  businessAddress: z
    .string()
    .trim()
    .max(200, { message: "La dirección no puede exceder 200 caracteres." })
    .optional(),
  businessPhone: z
    .string()
    .trim()
    .max(30, { message: "El teléfono no puede exceder 30 caracteres." })
    .optional(),
  receiptFooter: z
    .string()
    .trim()
    .max(200, { message: "El pie de ticket no puede exceder 200 caracteres." })
    .optional(),
  receiptPaperWidth: PaperWidthSchema.optional(),
  receiptShowLogo: z.boolean().optional(),
  receiptLogoDataUrl: z
    .string()
    .refine((v) => v === "" || validatePngDataUrl(v).valid, {
      message: "El logotipo debe ser una imagen PNG válida de máximo 384×192 px y 64 KB.",
    })
    .optional(),
  receiptLogoRaster: ReceiptLogoRasterSchema.nullable().optional(),
  networkPrinterEnabled: z.boolean().optional(),
  networkPrinterHost: z
    .string()
    .trim()
    .refine((v) => v === "" || isAllowedLanPrinterHost(v), {
      message: "Ingresa una dirección IPv4 local válida (ej. 192.168.1.50).",
    })
    .optional(),
  networkPrinterPort: z
    .number()
    .int()
    .min(1, { message: "El puerto debe estar entre 1 y 65535." })
    .max(65535, { message: "El puerto debe estar entre 1 y 65535." })
    .optional(),
  networkPrinterCutMode: NetworkPrinterCutModeSchema.optional(),
  networkPrinterOpenDrawerOnCash: z.boolean().optional(),
  networkPrinterCodepage: EscPosCodepageSchema.optional(),
};

export const ReceiptSettingsPatchSchema = z
  .object(ReceiptSettingsPatchShape)
  .strict();

export const PrintNetworkReceiptInputSchema = z
  .object({
    kind: z.enum(["PRE_CHECK", "RECEIPT"]),
    saleIds: z
      .array(z.number().int().positive().max(2_147_483_647))
      .min(1)
      .max(200),
    accountLabel: z.string().trim().min(1).max(100),
    terminalName: z.string().trim().max(80).optional(),
    cashReceivedCents: z.number().int().nonnegative().safe().nullable().optional(),
    paperWidthOverride: PaperWidthSchema.optional(),
    // Reprints default to false. Only the initial checkout print requests a kick.
    openCashDrawer: z.boolean().optional().default(false),
  })
  .strict();
