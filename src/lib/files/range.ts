/**
 * A download's Range header (Connect 1.11: video players ask for parts; iPhones need it to play at all).
 * "bytes=0-1023" / "bytes=500-" / "bytes=-500" → inclusive [start, end] inside a file of `size` bytes,
 * or null for anything else (several ranges, garbage, past the end). Pure.
 */
export function parseRange(header: string | null, size: number): [number, number] | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? "");
  if (!m || (!m[1] && !m[2]) || size <= 0) return null;
  let start: number;
  let end: number;
  if (!m[1]) {
    const suffix = Number(m[2]);
    if (suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  return start <= end && start < size ? [start, end] : null;
}
