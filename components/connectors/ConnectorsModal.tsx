"use client";

import { useEffect } from "react";
import { ChevronLeft } from "lucide-react";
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
      <div role="dialog" aria-modal="true" aria-label="Connectors" className="cx-sheet m-auto flex h-full w-full max-w-[680px] flex-col overflow-hidden sm:h-[92vh] sm:rounded-[36px] sm:border sm:border-line" onClick={(e) => e.stopPropagation()}>
        <div className="cx-top">
          <button type="button" aria-label="Close" onClick={onClose} className="cx-back press"><ChevronLeft size={30} /></button>
          <div className="min-w-0">
            <h2 className="cx-title">Connectors</h2>
            <p className="-mt-0.5 truncate text-sm text-muted">Apps {chatName} can work in</p>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ComposioHub mode="chat" chatId={chatId} chatName={chatName} getToken={getToken} onChanged={onChanged} />
        </div>
      </div>
    </div>
  );
}
