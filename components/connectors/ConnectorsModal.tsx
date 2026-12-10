"use client";

import { useEffect } from "react";
import { X } from "lucide-react";
import ComposioHub from "./ComposioHub";

/** The Connectors window inside a chat: apps for THIS coworker, or shared with every chat. */
export default function ConnectorsModal({
  open, onClose, chatName, chatId, getToken, onChanged,
}: {
  open: boolean;
  onClose: () => void;
  chatName: string;
  chatId: string;
  getToken: () => Promise<string>;
  onChanged?: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 dock-root flex bg-black/55 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Connectors" className="m-auto flex h-full w-full max-w-5xl flex-col overflow-hidden bg-bg sm:h-[92vh] sm:rounded-xl2 sm:border sm:border-line" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold leading-tight text-ink">Connectors</h2>
            <p className="mt-0.5 text-sm text-muted">Apps {chatName} can work in. Share an app with all chats from its panel.</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-full p-1.5 text-muted hover:bg-panel2 hover:text-ink"><X size={20} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          <ComposioHub mode="chat" chatId={chatId} chatName={chatName} getToken={getToken} onChanged={onChanged} />
        </div>
      </div>
    </div>
  );
}
