import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const pngSize=(p)=>{const b=fs.readFileSync(p);assert.equal(b.toString("ascii",1,4),"PNG",p);return [b.readUInt32BE(16),b.readUInt32BE(20)];};
test("new logo assets exist at right sizes",()=>{
  assert.deepEqual(pngSize("public/logo.png"),[256,256]);
  assert.deepEqual(pngSize("app/icon.png"),[512,512]);
  assert.deepEqual(pngSize("app/apple-icon.png"),[180,180]);
  assert.deepEqual(pngSize("public/icon-192.png"),[192,192]);
  assert.deepEqual(pngSize("public/icon-maskable-512.png"),[512,512]);
  assert.deepEqual(pngSize("public/og-image.png"),[1200,630]);
  assert.deepEqual(pngSize("desktop/build/icon.png"),[1024,1024]);
  assert.deepEqual(pngSize("mobile/assets/icon.png"),[1024,1024]);
});
test("manifest + OG point at new logo assets",()=>{
  assert.match(fs.readFileSync("app/manifest.ts","utf8"),/icon-maskable-512/);
  assert.match(fs.readFileSync("app/layout.tsx","utf8"),/og-image\.png/);
});
