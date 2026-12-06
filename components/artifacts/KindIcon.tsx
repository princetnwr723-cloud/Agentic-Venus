import { Code2, FileText, Film, Globe, Image as ImageIcon, Presentation, Workflow, Atom } from "lucide-react";
import type { ArtifactKind } from "@/lib/artifacts";

const TONE: Record<ArtifactKind, string> = { html: "text-avatar-sky", react: "text-avatar-teal", svg: "text-avatar-amber", mermaid: "text-avatar-sage", markdown: "text-muted", deck: "text-avatar-violet", video: "text-avatar-coral", code: "text-gold" };
export default function KindIcon({ kind, size = 18 }: { kind: ArtifactKind; size?: number }) {
  const cls = `shrink-0 ${TONE[kind]}`;
  switch (kind) {
    case "html": return <Globe size={size} className={cls} />;
    case "react": return <Atom size={size} className={cls} />;
    case "svg": return <ImageIcon size={size} className={cls} />;
    case "mermaid": return <Workflow size={size} className={cls} />;
    case "markdown": return <FileText size={size} className={cls} />;
    case "deck": return <Presentation size={size} className={cls} />;
    case "video": return <Film size={size} className={cls} />;
    default: return <Code2 size={size} className={cls} />;
  }
}
