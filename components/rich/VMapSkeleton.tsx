"use client";

// Shown while a ```vmap / ```vleads block is still arriving: a small radar sweeps and blips appear, so the chat never looks stuck.
import "./vmaps.css";

export default function VMapSkeleton({ kind }: { kind: "map" | "leads" }) {
  return (
    <div className="vm-skel" role="status" aria-live="polite">
      <div className="disc" aria-hidden="true"><i /><i /><i /></div>
      <div className="txt">
        <b className="text-ink">{kind === "leads" ? "Scanning the area for leads" : "Reading the map"}<span className="vm-dots" /></b>
        <span className="text-faint">{kind === "leads" ? "phones · WhatsApp · emails · websites" : "places · routes · distances"}</span>
        <div className="lines" aria-hidden="true"><u /><u /></div>
      </div>
    </div>
  );
}
