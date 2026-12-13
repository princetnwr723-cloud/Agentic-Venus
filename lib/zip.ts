// Minimal ZIP writer (stored, no compression), no dependencies.
const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function makeZip(files: Array<{ path: string; text: string }>): Uint8Array {
  const enc = new TextEncoder(), body: Uint8Array[] = [], dir: Uint8Array[] = [];
  let offset = 0;
  const head = (size: number, fill: (v: DataView) => void) => { const b = new Uint8Array(size); fill(new DataView(b.buffer)); return b; };
  for (const f of files) {
    const name = enc.encode(f.path), data = enc.encode(f.text), sum = crc(data), at = offset;
    const meta = (v: DataView, o: number) => { v.setUint16(o, 0x0800, true); v.setUint16(o + 6, 33, true); v.setUint32(o + 8, sum, true); v.setUint32(o + 12, data.length, true); v.setUint32(o + 16, data.length, true); v.setUint16(o + 20, name.length, true); };
    const local = head(30, (v) => { v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); meta(v, 6); });
    dir.push(head(46, (v) => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); meta(v, 8); v.setUint32(42, at, true); }), name);
    body.push(local, name, data);
    offset += 30 + name.length + data.length;
  }
  const dirSize = dir.reduce((n, b) => n + b.length, 0);
  const end = head(22, (v) => { v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, dirSize, true); v.setUint32(16, offset, true); });
  const all = [...body, ...dir, end];
  const out = new Uint8Array(all.reduce((n, b) => n + b.length, 0));
  let p = 0;
  for (const b of all) { out.set(b, p); p += b.length; }
  return out;
}
