/** The QR code in a picture of the page, read as a phone's camera would. */
import jsQR from "jsqr";
import { PNG } from "pngjs";

/** What the QR code in this PNG says, or nothing when there is none it can read. */
export function readQr(png: Buffer): string | undefined {
  const { width, height, data } = PNG.sync.read(png);
  return jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height, { inversionAttempts: "attemptBoth" })?.data || undefined;
}
