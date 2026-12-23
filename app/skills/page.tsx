"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { signInPath } from "@/lib/app-home";
import { ArrowLeft, Brain as BrainIcon, Lightbulb, Plus, Search, Share2, ShieldAlert, Sparkles, Trash2, UserRound } from "lucide-react";
import SkillGallery from "@/components/skills/SkillGallery";
import BotAvatar from "@/components/BotAvatar";
import { avatarFor } from "@/lib/avatar-activity";
import { useAuth } from "@/lib/auth-context";
import { useKeys } from "@/lib/keys-context";
import { listChats, type Chat } from "@/lib/chats";
import { getModelPref } from "@/lib/model-pref";
import { PROVIDERS, providerMeta } from "@/lib/providers";
import { friendlyErrorText } from "@/lib/friendly-error";
import {
  addMemory,
  deleteSkill,
  importLegacy,
  loadBrain,
  parseSkillMarkdown,
  removeMemory,
  saveSkill,
  setOwnerSharing,
  setSkillDisabled,
  skillFromText,
  type Brain,
} from "@/lib/brain";

const input =
  "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm text-ink placeholder:text-faint focus:border-gold focus:outline-none";

const EMPTY_BRAIN: Brain = {
  memories: [],
  skills: [],
};

export default function SkillsPage() {
  const { user, loading } = useAuth();
  const { apiKeys } = useKeys();
  const router = useRouter();

  const [chats, setChats] = useState<Chat[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);

  // IMPORTANT:
  // Brain is always a Brain object. Never assign null to this state.
  const [brain, setBrain] = useState<Brain>(EMPTY_BRAIN);

  const [mem, setMem] = useState("");
  const [memKind, setMemKind] = useState<"fact" | "preference" | "lesson">("fact");
  const [shareAll, setShareAll] = useState(false);
  const [memQ, setMemQ] = useState("");
  const [src, setSrc] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !user) {
      router.replace(signInPath());
    }
  }, [loading, user, router]);

  useEffect(() => {
    let cancelled = false;

    if (!user) {
      setChats([]);
      setChatId(null);
      setBrain(EMPTY_BRAIN);
      return;
    }

    listChats(user.uid)
      .then((l) => {
        if (cancelled) return;

        setChats(l);

        const want = new URLSearchParams(window.location.search).get("chat");

        setChatId(
          want && l.some((c) => c.id === want)
            ? want
            : l[0]?.id ?? null,
        );
      })
      .catch(() => {
        if (cancelled) return;
        setChats([]);
        setChatId(null);
        setBrain(EMPTY_BRAIN);
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  // "#memory" / "#skills" in the link: scroll there once the lists are on screen
  const jumped = useRef(false);
  useEffect(() => {
    if (jumped.current || !chatId) return;
    const id = window.location.hash.slice(1);
    if (!id) return;
    const t = setTimeout(() => { const el = document.getElementById(id); if (el) { el.scrollIntoView({ behavior: "smooth", block: "start" }); jumped.current = true; } }, 400);
    return () => clearTimeout(t);
  }, [chatId, brain]);

  const uid = user?.uid ?? null;

  const scope =
    uid && chatId
      ? {
          uid,
          chatId,
        }
      : null;

  async function refreshBrain() {
    if (!scope) {
      setBrain(EMPTY_BRAIN);
      return;
    }

    try {
      const next = await loadBrain(scope);
      setBrain(next);
    } catch {
      // Keep the UI usable even if Firebase temporarily fails.
      setBrain(EMPTY_BRAIN);
    }
  }

  useEffect(() => {
    let cancelled = false;

    setOpen(null);
    setMsg(null);

    if (!uid || !chatId) {
      setBrain(EMPTY_BRAIN);
      return;
    }

    loadBrain({
      uid,
      chatId,
    })
      .then((next) => {
        if (!cancelled) {
          setBrain(next);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBrain(EMPTY_BRAIN);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [chatId, uid]);

  function llmEnv() {
    const pref = getModelPref();

    const provider =
      pref && apiKeys[pref.provider]
        ? pref.provider
        : (PROVIDERS.find((p) => apiKeys[p.id])?.id ??
          PROVIDERS[0].id);

    return {
      apiKeys,
      provider,
      model:
        pref && apiKeys[pref.provider]
          ? pref.model
          : providerMeta(provider).models[0],
    };
  }

  async function install() {
    if (!scope || !src.trim()) return;

    setBusy(true);
    setMsg(null);

    try {
      let text = src.trim();

      const url = /^https?:\/\/\S+$/.test(text) ? text : null;

      if (url) {
        const r = await fetch("/api/skills/fetch", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ url }),
        });

        const d = await r.json();

        if (!r.ok) {
          throw new Error(
            d.error || "Could not fetch the link.",
          );
        }

        text = d.text;
      }

      const parsed =
        parseSkillMarkdown(text) ??
        (await skillFromText(llmEnv(), text));

      if (!parsed) {
        throw new Error("Could not read that as a skill.");
      }

      const s = await saveSkill(scope, {
        ...parsed,
        source: url ?? "pasted",
      });

      setMsg(`Skill saved for this chat: ${s.name}`);
      setSrc("");

      await refreshBrain();
    } catch (e) {
      setMsg(
        e instanceof Error
          ? e.message
          : "Failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (!user) {
    return (
      <div className="flex h-screen items-center justify-center bg-bg text-sm text-muted">
        Loading…
      </div>
    );
  }

  const chat = chats.find((c) => c.id === chatId);

  return (
    <div className="min-h-screen bg-bg">
      <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
        <button
          onClick={() => router.push("/dashboard")}
          className="mb-4 flex items-center gap-1.5 text-xs text-muted hover:text-ink"
        >
          <ArrowLeft size={14} />
          Dashboard
        </button>

        <div className="relative overflow-hidden rounded-[28px] border border-line bg-panel p-5 shadow-panel" style={{ background: "radial-gradient(80% 120% at 0% 0%, rgb(var(--c-gold) / 0.14), transparent 70%), rgb(var(--c-panel))" }}>
          <div className="flex items-center gap-4">
            <div className="float-y shrink-0 drop-shadow-[0_8px_22px_rgba(91,76,245,0.3)]">
              {chat ? <BotAvatar color={avatarFor(chat.id, chat.agentColor)} size={84} /> : <BrainIcon size={44} className="text-gold" />}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wider text-gold">Knowledge</p>
              <h1 className="truncate text-2xl font-semibold text-ink">{chat?.agentName ?? "Memory & Skills"}</h1>
              <p className="mt-1 text-sm leading-relaxed text-muted">It keeps what you told it once: your customers, your tone, what not to do again. It also learns by itself after each task.</p>
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
          {chats.map((c) => {
            const on = c.id === chatId;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setChatId(c.id)}
                aria-pressed={on}
                className={`press flex shrink-0 items-center gap-2 rounded-full border py-1 pl-1.5 pr-3 text-sm transition-colors ${on ? "border-gold/60 bg-goldSoft text-ink" : "border-line text-muted hover:text-ink"}`}
              >
                <BotAvatar color={avatarFor(c.id, c.agentColor)} size={28} animate={false} />
                <span className="max-w-[140px] truncate">{c.agentName}</span>
              </button>
            );
          })}
          <button
            onClick={async () => {
              if (!scope) return;
              const count = await importLegacy(scope);
              setMsg(`Imported ${count} old items into ${chat?.agentName ?? "this chat"}.`);
              await refreshBrain();
            }}
            className="shrink-0 rounded-full border border-dashed border-line px-3 py-1.5 text-xs text-muted hover:text-ink"
          >
            Import old shared memory here
          </button>
        </div>

        {msg && (
          <p className="mt-2 text-xs text-muted">
            {msg}
          </p>
        )}

        {!chatId && (
          <p className="mt-6 text-sm text-faint">
            Create a chat first.
          </p>
        )}

        {scope && (
          <>
            <div id="memory" className="mt-6 flex scroll-mt-4 items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-panel2 text-ink"><BrainIcon size={18} /></span>
              <h2 className="text-lg font-semibold text-ink">Its own memory</h2>
              <span className="rounded-full bg-panel2 px-2 py-0.5 text-xs text-muted">{brain.memories.length}</span>
              <label className="ml-auto flex min-w-0 max-w-[200px] items-center gap-2 rounded-full border border-line bg-bg px-3 py-1.5 text-sm text-muted focus-within:border-gold">
                <Search size={14} className="shrink-0" />
                <input value={memQ} onChange={(e) => setMemQ(e.target.value)} placeholder="Search" aria-label="Search memory" className="w-full min-w-0 bg-transparent text-ink placeholder:text-faint focus:outline-none" />
              </label>
            </div>

            <div className="mt-3 rounded-3xl border border-line bg-panel p-3 shadow-panel">
              <textarea
                value={mem}
                onChange={(e) => setMem(e.target.value)}
                rows={2}
                maxLength={400}
                placeholder={memKind === "lesson" ? `What ${chat?.agentName ?? "it"} should never do again…` : `Something ${chat?.agentName ?? "this agent"} should always remember…`}
                className="w-full resize-none bg-transparent px-2 py-1.5 text-sm text-ink placeholder:text-faint focus:outline-none"
              />
              <div className="mt-1 flex flex-wrap items-center gap-2">
                {([["fact", "Fact", <Lightbulb key="f" size={13} />], ["preference", "Preference", <Sparkles key="p" size={13} />], ["lesson", "Don't do again", <ShieldAlert key="l" size={13} />]] as const).map(([k, label, icon]) => (
                  <button key={k} type="button" onClick={() => setMemKind(k)} aria-pressed={memKind === k} className={`press flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors ${memKind === k ? "border-gold/60 bg-goldSoft text-ink" : "border-line text-muted hover:text-ink"}`}>{icon}{label}</button>
                ))}
                <label className="flex cursor-pointer items-center gap-1.5 rounded-full px-2 py-1.5 text-xs text-muted hover:text-ink" title="Saved on your profile, so every coworker knows it">
                  <input type="checkbox" checked={shareAll} onChange={(e) => setShareAll(e.target.checked)} className="accent-[rgb(var(--c-gold))]" />
                  <Share2 size={13} /> Share with all coworkers
                </label>
                <button
                  type="button"
                  disabled={!mem.trim()}
                  onClick={async () => {
                    if (!mem.trim()) return;
                    try {
                      await addMemory(scope, mem, { kind: shareAll ? "profile" : memKind });
                      setMem("");
                      setMsg(null);
                    } catch (e) {
                      setMsg(friendlyErrorText(e, "Could not save that."));
                    }
                    await refreshBrain();
                  }}
                  className="ml-auto flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-medium text-white shadow-[0_6px_18px_rgba(91,76,245,0.3)] disabled:opacity-40 disabled:shadow-none"
                >
                  <Plus size={15} /> Remember
                </button>
              </div>
            </div>

            {(() => {
              const needle = memQ.trim().toLowerCase();
              const fits = (t: string) => !needle || t.toLowerCase().includes(needle);
              const mine = brain.memories.filter((m) => fits(m.text));
              const groups: Array<{ title: string; hint: string; icon: React.ReactNode; items: typeof mine; locked?: boolean }> = [
                { title: "Its job", hint: "pinned: always in its mind", icon: <UserRound size={14} />, items: mine.filter((m) => m.kind === "role"), locked: true },
                { title: "Always remember", hint: "facts and preferences you told it", icon: <Lightbulb size={14} />, items: mine.filter((m) => m.kind !== "role" && m.kind !== "lesson" && !m.auto) },
                { title: "Don't do again", hint: "lessons from mistakes", icon: <ShieldAlert size={14} />, items: mine.filter((m) => m.kind === "lesson") },
                { title: "Learned by itself", hint: "picked up after tasks", icon: <Sparkles size={14} />, items: mine.filter((m) => m.kind !== "role" && m.kind !== "lesson" && m.auto) },
              ];
              const shared = (brain.owner ?? []).filter((m) => fits(m.text));
              const row = (m: (typeof mine)[number], locked?: boolean) => (
                <div key={m.id} className="group flex items-start gap-2 rounded-2xl border border-line bg-panel px-3.5 py-2.5 text-sm text-ink">
                  <span className="min-w-0 flex-1 break-words">{m.text}</span>
                  {!locked && (
                    <button
                      onClick={async () => { await removeMemory(scope, m.id); await refreshBrain(); }}
                      aria-label="Forget this"
                      title="Forget this"
                      className="shrink-0 rounded-full p-1 text-faint opacity-60 transition hover:text-red-400 group-hover:opacity-100"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              );
              const any = groups.some((g) => g.items.length) || shared.length;
              return (
                <div className="mt-4 space-y-5">
                  {groups.filter((g) => g.items.length).map((g) => (
                    <section key={g.title}>
                      <p className="mb-1.5 flex items-center gap-1.5 px-1 text-xs font-medium uppercase tracking-wider text-faint">{g.icon}{g.title}<span className="font-normal normal-case tracking-normal">· {g.hint}</span></p>
                      <div className="space-y-1.5">{g.items.map((m) => row(m, g.locked))}</div>
                    </section>
                  ))}
                  {!any && (
                    <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-sm text-faint">
                      {needle ? "Nothing matches your search." : "Nothing yet. Tell it something once and it will not ask again."}
                    </p>
                  )}
                  {(shared.length > 0 || !needle) && (
                    <section>
                      <div className="mb-1.5 flex items-center gap-2 px-1">
                        <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-faint"><Share2 size={14} />Shared with all coworkers<span className="font-normal normal-case tracking-normal">· about you and your business</span></p>
                        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-muted">
                          <input
                            type="checkbox"
                            checked={brain.shareOwner !== false}
                            onChange={async (e) => { await setOwnerSharing(scope, e.target.checked); await refreshBrain(); }}
                            className="accent-[rgb(var(--c-gold))]"
                          />
                          On
                        </label>
                      </div>
                      <div className="space-y-1.5">{shared.map((m) => row(m))}</div>
                      {shared.length === 0 && <p className="px-1 text-xs text-faint">Nothing shared yet. Tick “Share with all coworkers” when you add a memory.</p>}
                    </section>
                  )}
                </div>
              );
            })()}

            <h2 id="skills" className="mb-2 mt-10 scroll-mt-4 text-lg font-semibold text-ink">
              Its own skills ({brain.skills.length})
            </h2>

            <textarea
              value={src}
              onChange={(e) => setSrc(e.target.value)}
              rows={3}
              placeholder="Paste a link to a SKILL.md (GitHub works) or paste the skill text…"
              className={input}
            />

            <div className="mt-2 flex items-center gap-3">
              <button
                onClick={install}
                disabled={busy || !src.trim()}
                className="rounded-lg bg-white px-4 py-2 text-sm font-medium text-bg disabled:opacity-40"
              >
                {busy ? "Saving…" : "Install skill"}
              </button>
            </div>

            <div className="mt-4 space-y-2">
              {brain.skills.map((s) => (
                <div
                  key={s.id}
                  className={`rounded-lg border border-line bg-panel ${
                    s.disabled ? "opacity-60" : ""
                  }`}
                >
                  <button
                    onClick={() =>
                      setOpen(
                        open === s.id
                          ? null
                          : s.id,
                      )
                    }
                    className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left"
                  >
                    <span className="text-sm font-medium text-ink">
                      {s.name}
                    </span>

                    {s.auto && (
                      <span className="rounded-full bg-goldSoft px-2 py-0.5 text-[10px] text-gold">
                        learned v{s.version ?? 1}
                      </span>
                    )}

                    {s.trial && (
                      <span className="rounded-full border border-line px-2 py-0.5 text-[10px] text-muted">
                        on trial
                      </span>
                    )}

                    {s.disabled && (
                      <span className="rounded-full border border-red-900/60 px-2 py-0.5 text-[10px] text-red-300">
                        paused
                      </span>
                    )}

                    <span className="min-w-0 flex-1 truncate text-xs text-muted">
                      {s.description}
                    </span>

                    <span className="text-[11px] text-faint">
                      ✓{s.wins ?? 0} ✗{s.fails ?? 0}
                    </span>
                  </button>

                  {open === s.id && (
                    <div className="space-y-2 border-t border-line p-3">
                      <textarea
                        defaultValue={s.instructions}
                        rows={10}
                        onBlur={(e) => {
                          if (
                            e.target.value !==
                            s.instructions
                          ) {
                            void saveSkill(scope, {
                              name: s.name,
                              description:
                                s.description,
                              instructions:
                                e.target.value,
                              source: s.source,
                              auto: s.auto,
                              prev: s.instructions,
                            }).then(
                              refreshBrain,
                            );
                          }
                        }}
                        className={`${input} font-mono text-[11px]`}
                      />

                      <div className="flex gap-4 text-xs">
                        <button
                          onClick={async () => {
                            await setSkillDisabled(
                              scope,
                              s.id,
                              !s.disabled,
                            );
                            await refreshBrain();
                          }}
                          className="text-muted underline"
                        >
                          {s.disabled
                            ? "Turn on again"
                            : "Pause this skill"}
                        </button>

                        {s.prev && (
                          <button
                            onClick={async () => {
                              await saveSkill(scope, {
                                name: s.name,
                                description:
                                  s.description,
                                instructions:
                                  s.prev as string,
                                source: s.source,
                                auto: s.auto,
                                prev: s.instructions,
                                version:
                                  (s.version ?? 1) +
                                  1,
                                resetStats:
                                  true,
                              });

                              await refreshBrain();
                            }}
                            className="text-muted underline"
                          >
                            Go back to the previous version
                          </button>
                        )}

                        <button
                          onClick={async () => {
                            await deleteSkill(
                              scope,
                              s.id,
                            );
                            await refreshBrain();
                          }}
                          className="flex items-center gap-1 text-red-400"
                        >
                          <Trash2 size={12} />
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {brain.skills.length === 0 && (
                <p className="text-xs text-faint">
                  No skills yet.
                </p>
              )}
            </div>
          </>
        )}
        <SkillGallery />
      </div>
    </div>
  );
}