import { beforeAll, describe, expect, it } from "vitest";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { validatePngDataUrl } from "@/lib/printing/logo";
import { canDecodeReceiptPng } from "@/lib/printing/logo-server";

const url = (bytes: Buffer) => `data:image/png;base64,${bytes.toString("base64")}`;
let png: Buffer;
beforeAll(async () => {
    png = await sharp({ create: { width: 8, height: 8, channels: 4, background: "white" } }).png().toBuffer();
});

describe("receipt PNG validation", () => {
    it("accepts a fully decodable PNG, including in the browser validator", async () => {
        expect(validatePngDataUrl(url(png))).toEqual({ valid: true, width: 8, height: 8 });
        expect(await canDecodeReceiptPng(url(png))).toBe(true);
    });

    it("rejects missing IEND, bad CRC and trailing data", () => {
        const badCrc = Buffer.from(png);
        badCrc[29] ^= 1;
        for (const bytes of [png.subarray(0, -12), badCrc, Buffer.concat([png, Buffer.from([0])])]) {
            expect(validatePngDataUrl(url(bytes)).valid).toBe(false);
        }
    });

    it("rejects corrupt compressed pixels even if chunk framing and CRCs are valid", async () => {
        const corrupt = Buffer.from(png);
        for (let offset = 8; offset < corrupt.length;) {
            const length = corrupt.readUInt32BE(offset);
            const end = offset + 8 + length;
            if (corrupt.toString("ascii", offset + 4, offset + 8) === "IDAT") {
                corrupt.fill(0, offset + 8, end);
                corrupt.writeUInt32BE(crc32(corrupt.subarray(offset + 4, end)), end);
            }
            offset = end + 4;
        }
        expect(validatePngDataUrl(url(corrupt)).valid).toBe(true);
        expect(await canDecodeReceiptPng(url(corrupt))).toBe(false);
    });
});
