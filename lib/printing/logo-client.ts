import {
  ALLOWED_LOGO_MIME_TYPES,
  MAX_LOGO_FILE_BYTES,
  MAX_LOGO_HEIGHT_PX,
  MAX_LOGO_WIDTH_PX,
  decodeBase64Bytes,
  rgbaToMonochromeRaster,
  validatePngDataUrl,
} from "./logo";
import type { ReceiptLogoRaster } from "./types";

async function loadImageSource(
  file: File,
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
      cleanup: () => bitmap.close(),
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("No se pudo leer la imagen."));
      element.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function renderMonochromeToCanvas(
  ctx: CanvasRenderingContext2D,
  raster: ReceiptLogoRaster,
  width: number,
  height: number,
) {
  const packed = decodeBase64Bytes(raster.dataBase64);
  if (!packed) return;
  const imageData = ctx.createImageData(width, height);
  const data = imageData.data;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const byte = packed[y * raster.widthBytes + (x >> 3)];
      const isBlack = (byte & (0x80 >> (x & 7))) !== 0;
      const color = isBlack ? 0 : 255;
      const offset = (y * width + x) * 4;
      data[offset] = color;
      data[offset + 1] = color;
      data[offset + 2] = color;
      data[offset + 3] = 255;
    }
  }
  ctx.putImageData(imageData, 0, 0);
}

/**
 * Validates and downscales a user-selected raster image in the browser,
 * returning a compact PNG data URL for browser printing and a 1-bit monochrome
 * raster bitmap for ESC/POS thermal printers.
 */
export async function processLogoFileForReceipt(
  file: File,
): Promise<{ logoDataUrl: string; logoRaster: ReceiptLogoRaster }> {
  if (
    !ALLOWED_LOGO_MIME_TYPES.includes(
      file.type as (typeof ALLOWED_LOGO_MIME_TYPES)[number],
    )
  ) {
    throw new Error("Formato no compatible. Usa una imagen PNG, JPEG o WebP.");
  }

  if (file.size <= 0 || file.size > MAX_LOGO_FILE_BYTES) {
    throw new Error("La imagen no debe superar 2 MB.");
  }

  const source = await loadImageSource(file);
  try {
    if (source.width < 1 || source.height < 1) {
      throw new Error("La imagen está vacía o dañada.");
    }

    const scale = Math.min(
      1,
      MAX_LOGO_WIDTH_PX / source.width,
      MAX_LOGO_HEIGHT_PX / source.height,
    );
    const rawWidth = Math.max(8, Math.round(source.width * scale));
    const targetWidth = Math.min(
      MAX_LOGO_WIDTH_PX,
      Math.max(8, Math.round(rawWidth / 8) * 8),
    );
    const targetHeight = Math.min(
      MAX_LOGO_HEIGHT_PX,
      Math.max(1, Math.round(source.height * (targetWidth / source.width))),
    );

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("El navegador no pudo procesar el logotipo.");
    }

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    source.draw(ctx, targetWidth, targetHeight);

    const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);
    const logoRaster = rgbaToMonochromeRaster(
      imageData.data,
      targetWidth,
      targetHeight,
    );

    let logoDataUrl = canvas.toDataURL("image/png");
    let check = validatePngDataUrl(logoDataUrl);

    // If the full-color PNG exceeds the 64 KB / data URL limit, compress using
    // the 1-bit dithered monochrome canvas, which produces a much smaller PNG.
    if (!check.valid) {
      renderMonochromeToCanvas(ctx, logoRaster, targetWidth, targetHeight);
      logoDataUrl = canvas.toDataURL("image/png");
      check = validatePngDataUrl(logoDataUrl);
    }

    if (!check.valid) {
      throw new Error(check.reason);
    }

    return { logoDataUrl, logoRaster };
  } finally {
    source.cleanup();
  }
}
