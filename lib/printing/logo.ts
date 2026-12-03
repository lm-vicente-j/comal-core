import type { ReceiptLogoRaster } from "./types";

export const MAX_LOGO_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_LOGO_WIDTH_PX = 384;
export const MAX_LOGO_HEIGHT_PX = 192;
export const MAX_LOGO_WIDTH_BYTES = 48;
export const MAX_LOGO_PNG_BYTES = 65_536;
export const MAX_LOGO_DATA_URL_LENGTH = 90_000;

export const ALLOWED_LOGO_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const PNG_DATA_URL_PATTERN = /^data:image\/png;base64,([A-Za-z0-9+/]+=*)$/;

function uint32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function pngCrc(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Bounded, complete chunk framing and checksums; pixel decoding is server-side. */
function hasCompletePngChunks(bytes: Uint8Array): boolean {
  let offset = 8;
  let imageData = false;
  let endedImageData = false;
  let palette = false;
  while (offset + 12 <= bytes.length) {
    const length = uint32(bytes, offset);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length) return false;
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (!/^[A-Za-z]{4}$/.test(type) ||
        pngCrc(bytes, offset + 4, end) !== uint32(bytes, end)) return false;
    if (offset === 8) {
      if (type !== "IHDR" || length !== 13) return false;
      const depth = bytes[offset + 16];
      const color = bytes[offset + 17];
      const depths: Record<number, number[]> = {
        0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16],
      };
      if (!depths[color]?.includes(depth) || bytes[offset + 18] !== 0 ||
          bytes[offset + 19] !== 0 || bytes[offset + 20] > 1) return false;
    } else if (type === "IHDR") return false;
    if (type === "PLTE") {
      if (palette || imageData || length === 0 || length > 768 || length % 3 !== 0) return false;
      palette = true;
    } else if (type === "IDAT") {
      if (endedImageData || (bytes[25] === 3 && !palette)) return false;
      imageData = imageData || length > 0;
    } else if (type === "IEND") {
      return length === 0 && imageData && end + 4 === bytes.length;
    } else {
      if (imageData) endedImageData = true;
      if (type !== "IHDR" && type[0] === type[0].toUpperCase()) return false;
    }
    offset = end + 4;
  }
  return false;
}

/** Decodes a strict base64 string into bytes across browser and Node runtimes. */
export function decodeBase64Bytes(base64: string): Uint8Array | null {
  if (typeof base64 !== "string" || base64.length === 0 || base64.length % 4 !== 0) {
    return null;
  }
  if (!BASE64_PATTERN.test(base64)) {
    return null;
  }

  try {
    if (typeof Buffer !== "undefined") {
      const buf = Buffer.from(base64, "base64");
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/** Encodes raw bytes to base64 across browser and Node runtimes. */
export function encodeBase64Bytes(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Validates PNG framing/CRCs within thermal receipt size bounds.
 * The settings action additionally decodes pixels before persisting a logo.
 */
export function validatePngDataUrl(
  dataUrl: string,
): { valid: true; width: number; height: number } | { valid: false; reason: string } {
  if (typeof dataUrl !== "string") {
    return { valid: false, reason: "El logotipo debe ser una cadena válida." };
  }
  if (dataUrl.length > MAX_LOGO_DATA_URL_LENGTH) {
    return { valid: false, reason: "El logotipo excede el tamaño máximo permitido." };
  }

  const match = PNG_DATA_URL_PATTERN.exec(dataUrl);
  if (!match) {
    return { valid: false, reason: "El logotipo debe ser una imagen PNG válida." };
  }

  const bytes = decodeBase64Bytes(match[1]);
  if (!bytes || bytes.length < 24 || bytes.length > MAX_LOGO_PNG_BYTES) {
    return { valid: false, reason: "El archivo PNG del logotipo está dañado o excede 64 KB." };
  }

  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      return { valid: false, reason: "El archivo no tiene una firma PNG válida." };
    }
  }

  // IHDR must be the first chunk right after the 8-byte PNG signature and 4-byte length.
  if (
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    return { valid: false, reason: "El PNG del logotipo no contiene cabecera IHDR válida." };
  }

  const width =
    ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
  const height =
    ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;

  if (width < 1 || width > MAX_LOGO_WIDTH_PX || height < 1 || height > MAX_LOGO_HEIGHT_PX) {
    return {
      valid: false,
      reason: `El logotipo debe medir máximo ${MAX_LOGO_WIDTH_PX}×${MAX_LOGO_HEIGHT_PX} px.`,
    };
  }

  if (!hasCompletePngChunks(bytes)) {
    return { valid: false, reason: "El archivo PNG del logotipo está dañado o incompleto." };
  }

  return { valid: true, width, height };
}

/** Validates a 1-bit monochrome raster payload for ESC/POS `GS v 0`. */
export function validateMonochromeRaster(raster: unknown): raster is ReceiptLogoRaster {
  if (!raster || typeof raster !== "object") return false;
  const candidate = raster as Partial<ReceiptLogoRaster>;
  if (
    typeof candidate.widthBytes !== "number" ||
    !Number.isInteger(candidate.widthBytes) ||
    candidate.widthBytes < 1 ||
    candidate.widthBytes > MAX_LOGO_WIDTH_BYTES
  ) {
    return false;
  }
  if (
    typeof candidate.height !== "number" ||
    !Number.isInteger(candidate.height) ||
    candidate.height < 1 ||
    candidate.height > MAX_LOGO_HEIGHT_PX
  ) {
    return false;
  }
  if (typeof candidate.dataBase64 !== "string") {
    return false;
  }
  const bytes = decodeBase64Bytes(candidate.dataBase64);
  if (!bytes) return false;
  return bytes.length === candidate.widthBytes * candidate.height;
}

export function serializeLogoRaster(raster: ReceiptLogoRaster): string {
  return JSON.stringify({
    widthBytes: raster.widthBytes,
    height: raster.height,
    dataBase64: raster.dataBase64,
  });
}

export function deserializeLogoRaster(
  raw: string | null | undefined,
): ReceiptLogoRaster | null {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return validateMonochromeRaster(parsed)
      ? {
          widthBytes: parsed.widthBytes,
          height: parsed.height,
          dataBase64: parsed.dataBase64,
        }
      : null;
  } catch {
    return null;
  }
}

/**
 * Converts RGBA pixel data into a 1-bit MSB-first monochrome bitmap using
 * white alpha compositing and Floyd-Steinberg dithering for thermal printers.
 */
export function rgbaToMonochromeRaster(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): ReceiptLogoRaster {
  if (!Number.isInteger(width) || width < 1 || width > MAX_LOGO_WIDTH_PX) {
    throw new RangeError(`Invalid logo width: ${width}`);
  }
  if (!Number.isInteger(height) || height < 1 || height > MAX_LOGO_HEIGHT_PX) {
    throw new RangeError(`Invalid logo height: ${height}`);
  }
  if (rgba.length !== width * height * 4) {
    throw new RangeError("RGBA buffer length does not match dimensions");
  }

  const lum = new Float32Array(width * height);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    const alpha = rgba[p + 3] / 255;
    // Composite against white paper so transparent logos render cleanly.
    const r = rgba[p] * alpha + 255 * (1 - alpha);
    const g = rgba[p + 1] * alpha + 255 * (1 - alpha);
    const b = rgba[p + 2] * alpha + 255 * (1 - alpha);
    lum[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  const widthBytes = Math.ceil(width / 8);
  const packed = new Uint8Array(widthBytes * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const oldPixel = lum[idx];
      const newPixel = oldPixel < 128 ? 0 : 255;
      const err = oldPixel - newPixel;

      if (newPixel === 0) {
        const byteIndex = y * widthBytes + (x >> 3);
        packed[byteIndex] |= 0x80 >> (x & 7);
      }

      if (x + 1 < width) lum[idx + 1] += err * (7 / 16);
      if (y + 1 < height) {
        if (x > 0) lum[idx + width - 1] += err * (3 / 16);
        lum[idx + width] += err * (5 / 16);
        if (x + 1 < width) lum[idx + width + 1] += err * (1 / 16);
      }
    }
  }

  return {
    widthBytes,
    height,
    dataBase64: encodeBase64Bytes(packed),
  };
}
