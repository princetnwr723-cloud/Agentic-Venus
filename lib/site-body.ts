export async function readBoundedJson(req: Request, maxBytes: number): Promise<Record<string, any>> {
  const text = await req.text();
  if (text.length > maxBytes) throw Object.assign(new Error("Request body is too large."), { status: 413 });
  try { const j = JSON.parse(text || "{}"); return j && typeof j === "object" && !Array.isArray(j) ? j : {}; } catch { throw Object.assign(new Error("Invalid JSON."), { status: 400 }); }
}
