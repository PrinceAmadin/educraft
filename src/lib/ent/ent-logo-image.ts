/**
 * The school logo on an ENT report's cover, the pure part: what a logo file is, and how large it
 * is drawn. The founder's samples put the logo first on the cover, centred, about 1.7 inches across
 * (1,554,480 EMU in the AgroRoute sample).
 */

export interface EntLogo {
  data: Uint8Array;
  type: "png" | "jpg";
  /** Pixel size of the file, read from its header. */
  width: number;
  height: number;
  /** Where it came from: uploaded on the order, or the school's built-in logo. */
  source: "upload" | "built-in";
  label: string;
}

/** The longest side on the cover, in the 96-dpi pixels docx's ImageRun takes: 1.7 inches. */
export const ENT_LOGO_MAX_PX = 163;
export const ENT_LOGO_MAX_BYTES = 3 * 1024 * 1024;

/** A PNG or JPEG's type and pixel size from its header; null for anything else or a broken file. */
export function imageInfo(bytes: Uint8Array): { type: "png" | "jpg"; width: number; height: number } | null {
  const b = bytes;
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    return width > 0 && height > 0 ? { type: "png", width, height } : null;
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1];
      // Start-of-frame markers carry the size (SOF0-SOF15 bar DHT C4, JPG C8 and DAC CC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        const height = (b[i + 5] << 8) | b[i + 6];
        const width = (b[i + 7] << 8) | b[i + 8];
        return width > 0 && height > 0 ? { type: "jpg", width, height } : null;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      i += 2 + ((b[i + 2] << 8) | b[i + 3]);
    }
  }
  return null;
}

/** The drawn size: the longest side at 1.7 inches, the shape kept. */
export function logoBox(width: number, height: number): { width: number; height: number } {
  const scale = ENT_LOGO_MAX_PX / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
