/**
 * Fetching a file from a download route in the browser, shared by Download and View so both go through the
 * same access and payment checks and say the same thing when the server refuses. Client side only.
 */
export interface FetchedFile {
  blob: Blob;
  name: string;
}

/** The server said no, with a message fit to show. */
export class FileRefused extends Error {}

export async function fetchFile(href: string, signal?: AbortSignal, knownName?: string | null): Promise<FetchedFile> {
  let res: Response;
  try {
    res = await fetch(href, { credentials: "same-origin", signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new FileRefused("The file didn't come through. Check your connection and try again.");
  }
  if (!res.ok) throw new FileRefused(await refusalText(res));
  return { blob: await res.blob(), name: fileNameFrom(res.headers.get("content-disposition")) ?? knownName ?? "EduCraft file" };
}

/** Hands a fetched file to the browser as a download, under the name the server gave. */
export function saveFile({ blob, name }: FetchedFile): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function refusalText(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  try {
    const data = JSON.parse(text) as { error?: unknown };
    if (typeof data.error === "string" && data.error.trim()) return data.error;
  } catch {
    // not JSON
  }
  if (res.status === 401) return "Your session has ended. Sign in again and retry.";
  if (res.status === 403) return "You don't have access to this file.";
  if (res.status === 404) return "This file could not be found. It may have been replaced.";
  if (res.status === 429) return "Too many downloads in a short time. Wait a minute and try again.";
  return "The file could not be prepared. Try again in a moment.";
}

/** filename*=UTF-8''… first (the real name), else filename="…". */
export function fileNameFrom(disposition: string | null): string | null {
  if (!disposition) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disposition);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ""));
    } catch {
      // fall through
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(disposition);
  return plain ? plain[1].trim() : null;
}
