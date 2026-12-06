import { NextResponse } from "next/server";
import { getScreenUrl } from "@/lib/e2b-server";
import { readBody, requestStatus } from "@/lib/request";

export const maxDuration = 60;
export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const { apiKey, sandboxId, agent } = await readBody(req);
    if (!sandboxId) {
      return NextResponse.json({ error: "Missing sandbox id." }, { status: 400 });
    }
    const a = agent && typeof agent === "object" ? (agent as { name?: unknown; hex?: unknown; svg?: unknown }) : null;
    const url = await getScreenUrl(apiKey, sandboxId, a ? { name: String(a.name ?? ""), hex: String(a.hex ?? ""), svg: typeof a.svg === "string" ? a.svg : "" } : undefined);
    return NextResponse.json({ url });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not open the computer's screen.";
    return NextResponse.json({ error: message }, { status: requestStatus(err) });
  }
}
