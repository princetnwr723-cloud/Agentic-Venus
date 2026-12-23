"use client";

// Last-resort boundary (the root layout itself crashed). Self-contained styles,
// calm English only, one recovery button. The raw error is never rendered.
import { useEffect } from "react";

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => { console.error("[app] global error", error); }, [error]);
  const fix = () => {
    try {
      for (const key of Object.keys(localStorage)) {
        if (/^av:(chats-cache|chat-cache|draft-cache|repair)/.test(key)) localStorage.removeItem(key);
      }
    } catch { /* storage blocked */ }
    try { sessionStorage.clear(); } catch { /* storage blocked */ }
    window.location.reload();
  };
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#101014", color: "#f2f2f5", display: "grid", placeItems: "center", minHeight: "100vh" }}>
        <div style={{ maxWidth: 360, padding: 24, textAlign: "center" }}>
          <p style={{ fontSize: 16, fontWeight: 600 }}>AgenticVenus hit a problem.</p>
          <p style={{ fontSize: 13, opacity: 0.75 }}>Your chats and work are safe. Press the button and I will clear the temporary data and reopen it.</p>
          <button type="button" onClick={fix} style={{ marginTop: 12, border: 0, borderRadius: 999, padding: "8px 20px", fontSize: 14, fontWeight: 600, background: "#e8c15a", color: "#000", cursor: "pointer" }}>
            Fix it
          </button>
        </div>
      </body>
    </html>
  );
}
