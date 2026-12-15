// Serves a product picture for the shopping cards. The address is signed by the server (lib/tools/shop.ts signImage),
// so only pictures that a shop.* tool itself found can be loaded here: this is not an open proxy.
import { NextResponse } from "next/server";
import { fetchPicture, verifyImage } from "@/lib/tools/shop";

export const runtime = "nodejs";
export const maxDuration = 20;

const HEAD = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Cross-Origin-Resource-Policy": "same-origin",
};

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const url = verifyImage(String(q.get("u") ?? ""), String(q.get("s") ?? ""));
  if (!url) return new NextResponse("Not found", { status: 404, headers: HEAD });
  try {
    const pic = await fetchPicture(url);
    if (!pic) return new NextResponse("Not found", { status: 404, headers: HEAD });
    return new NextResponse(new Uint8Array(pic.bytes), {
      status: 200,
      headers: { ...HEAD, "Content-Type": pic.type, "Cache-Control": "public, max-age=86400, s-maxage=86400, immutable" },
    });
  } catch {
    return new NextResponse("Not found", { status: 404, headers: HEAD });
  }
}
