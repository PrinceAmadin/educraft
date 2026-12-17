/**
 * The editor's safety copy in this browser (IndexedDB), written every few seconds while someone edits, so a
 * power cut or a lost connection loses nothing. Cleared once the work is saved to HQ. Browser only.
 */
export interface LocalCopy {
  bytes: Uint8Array;
  savedAt: number;
  baseVersionId: string;
}

const DB = "educraft-editor";
const STORE = "copies";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = act(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export const localCopyKey = (userId: string, deliverableId: string) => `${userId}:${deliverableId}`;

export async function readLocalCopy(key: string): Promise<LocalCopy | null> {
  try {
    return (await run<LocalCopy | undefined>("readonly", (s) => s.get(key))) ?? null;
  } catch {
    return null;
  }
}

export async function writeLocalCopy(key: string, copy: LocalCopy): Promise<boolean> {
  try {
    await run("readwrite", (s) => s.put(copy, key));
    return true;
  } catch {
    return false;
  }
}

export async function clearLocalCopy(key: string): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(key));
  } catch {
    // nothing kept, nothing to clear
  }
}
