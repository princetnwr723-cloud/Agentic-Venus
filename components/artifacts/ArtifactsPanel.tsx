"use client";
// "Artifacts" in the chat header: everything made in this chat, in one list. Tap one to open it.
import { useState } from "react";
import { X } from "lucide-react";
import ArtifactViewer from "@/components/artifacts/ArtifactViewer";
import KindIcon from "@/components/artifacts/KindIcon";
import { KIND_LABEL, type Artifact } from "@/lib/artifacts";
import { useChatArtifacts, versionsOf } from "@/lib/artifacts-client";

export default function ArtifactsPanel({ open, onClose, chatId }: { open: boolean; onClose: () => void; chatId: string | null }) {
  const chat = chatId ?? "chat";
  const list = useChatArtifacts(chat);
  const [sel, setSel] = useState<Artifact | null>(null);
  if (!open) return null;
  if (sel) {
    const vs = versionsOf(chat, sel.id);
    return <ArtifactViewer versions={vs.length ? vs : [sel]} start={Math.max(0, vs.length - 1)} chatId={chatId} ns={`${chat}:${sel.id}`} onClose={() => setSel(null)} />;
  }
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-line bg-bg shadow-2xl sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <div><div className="text-[15px] font-semibold text-ink">Artifacts</div><div className="text-[11.5px] text-faint">Everything made in this chat</div></div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-2 text-muted hover:bg-panel2 hover:text-ink"><X size={18} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-2">
          {list.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-muted">Nothing here yet. Ask for a website, an app, a presentation, a video or a document and it appears here.</div>
          ) : list.map((a) => (
            <button key={a.id} type="button" onClick={() => setSel(a)} className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-panel2">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-panel2"><KindIcon kind={a.kind} size={18} /></div>
              <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium text-ink">{a.title}</div><div className="text-[11.5px] text-faint">{KIND_LABEL[a.kind]}{versionsOf(chat, a.id).length > 1 ? ` · ${versionsOf(chat, a.id).length} versions` : ""}</div></div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
