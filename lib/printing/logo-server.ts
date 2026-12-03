import sharp from "sharp";
import { MAX_LOGO_HEIGHT_PX, MAX_LOGO_WIDTH_PX, validatePngDataUrl, rgbaToMonochromeRaster } from "./logo";
import type { ReceiptLogoRaster } from "./types";

/** Decode the whole image, not just its metadata, before accepting stored pixels. */
export async function canDecodeReceiptPng(dataUrl: string): Promise<boolean> {
  return await decodeReceiptPngRaster(dataUrl) !== null;
}

export async function decodeReceiptPngRaster(dataUrl: string): Promise<ReceiptLogoRaster | null> {
  if (!validatePngDataUrl(dataUrl).valid) return null;
  try {
    const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
    const { data, info } = await sharp(bytes, {
      limitInputPixels: MAX_LOGO_WIDTH_PX * MAX_LOGO_HEIGHT_PX,
      failOn: "warning",
    }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return rgbaToMonochromeRaster(data, info.width, info.height);
  } catch {
    return null;
  }
}
