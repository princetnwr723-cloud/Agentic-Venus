import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CHUNK_BYTES,
  MAX_DOWNLOAD_BYTES,
  MAX_PREVIEW_BYTES,
  MAX_UPLOAD_BYTES,
  chunkPlan,
  downloadInChunks,
  mimeFor,
  previewKindFor,
  progressPercent,
  uploadFileInChunks,
} from "../../components/dashboard/pc/api.ts";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("transfer limits are the P0 sizes", () => {
  assert.equal(MAX_UPLOAD_BYTES, 25 * 1024 * 1024);
  assert.equal(MAX_DOWNLOAD_BYTES, 50 * 1024 * 1024);
  assert.equal(MAX_PREVIEW_BYTES, 4 * 1024 * 1024);
  assert.equal(CHUNK_BYTES, 2 * 1024 * 1024);
  // A 2 MB chunk is ~2.8 MB of base64 JSON, so both routes must raise the body cap above that.
  assert.ok(Math.ceil(CHUNK_BYTES / 3) * 4 < 4 * 1024 * 1024);
});

test("chunkPlan slices exactly, including empty and exact-multiple files", () => {
  assert.deepEqual(chunkPlan(0), [{ offset: 0, length: 0 }]);
  assert.deepEqual(chunkPlan(1, 10), [{ offset: 0, length: 1 }]);
  assert.deepEqual(chunkPlan(20, 10), [
    { offset: 0, length: 10 },
    { offset: 10, length: 10 },
  ]);
  assert.deepEqual(chunkPlan(25, 10), [
    { offset: 0, length: 10 },
    { offset: 10, length: 10 },
    { offset: 20, length: 5 },
  ]);
  const plan = chunkPlan(MAX_UPLOAD_BYTES);
  assert.equal(plan.length, 13);
  assert.equal(plan.reduce((n, c) => n + c.length, 0), MAX_UPLOAD_BYTES);
  assert.ok(plan.every((c) => c.length <= CHUNK_BYTES));
});

test("progressPercent clamps and handles empty files", () => {
  assert.equal(progressPercent(0, 100), 0);
  assert.equal(progressPercent(1, 3), 33);
  assert.equal(progressPercent(100, 100), 100);
  assert.equal(progressPercent(150, 100), 100);
  assert.equal(progressPercent(0, 0), 100);
});

test("mime and preview kinds cover images and PDF only", () => {
  assert.equal(mimeFor("a.PNG"), "image/png");
  assert.equal(mimeFor("photo.jpeg"), "image/jpeg");
  assert.equal(mimeFor("x.jpg"), "image/jpeg");
  assert.equal(mimeFor("x.gif"), "image/gif");
  assert.equal(mimeFor("x.webp"), "image/webp");
  assert.equal(mimeFor("x.svg"), "image/svg+xml");
  assert.equal(mimeFor("doc.pdf"), "application/pdf");
  assert.equal(mimeFor("notes.txt"), "application/octet-stream");
  assert.equal(mimeFor("noext"), "application/octet-stream");
  for (const n of ["a.png", "a.jpg", "a.gif", "a.webp", "a.svg"]) assert.equal(previewKindFor(n), "image", n);
  assert.equal(previewKindFor("a.pdf"), "pdf");
  assert.equal(previewKindFor("a.txt"), null);
});

test("uploadFileInChunks sends ordered slices, final flag and progress", async () => {
  const data = new Uint8Array(CHUNK_BYTES + 5).map((_, i) => i % 251);
  const sent = [];
  const seen = [];
  await uploadFileInChunks(
    new Blob([data]),
    async (chunk) => sent.push(chunk),
    (p) => seen.push(p),
  );
  assert.equal(sent.length, 2);
  assert.deepEqual(sent.map((c) => [c.offset, c.total, c.final]), [
    [0, data.length, false],
    [CHUNK_BYTES, data.length, true],
  ]);
  const joined = Buffer.concat(sent.map((c) => Buffer.from(c.data, "base64")));
  assert.deepEqual(new Uint8Array(joined), data);
  assert.deepEqual(seen, [100, 100].map((_, i) => (i === 0 ? progressPercent(CHUNK_BYTES, data.length) : 100)));

  // Empty file: one empty final chunk so the server still creates it.
  const empty = [];
  await uploadFileInChunks(new Blob([]), async (c) => empty.push(c));
  assert.deepEqual(empty, [{ offset: 0, total: 0, data: "", final: true }]);

  await assert.rejects(
    uploadFileInChunks(new Blob([new Uint8Array(MAX_UPLOAD_BYTES + 1)]), async () => {}),
    /25 MB/,
  );
});

test("downloadInChunks assembles slices and rejects gaps/oversize", async () => {
  const data = new Uint8Array(CHUNK_BYTES + 3).map((_, i) => (i * 7) % 256);
  const seen = [];
  const blob = await downloadInChunks(
    data.length,
    async (offset, length) => Buffer.from(data.subarray(offset, offset + length)).toString("base64"),
    (p) => seen.push(p),
  );
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), data);
  assert.equal(seen.at(-1), 100);

  const empty = await downloadInChunks(0, async () => "");
  assert.equal(empty.size, 0);

  await assert.rejects(downloadInChunks(10, async () => Buffer.from("short").toString("base64")), /out of sync/);
  await assert.rejects(downloadInChunks(MAX_DOWNLOAD_BYTES + 1, async () => ""), /50 MB/);
});

test("routes and tabs expose the P0 actions and UI", () => {
  const fsRoute = read("app/api/e2b/fs/route.ts");
  for (const action of ["search", "rename", "revert", "put-chunk", "get-chunk"]) {
    assert.match(fsRoute, new RegExp(`action === "${action}"`), action);
  }
  assert.match(fsRoute, /MAX_PREVIEW = 4 \* 1024 \* 1024/);
  assert.match(fsRoute, /previewTooBig/);
  assert.match(fsRoute, /deleteUntracked/);
  assert.match(fsRoute, /maxBytes: 4 \* 1024 \* 1024/);
  // Every new action keeps the home-folder guard.
  assert.ok((fsRoute.match(/inside\(abs\(/g) ?? []).length >= 10);

  const filesRoute = read("app/api/e2b/files/route.ts");
  for (const action of ["put-chunk", "get-chunk"]) assert.match(filesRoute, new RegExp(`case "${action}"`), action);
  assert.match(filesRoute, /MAX_PUT = 25 \* 1024 \* 1024/);
  assert.match(filesRoute, /MAX_GET = 50 \* 1024 \* 1024/);

  const filesTab = read("components/dashboard/pc/FilesTab.tsx");
  assert.match(filesTab, /<img/);
  assert.match(filesTab, /<iframe[^>]*application\/pdf/);
  assert.match(filesTab, /Search files by name/);
  assert.match(filesTab, /"rename"/);
  assert.match(filesTab, /transfer\.percent/);

  const changesTab = read("components/dashboard/pc/ChangesTab.tsx");
  assert.match(changesTab, /"revert"/);
  assert.match(changesTab, /window\.confirm/);
  assert.match(changesTab, /deleteUntracked: isNew/);

  const browserTools = read("components/dashboard/BrowserTools.tsx");
  assert.match(browserTools, /"put-chunk"/);
  assert.match(browserTools, /"get-chunk"/);
  assert.match(browserTools, /transfer\.percent/);
  assert.doesNotMatch(browserTools, /3 MB/);

  // Files/Type chips no longer wait for Take control.
  const pcPanel = read("components/dashboard/PcPanel.tsx");
  assert.match(pcPanel, /\{showTools && apiKey && sandboxId && !isLocalView\(src\) && <BrowserTools/);
  assert.doesNotMatch(pcPanel, /takeControl && apiKey && sandboxId && !isLocalView\(src\) && <BrowserTools/);
});
