export type PaperWidth = "58mm" | "80mm";
export type ReceiptPrintMode = "browser" | "network";
export type NetworkPrinterCutMode = "partial" | "full" | "none";
export type EscPosCodepage = "cp850" | "wpc1252";
export type ReceiptDocumentKind = "PRE_CHECK" | "RECEIPT";
export const PRE_RECEIPT_HEADING = "PRE-RECIBO · CUENTA PENDIENTE DE PAGO";

export interface ReceiptLogoRaster {
  widthBytes: number;
  height: number;
  dataBase64: string;
}

export interface ReceiptBusinessInfo {
  businessName: string;
  businessAddress: string;
  businessPhone: string;
  receiptFooter: string;
  paperWidth: PaperWidth;
  logoDataUrl: string;
  showLogo: boolean;
}

export interface PosReceiptConfig extends ReceiptBusinessInfo {
  networkPrinterConfigured: boolean;
}

export interface NetworkPrinterSettings {
  enabled: boolean;
  host: string;
  port: number;
  cutMode: NetworkPrinterCutMode;
  openDrawerOnCash: boolean;
  codepage: EscPosCodepage;
}

export interface ReceiptLineItem {
  productId: number;
  name: string;
  quantity: number;
  unitPriceCents: number;
  subtotalCents: number;
}

export interface ReceiptDocument {
  kind: ReceiptDocumentKind;
  folio: string | null;
  accountReference: string;
  saleIds: number[];
  jornadaId: number | null;
  accountLabel: string;
  issuedAt: string;
  operatorName: string | null;
  terminalName: string | null;
  items: ReceiptLineItem[];
  totalCents: number;
  paymentMethod?: "CASH" | "TRANSFER";
  cashReceivedCents?: number | null;
  changeCents?: number | null;
  business: ReceiptBusinessInfo;
}

/** Setting keys stored in PostgreSQL `setting` table (each <= 60 chars). */
export const RECEIPT_SETTING_KEYS = {
  BUSINESS_NAME: "BUSINESS_NAME",
  BUSINESS_ADDRESS: "BUSINESS_ADDRESS",
  BUSINESS_PHONE: "BUSINESS_PHONE",
  RECEIPT_FOOTER: "RECEIPT_FOOTER",
  RECEIPT_PAPER_WIDTH: "RECEIPT_PAPER_WIDTH",
  RECEIPT_LOGO_DATA_URL: "RECEIPT_LOGO_DATA_URL",
  RECEIPT_LOGO_RASTER: "RECEIPT_LOGO_RASTER",
  RECEIPT_SHOW_LOGO: "RECEIPT_SHOW_LOGO",
  PRINTER_NETWORK_ENABLED: "PRINTER_NETWORK_ENABLED",
  PRINTER_NETWORK_HOST: "PRINTER_NETWORK_HOST",
  PRINTER_NETWORK_PORT: "PRINTER_NETWORK_PORT",
  PRINTER_NETWORK_CUT: "PRINTER_NETWORK_CUT",
  PRINTER_NETWORK_DRAWER_ON_CASH: "PRINTER_NETWORK_DRAWER_ON_CASH",
  PRINTER_NETWORK_CODEPAGE: "PRINTER_NETWORK_CODEPAGE",
} as const;

export const DEFAULT_RECEIPT_BUSINESS_INFO: ReceiptBusinessInfo = {
  businessName: "",
  businessAddress: "",
  businessPhone: "",
  receiptFooter: "",
  paperWidth: "80mm",
  logoDataUrl: "",
  showLogo: true,
};

export const DEFAULT_POS_RECEIPT_CONFIG: PosReceiptConfig = {
  ...DEFAULT_RECEIPT_BUSINESS_INFO,
  networkPrinterConfigured: false,
};

export const DEFAULT_NETWORK_PRINTER_SETTINGS: NetworkPrinterSettings = {
  enabled: false,
  host: "",
  port: 9100,
  cutMode: "partial",
  openDrawerOnCash: false,
  codepage: "cp850",
};

export const PAPER_COLUMNS: Record<PaperWidth, number> = {
  "58mm": 32,
  "80mm": 48,
};
