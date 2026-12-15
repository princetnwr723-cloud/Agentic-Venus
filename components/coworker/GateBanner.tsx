"use client";

import { useEffect, useState } from "react";
import { Plug } from "lucide-react";
import { toolLabel } from "@/lib/coworker-gate";

/** Shown above a chat whose coworker is trained on apps that are not connected yet. The server refuses to run the coworker
 *  until they are (lib/coworker-gate-server.ts); this banner just says what is missing and opens Connectors. */
export default function GateBanner({ uid, chatId, name, refreshKey, onConnect }: { uid: string; chatId: string; name: string; refreshKey?: unknown; onConnect: () => void }) {
  const [missing, setMissing] = useState<string[]>([]);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const r = await fetch("/api/coworker", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uid, chatId }) });
        const d = await r.json();
        if (!alive) return;
        const m: string[] = Array.isArray(d?.missing) ? d.missing : [];
        setMissing(m);
        if (m.length) timer = setTimeout(check, 8000); // keep looking until the person has connected them
      } catch { if (alive) timer = setTimeout(check, 15000); }
    };
    void check();
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [uid, chatId, refreshKey]);

  if (!missing.length) return null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-ink">
      <Plug size={18} className="shrink-0 text-amber-300" />
      <span className="min-w-0 flex-1">
        <b>{name}</b> is trained on {missing.map(toolLabel).join(", ")} and starts working once {missing.length > 1 ? "they are" : "it is"} connected.
      </span>
      <button type="button" onClick={onConnect} className="rounded-full bg-white px-4 py-1.5 text-sm font-medium text-bg hover:opacity-90">Connect apps</button>
    </div>
  );
}
