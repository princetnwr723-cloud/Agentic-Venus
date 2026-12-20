/** One small POST helper for the PC panel's routes (the secure fetch adds the sign-in token). */
export async function pcPost<T = any>(url: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string })?.error || "Something went wrong.");
  return data as T;
}

export const kb = (n: number) => (n > 1_000_000 ? (n / 1_000_000).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1000)) + " KB");

export function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " h ago";
  return Math.round(s / 86400) + " d ago";
}

/* ---- File transfer limits + chunking (keep in sync with app/api/e2b/fs and app/api/e2b/files) ---- */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_PREVIEW_BYTES = 4 * 1024 * 1024;
export const CHUNK_BYTES = 2 * 1024 * 1024;

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", svg: "image/svg+xml", pdf: "application/pdf",
};
export const mimeFor = (name: string): string => MIME[String(name).split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
export const previewKindFor = (name: string): "image" | "pdf" | null => {
  const mime = mimeFor(name);
  return mime.startsWith("image/") ? "image" : mime === "application/pdf" ? "pdf" : null;
};

/** The [offset, length] slices a file of `size` bytes is sent/received in. An empty file is one empty slice. */
export function chunkPlan(size: number, chunkBytes: number = CHUNK_BYTES): Array<{ offset: number; length: number }> {
  const total = Math.max(0, Math.floor(size) || 0);
  if (total === 0) return [{ offset: 0, length: 0 }];
  const plan: Array<{ offset: number; length: number }> = [];
  for (let offset = 0; offset < total; offset += chunkBytes) plan.push({ offset, length: Math.min(chunkBytes, total - offset) });
  return plan;
}

export const progressPercent = (done: number, total: number): number =>
  total <= 0 ? 100 : Math.min(100, Math.max(0, Math.round((done / total) * 100)));

export function base64ToBytes(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 32_768) bin += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return btoa(bin);
}

export function saveBlob(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export async function downloadBase64(name: string, b64: string) {
  saveBlob(name, new Blob([base64ToBytes(b64) as BlobPart]));
}

export function fileToBase64(file: File): Promise<string> {
  return blobToBase64(file);
}

/** Uploads `file` in CHUNK_BYTES slices; `send` posts one slice (offset/total/data/final) to the route. */
export async function uploadFileInChunks(
  file: Blob,
  send: (chunk: { offset: number; total: number; data: string; final: boolean }) => Promise<unknown>,
  onProgress?: (percent: number) => void,
  retryDelayMs = 400,
): Promise<void> {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("Files up to 25 MB can be uploaded here.");
  const plan = chunkPlan(file.size);
  for (const { offset, length } of plan) {
    const data = await blobToBase64(file.slice(offset, offset + length));
    // A network drop used to kill the whole upload (and restarting meant re-sending
    // everything). The server recognises a re-sent chunk, so retrying one chunk is safe.
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await send({ offset, total: file.size, data, final: offset + length >= file.size });
        lastErr = undefined;
        break;
      } catch (e) {
        lastErr = e;
        if (attempt < 2 && retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
      }
    }
    if (lastErr) throw lastErr;
    onProgress?.(progressPercent(offset + length, file.size));
  }
}

/** Downloads `size` bytes in CHUNK_BYTES slices; `fetchChunk` returns one slice as base64. */
export async function downloadInChunks(
  size: number,
  fetchChunk: (offset: number, length: number) => Promise<string | { data?: string; size?: number }>,
  onProgress?: (percent: number) => void,
): Promise<Blob> {
  if (size > MAX_DOWNLOAD_BYTES) throw new Error("This file is bigger than 50 MB. Ask the agent to upload it to a link instead.");
  const parts: BlobPart[] = [];
  for (const { offset, length } of chunkPlan(size)) {
    const got = await fetchChunk(offset, Math.max(1, length));
    // The listed size can be stale: if the file is still being written (agent/download in
    // progress) it grows between listing and downloading, and saving only the old size
    // silently produced a truncated file. The server reports the current size per chunk.
    if (typeof got === "object" && typeof got.size === "number" && got.size !== size) {
      throw new Error("This file changed while downloading. Wait for it to finish, then try again.");
    }
    const bytes = base64ToBytes(typeof got === "string" ? got : String(got.data ?? ""));
    if (bytes.length !== length) throw new Error("The download got out of sync. Try again.");
    parts.push(bytes as BlobPart);
    onProgress?.(progressPercent(offset + length, size));
  }
  return new Blob(parts);
}
