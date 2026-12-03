import { businessDateTimeLabel } from "@/lib/analytics";
import { formatCurrencyCents } from "@/lib/scaled-values";
import { decodeBase64Bytes, validateMonochromeRaster } from "./logo";
import {
  PAPER_COLUMNS,
  PRE_RECEIPT_HEADING,
  type EscPosCodepage,
  type NetworkPrinterCutMode,
  type ReceiptDocument,
  type ReceiptLogoRaster,
} from "./types";

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CP850_MAP: Record<string, number> = {
  "á": 0xa0,
  "é": 0x82,
  "í": 0xa1,
  "ó": 0xa2,
  "ú": 0xa3,
  "Á": 0xb5,
  "É": 0x90,
  "Í": 0xd6,
  "Ó": 0xe0,
  "Ú": 0xe9,
  "ñ": 0xa4,
  "Ñ": 0xa5,
  "ü": 0x81,
  "Ü": 0x9a,
  "¿": 0xa8,
  "¡": 0xad,
  "°": 0xf8,
  "¢": 0xbd,
  "·": 0xfa,
};

const WPC1252_MAP: Record<string, number> = {
  "á": 0xe1,
  "é": 0xe9,
  "í": 0xed,
  "ó": 0xf3,
  "ú": 0xfa,
  "Á": 0xc1,
  "É": 0xc9,
  "Í": 0xcd,
  "Ó": 0xd3,
  "Ú": 0xda,
  "ñ": 0xf1,
  "Ñ": 0xd1,
  "ü": 0xfc,
  "Ü": 0xdc,
  "¿": 0xbf,
  "¡": 0xa1,
  "°": 0xb0,
  "¢": 0xa2,
  "·": 0xb7,
};

/**
 * Strips all ASCII control bytes (`0x00-0x1F`, `0x7F`) so user-supplied text
 * can never inject raw ESC/POS commands into the printer stream.
 */
export function sanitizeEscPosText(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\x00-\x1f\x7f]/g, "")
    .trim();
}

export function encodeTextWithCodepage(
  text: string,
  codepage: EscPosCodepage,
): number[] {
  const clean = sanitizeEscPosText(text);
  const map = codepage === "wpc1252" ? WPC1252_MAP : CP850_MAP;
  const fallback = clean.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const bytes: number[] = [];

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) {
      bytes.push(code);
    } else if (Object.hasOwn(map, ch)) {
      bytes.push(map[ch]);
    } else {
      const ascii = fallback[i] ?? "?";
      const asciiCode = ascii.charCodeAt(0);
      bytes.push(asciiCode >= 0x20 && asciiCode <= 0x7e ? asciiCode : 0x3f);
    }
  }
  return bytes;
}

export function encodeRasterLogoEscPos(raster: ReceiptLogoRaster): number[] {
  if (!validateMonochromeRaster(raster)) return [];
  const raw = decodeBase64Bytes(raster.dataBase64);
  if (!raw) return [];

  const xL = raster.widthBytes & 0xff;
  const xH = (raster.widthBytes >> 8) & 0xff;
  const yL = raster.height & 0xff;
  const yH = (raster.height >> 8) & 0xff;

  const bytes: number[] = [
    ESC, 0x61, 0x01, // Center alignment
    GS, 0x76, 0x30, 0x00, // GS v 0 normal density
    xL, xH, yL, yH,
  ];
  for (let i = 0; i < raw.length; i++) {
    bytes.push(raw[i]);
  }
  bytes.push(LF);
  return bytes;
}

function wrapLine(text: string, maxCols: number): string[] {
  const clean = sanitizeEscPosText(text);
  if (!clean) return [];
  if (maxCols < 1) return [clean];

  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (word.length > maxCols) {
      if (current) {
        lines.push(current);
        current = "";
      }
      for (let i = 0; i < word.length; i += maxCols) {
        lines.push(word.slice(i, i + maxCols));
      }
      continue;
    }

    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCols) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatLeftRight(left: string, right: string, cols: number): string[] {
  const cleanRight = sanitizeEscPosText(right);
  const cleanLeft = sanitizeEscPosText(left);
  const maxFirstLineLeft = cols - cleanRight.length - 1;

  if (maxFirstLineLeft < 4) {
    const wrapped = wrapLine(cleanLeft, cols);
    return [...wrapped, cleanRight.padStart(cols, " ")];
  }

  const lines = wrapLine(cleanLeft, maxFirstLineLeft);
  if (lines.length === 0) {
    return [cleanRight.padStart(cols, " ")];
  }

  const first = lines[0];
  const pad = Math.max(1, cols - first.length - cleanRight.length);
  const result = [`${first}${" ".repeat(pad)}${cleanRight}`];
  for (let i = 1; i < lines.length; i++) {
    result.push(lines[i]);
  }
  return result;
}

export interface EncodeReceiptEscPosOptions {
  cutMode: NetworkPrinterCutMode;
  openDrawerOnCash: boolean;
  codepage: EscPosCodepage;
  logoRaster?: ReceiptLogoRaster | null;
}

export function encodeReceiptEscPos(
  doc: ReceiptDocument,
  options: EncodeReceiptEscPosOptions,
): Uint8Array {
  const cols = PAPER_COLUMNS[doc.business.paperWidth];
  const out: number[] = [];

  const pushBytes = (...bytes: number[]) => {
    for (const b of bytes) out.push(b);
  };
  const pushLine = (text: string) => {
    const encoded = encodeTextWithCodepage(text, options.codepage);
    for (const b of encoded) out.push(b);
    out.push(LF);
  };
  const setAlign = (align: 0 | 1 | 2) => pushBytes(ESC, 0x61, align);
  const setBold = (on: boolean) => pushBytes(ESC, 0x45, on ? 1 : 0);
  const setDoubleSize = (on: boolean) => pushBytes(GS, 0x21, on ? 0x11 : 0x00);

  // Initialize printer & set Spanish-compatible codepage
  pushBytes(ESC, 0x40);
  pushBytes(ESC, 0x74, options.codepage === "wpc1252" ? 16 : 2);

  // Optional centered raster logo
  if (doc.business.showLogo && options.logoRaster && validateMonochromeRaster(options.logoRaster)) {
    const logoBytes = encodeRasterLogoEscPos(options.logoRaster);
    for (const b of logoBytes) out.push(b);
  }

  // Header
  setAlign(1);
  setBold(true);
  setDoubleSize(true);
  const titleLines = wrapLine(
    doc.business.businessName || "Comal Core",
    Math.max(8, Math.floor(cols / 2)),
  );
  for (const line of titleLines) pushLine(line);
  setDoubleSize(false);
  setBold(false);

  if (doc.business.businessAddress) {
    for (const rawLine of doc.business.businessAddress.split(/\r?\n/)) {
      for (const wrapped of wrapLine(rawLine, cols)) {
        pushLine(wrapped);
      }
    }
  }
  if (doc.business.businessPhone) {
    pushLine(`Tel: ${doc.business.businessPhone}`);
  }

  if (doc.kind === "PRE_CHECK") {
    out.push(LF);
    setBold(true);
    for (const line of wrapLine(PRE_RECEIPT_HEADING, cols)) pushLine(line);
    setBold(false);
    pushLine("No es comprobante de pago");
  }

  // Metadata
  setAlign(0);
  pushLine("-".repeat(cols));
  const reference = doc.folio ? `Folio: ${doc.folio}` : `Referencia de cuenta: ${doc.accountReference}`;
  for (const line of wrapLine(reference, cols)) pushLine(line);
  pushLine(`Fecha: ${businessDateTimeLabel(doc.issuedAt)}`);
  for (const line of wrapLine(`Cuenta: ${doc.accountLabel}`, cols)) {
    pushLine(line);
  }
  if (doc.operatorName) {
    for (const line of wrapLine(`Atendio: ${doc.operatorName}`, cols)) {
      pushLine(line);
    }
  }
  if (doc.terminalName) {
    for (const line of wrapLine(`Terminal: ${doc.terminalName}`, cols)) {
      pushLine(line);
    }
  }
  pushLine("-".repeat(cols));

  // Items
  for (const item of doc.items) {
    const label = `${item.quantity}x ${item.name}`;
    const price = formatCurrencyCents(item.subtotalCents);
    for (const row of formatLeftRight(label, price, cols)) {
      pushLine(row);
    }
    if (item.quantity > 1) {
      pushLine(`  ${formatCurrencyCents(item.unitPriceCents)} c/u`);
    }
  }

  pushLine("-".repeat(cols));

  // Total & payment details
  setBold(true);
  for (const row of formatLeftRight("TOTAL", formatCurrencyCents(doc.totalCents), cols)) {
    pushLine(row);
  }
  setBold(false);

  if (doc.kind === "RECEIPT" && doc.paymentMethod) {
    const methodLabel =
      doc.paymentMethod === "CASH" ? "Efectivo" : "Transferencia";
    for (const row of formatLeftRight("Metodo de pago", methodLabel, cols)) {
      pushLine(row);
    }
    if (doc.paymentMethod === "CASH" && doc.cashReceivedCents != null) {
      for (const row of formatLeftRight(
        "Recibido",
        formatCurrencyCents(doc.cashReceivedCents),
        cols,
      )) {
        pushLine(row);
      }
      if (doc.changeCents != null) {
        for (const row of formatLeftRight(
          "Cambio",
          formatCurrencyCents(doc.changeCents),
          cols,
        )) {
          pushLine(row);
        }
      }
    }
  }

  // Footer
  if (doc.business.receiptFooter) {
    out.push(LF);
    setAlign(1);
    for (const rawLine of doc.business.receiptFooter.split(/\r?\n/)) {
      for (const wrapped of wrapLine(rawLine, cols)) {
        pushLine(wrapped);
      }
    }
    setAlign(0);
  }

  // Feed before cut
  pushBytes(LF, LF, LF, LF);

  if (options.cutMode === "partial") {
    pushBytes(GS, 0x56, 0x42, 0x00);
  } else if (options.cutMode === "full") {
    pushBytes(GS, 0x56, 0x00);
  }

  // Kick cash drawer ONLY on settled CASH receipts
  if (
    options.openDrawerOnCash &&
    doc.kind === "RECEIPT" &&
    doc.paymentMethod === "CASH"
  ) {
    pushBytes(ESC, 0x70, 0x00, 0x19, 0xfa);
  }

  return new Uint8Array(out);
}
