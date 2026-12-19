import { deflateSync } from "zlib";
import { parseBuddyColor } from "@/lib/notification-core";

export const runtime = "nodejs";

// Buddy avatar as a real PNG (Android large icon / iOS attachment / web icon need raster).
// Drawn pixel by pixel — no image library: soft gradient disc in the buddy's colour,
// white face plate, two eyes and a smile, like the in-app buddy.

const S = 256;
const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const rgb = (hex: string) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

function renderPng(hex: string): Buffer {
  const base = rgb(hex), light = mix(base, [255, 255, 255], 0.45), dark = mix(base, [10, 10, 40], 0.35);
  const raw = Buffer.alloc(S * (S * 4 + 1));
  const cx = S / 2, cy = S / 2;
  for (let y = 0; y < S; y++) {
    const row = y * (S * 4 + 1);
    for (let x = 0; x < S; x++) {
      const o = row + 1 + x * 4;
      const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
      let r = 0, g = 0, b = 0, a = 0;
      if (d <= 124) {
        const t = Math.min(1, Math.max(0, (dx + dy + 248) / 496));
        [r, g, b] = mix(light, dark, t); a = d > 120 ? Math.round(255 * (124 - d) / 4) : 255;
        // white face plate
        const fd = Math.hypot(dx, dy - 6);
        if (fd < 78) { const ft = fd / 78; [r, g, b] = mix([255, 255, 255], mix(base, [255, 255, 255], 0.72), ft); }
        // eyes
        for (const ex of [-30, 30]) if (Math.hypot(dx - ex, dy + 12) < 11) { [r, g, b] = [24, 24, 48]; }
        for (const ex of [-34, 26]) if (Math.hypot(dx - ex, dy + 16) < 3.5) { [r, g, b] = [255, 255, 255]; }
        // smile arc
        const sd = Math.hypot(dx, dy - 18);
        if (Math.abs(sd - 34) < 5 && dy > 18 && Math.abs(dx) < 32) { [r, g, b] = [24, 24, 48]; }
        // cheeks
        for (const ex of [-52, 52]) if (Math.hypot(dx - ex, dy - 14) < 10) { [r, g, b] = mix([r, g, b], [255, 150, 180], 0.55); }
      }
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}

export async function GET(req: Request) {
  const u = new URL(req.url);
  const { hex } = parseBuddyColor(u.searchParams.get("c"));
  const png = renderPng(hex);
  return new Response(new Uint8Array(png), {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "public, max-age=86400, immutable",
    },
  });
}
