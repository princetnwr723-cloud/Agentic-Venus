"use client";
// Under the message box of a new chat: live previews of websites, slides and videos to start from.
// Tapping one only fills the message box with its prompt. The owner finishes it and sends; the coworker builds it with its own model.
import { Film, Globe, Presentation } from "lucide-react";
import { TEMPLATES, TPL_TITLE, type TplKind, type Template } from "@/components/dashboard/templates";

const TABS: Array<[TplKind, string, React.ReactNode]> = [
  ["website", "Websites", <Globe key="w" size={15} />],
  ["deck", "Slides", <Presentation key="d" size={15} />],
  ["video", "Videos", <Film key="v" size={15} />],
];

export default function TemplateGallery({ kind, onKind, onPick }: { kind: TplKind; onKind: (k: TplKind) => void; onPick: (t: Template) => void }) {
  const list = TEMPLATES[kind];
  return (
    <section className="vw-gal mx-auto w-full max-w-[1180px] px-4 pb-10 pt-6 sm:px-8" aria-label={TPL_TITLE[kind]}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="vw-h2">{TPL_TITLE[kind]}</h2>
          <p className="mt-1 text-[13.5px] text-muted">Pick one to start. It goes into the message box, add your details and send.</p>
        </div>
        <div className="vw-pills" role="tablist" aria-label="Template type">
          {TABS.map(([k, label, icon]) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => onKind(k)} className={`vw-pill ${kind === k ? "on" : ""}`}>{icon}{label}</button>
          ))}
        </div>
      </div>
      <div className="vw-rail mt-5" role="list">
        {list.map((t) => (
          <button key={t.id} type="button" role="listitem" onClick={() => onPick(t)} className={`vw-tpl press ${t.kind === "video" ? "is-video" : ""}`} aria-label={`Use the ${t.title} template`}>
            <div className="vw-thumb">
              <iframe title={`${t.title} preview`} sandbox="" loading="lazy" srcDoc={t.html} tabIndex={-1} aria-hidden="true" />
            </div>
            <div className="px-4 pb-4 pt-3 text-left">
              <div className="text-[15px] font-semibold text-ink">{t.title}</div>
              <div className="mt-0.5 text-[12.5px] text-muted">{t.tag}</div>
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}
