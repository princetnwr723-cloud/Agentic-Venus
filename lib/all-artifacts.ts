// Every artifact (website, app, slides, video, document, code) that was made in ANY chat, newest first.
// Reads the saved chat messages with the same fence rules the chat view uses (components/Markdown.tsx), so the list
// is complete even for chats that were not opened in this session. An artifact written again with the same id is a new version.
import { artifactFenceEnd, artifactFenceStart, makeArtifact, parseInfo, plainFenceArtifact, type Artifact } from "@/lib/artifacts";
import type { Chat } from "@/lib/chats";

export type ChatArtifact = {
  key: string;
  chatId: string;
  agentName: string;
  artifact: Artifact;
  /** oldest first; the last one is `artifact` */
  versions: Artifact[];
  at: number;
};

const isFence = (l: string) => l.trim().startsWith("```");

function scan(text: string): Artifact[] {
  const out: Artifact[] = [];
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const st = artifactFenceStart(line);
    if (st) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !artifactFenceEnd(lines[i], st.ticks)) { body.push(lines[i]); i++; }
      const closed = i < lines.length;
      i++;
      if (closed && body.join("").trim()) out.push(makeArtifact(parseInfo(st.info), body.join("\n")));
    } else if (isFence(line)) {
      const lang = line.trim().slice(3).trim().toLowerCase().split(/\s+/)[0] ?? "";
      const code: string[] = [];
      i++;
      while (i < lines.length && !isFence(lines[i])) { code.push(lines[i]); i++; }
      const closed = i < lines.length;
      i++;
      const as = closed ? plainFenceArtifact(lang, code.join("\n")) : null;
      if (as) out.push(makeArtifact({ type: as.type }, code.join("\n")));
    } else if (/^\s*(<!doctype html|<html[\s>])/i.test(line)) {
      const body: string[] = [];
      let closed = false;
      while (i < lines.length) { body.push(lines[i]); if (/<\/html>/i.test(lines[i])) { closed = true; i++; break; } i++; }
      if (closed) out.push(makeArtifact({ type: "html" }, body.join("\n")));
    } else i++;
  }
  return out;
}

export function collectArtifacts(chats: Chat[]): ChatArtifact[] {
  const out: ChatArtifact[] = [];
  for (const c of chats) {
    const byId = new Map<string, ChatArtifact>();
    for (const m of Array.isArray(c.messages) ? c.messages : []) {
      if (m.role !== "assistant" || typeof m.content !== "string" || (!m.content.includes("<") && !m.content.includes("```"))) continue;
      for (const a of scan(m.content)) {
        const prev = byId.get(a.id);
        const at = Number(m.at) || 0;
        if (prev) {
          if (prev.artifact.content !== a.content) prev.versions.push(a);
          prev.artifact = a; prev.at = Math.max(prev.at, at);
        } else byId.set(a.id, { key: `${c.id}::${a.id}`, chatId: c.id, agentName: c.agentName, artifact: a, versions: [a], at });
      }
    }
    out.push(...byId.values());
  }
  return out.sort((x, y) => y.at - x.at);
}
