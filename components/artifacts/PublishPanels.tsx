"use client";
// The two windows at the top right of the artifact (like Lovable's):
//   SharePopover   "Share project": who owns it, a preview link anyone can open, the live website address
//   PublishPopover "Not published / Live": website URL (edit, copy), Add domain (Pro), visibility, Supabase backend, security findings, Publish
import { useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Copy, ExternalLink, Globe, Link2, Loader2, MoreVertical, Pencil, ShieldAlert, ShieldCheck, X, Zap } from "lucide-react";
import type { Artifact, EnvValues } from "@/lib/artifacts";
import { scanArtifact } from "@/lib/site-security";
import { slugOf, type SiteApi } from "@/components/artifacts/useSite";
import { SB_KEY, SB_URL } from "@/components/artifacts/SupabaseConnect";
import type { MoreTab } from "@/components/artifacts/MoreHub";
import { useAuth } from "@/lib/auth-context";

const card = "max-h-[calc(100%-1rem)] w-[min(420px,calc(100%-1rem))] overflow-y-auto rounded-3xl border border-line bg-panel p-5 text-ink shadow-2xl";
const row = "flex w-full items-center gap-3 px-4 py-3.5 text-left text-[14px] text-ink";

function useCopy() {
  const [k, setK] = useState("");
  return [k, async (t: string, key: string) => { try { await navigator.clipboard.writeText(t); setK(key); setTimeout(() => setK(""), 1300); } catch { /* blocked */ } }] as const;
}

export type ShareLink = { url: string; busy: boolean; msg: string };

export function SharePopover({ artifact, site, link, onCreate, onClose }: { artifact: Artifact; site: SiteApi; link: ShareLink; onCreate: () => void; onClose: () => void }) {
  const { user } = useAuth();
  const email = user?.email || "You";
  const [copied, copy] = useCopy();
  return (
    <div className={`${card} absolute right-2 top-2 z-50`} role="dialog" aria-label="Share project">
      <div className="mb-4 flex items-center justify-between"><h3 className="text-[20px] font-semibold">Share project</h3><button type="button" onClick={onClose} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-panel2 hover:text-ink"><X size={16} /></button></div>

      <div className="mb-4 flex items-center gap-3 rounded-2xl bg-bg px-3 py-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-avatar-sky/25 text-[17px] font-semibold text-avatar-sky">{email.slice(0, 1).toUpperCase()}</span>
        <div className="min-w-0 flex-1 truncate text-[14px]">{email} <span className="text-muted">(You)</span></div>
        <span className="text-[13px] text-muted">Owner</span>
      </div>

      <div className="mb-1 flex items-center gap-3 px-1">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-panel2 text-muted"><Link2 size={17} /></span>
        <div className="min-w-0 flex-1"><div className="text-[13px] text-muted">Preview link</div><div className="truncate text-[14px]">{link.url ? "Anyone with the link can view" : "Only you, until you share a link"}</div></div>
      </div>
      {link.url && (
        <div className="mb-3 mt-2 flex items-center gap-2 rounded-xl bg-bg px-3 py-2">
          <a href={link.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-mono text-[12px] text-avatar-sky hover:underline">{link.url.replace(/^https?:\/\//, "")}</a>
          <button type="button" onClick={() => copy(link.url, "l")} aria-label="Copy link" className="text-muted hover:text-ink">{copied === "l" ? <Check size={15} /> : <Copy size={15} />}</button>
        </div>
      )}
      {link.msg && !link.url && <div className="mb-3 rounded-xl bg-avatar-coral/10 px-3 py-2 text-[12.5px] text-avatar-coral">{link.msg}</div>}

      {site.site && (
        <div className="mb-3 mt-2 flex items-center gap-2 rounded-xl border border-line px-3 py-2.5"><Globe size={15} className="shrink-0 text-avatar-sage" /><a href={site.site.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-[12.5px] hover:underline">{site.site.url.replace("https://", "")}</a><span className="rounded-full bg-avatar-sage/15 px-2 py-0.5 text-[11px] text-avatar-sage">Live</span></div>
      )}

      <div className="mt-4 flex justify-end">
        <button type="button" onClick={onCreate} disabled={link.busy} className="inline-flex h-12 items-center gap-2 rounded-full border border-line bg-panel2 px-6 text-[16px] font-medium hover:bg-line disabled:opacity-60">{link.busy ? <Loader2 size={16} className="animate-spin" /> : null}{link.url ? "Update the preview link" : "Share a preview link"}</button>
      </div>
      <div className="mt-3 text-[11.5px] leading-relaxed text-faint">“{artifact.title}” is shown read-only through the link. To put it online with its own address use Publish.</div>
    </div>
  );
}

export function PublishPopover({ artifact, site, env, onOpenMore, onUpgrade }: { artifact: Artifact; site: SiteApi; env: EnvValues; onOpenMore: (t: MoreTab) => void; onUpgrade: () => void }) {
  const live = site.site;
  const [name, setName] = useState(() => live?.slug ?? slugOf(artifact.title));
  const [edit, setEdit] = useState(false);
  const [menu, setMenu] = useState(false);
  const [intro, setIntro] = useState(true);
  const [force, setForce] = useState(false);
  const [copied, copy] = useCopy();
  useEffect(() => { if (live) setName(live.slug); }, [live?.slug]); // eslint-disable-line react-hooks/exhaustive-deps
  const findings = useMemo(() => scanArtifact(artifact), [artifact]);
  const high = findings.filter((f) => f.level === "high");
  const url = live && name === live.slug ? live.url : `https://${name || "my-site"}.${site.domain}`;
  const sbUrl = live?.settings.supabaseUrl || env[SB_URL] || "";
  const sbKey = live?.settings.supabaseKey || env[SB_KEY] || "";
  const sb = Boolean(sbUrl && sbKey);
  const needsAck = high.length > 0 && !force;
  const go = async () => {
    if (needsAck) return;
    await site.publish(name.length >= 3 ? name : undefined, sb ? { url: sbUrl, key: sbKey } : undefined);
  };
  const custom = live?.settings.customDomain;

  return (
    <div className={`${card} absolute right-2 top-2 z-50 !p-0`} role="dialog" aria-label="Publish">
      <div className="flex items-center gap-2.5 px-5 pb-1 pt-5">
        <span className={`h-3 w-3 rounded-full ${live ? "bg-avatar-sage" : "bg-faint"}`} />
        <h3 className="min-w-0 flex-1 text-[22px] font-semibold">{live ? "Live" : "Not published"}</h3>
        <div className="relative">
          <button type="button" onClick={() => setMenu((m) => !m)} aria-label="More" className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-panel2 hover:text-ink"><MoreVertical size={18} /></button>
          {menu && (
            <div className="absolute right-0 top-10 z-10 w-52 overflow-hidden rounded-xl border border-line bg-panel text-[13px] shadow-xl">
              {live && <a href={live.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 px-3 py-2.5 hover:bg-panel2"><ExternalLink size={14} /> Open website</a>}
              <button type="button" onClick={() => { setMenu(false); onOpenMore("settings"); }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-panel2">Website settings</button>
              {live && <button type="button" onClick={() => { setMenu(false); if (window.confirm(`Take ${live.slug} offline? The link stops working.`)) void site.offline(); }} className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-avatar-coral hover:bg-panel2">Take offline</button>}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-4 px-5 pb-5 pt-3">
        {intro && !live && (
          <div className="relative overflow-hidden rounded-2xl border border-line bg-bg p-4 pr-24">
            <div className="text-[15px] font-semibold">Ready to put your site live?</div>
            <div className="mt-1 text-[13px] leading-relaxed text-muted">This lets visitors view what you’ve built. They never see the changes you make until you publish them.</div>
            <div aria-hidden="true" className="absolute -right-6 top-1/2 h-24 w-24 -translate-y-1/2 rounded-full opacity-90 blur-[2px]" style={{ background: "radial-gradient(circle at 30% 30%, #5FA6F0, #A98BF0 55%, #F08A5E)" }} />
            <button type="button" onClick={() => setIntro(false)} aria-label="Dismiss" className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full text-ink/80 hover:bg-white/10"><X size={15} /></button>
          </div>
        )}

        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[15px] font-semibold">Website URL</span>
            <button type="button" onClick={() => (site.pro ? onOpenMore("domains") : onUpgrade())} className="inline-flex items-center gap-1.5 text-[14px] font-medium text-avatar-sky hover:underline">+ Add domain <span className="inline-flex items-center gap-1 rounded-full bg-panel2 px-2 py-0.5 text-[11.5px] font-semibold text-ink"><Zap size={11} /> Pro</span></button>
          </div>
          <div className="overflow-hidden rounded-2xl border border-line bg-bg">
            <div className="flex items-center gap-2 px-4 py-3.5">
              {edit ? (
                <div className="flex min-w-0 flex-1 items-center gap-1 font-mono text-[14px]"><input autoFocus value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} onBlur={() => setEdit(false)} onKeyDown={(e) => { if (e.key === "Enter") setEdit(false); }} maxLength={40} className="min-w-0 flex-1 bg-transparent text-ink outline-none" /><span className="shrink-0 text-muted">.{site.domain}</span></div>
              ) : (
                <div className="min-w-0 flex-1 truncate font-mono text-[14px]"><span className="text-ink">{custom || name || "my-site"}</span><span className="text-muted">{custom ? "" : `.${site.domain}`}</span></div>
              )}
              {!custom && <button type="button" onClick={() => setEdit(true)} aria-label="Edit name" className="text-muted hover:text-ink"><Pencil size={16} /></button>}
              <button type="button" onClick={() => copy(custom ? `https://${custom}` : url, "u")} aria-label="Copy URL" className="text-muted hover:text-ink">{copied === "u" ? <Check size={17} /> : <Copy size={17} />}</button>
            </div>
            <div className="border-t border-line"><div className={row}><Globe size={18} className="shrink-0 text-muted" /><span className="flex-1">Visible to anyone with the link</span></div></div>
          </div>
        </div>

        <button type="button" onClick={() => onOpenMore("database")} className="flex w-full items-center gap-3 rounded-2xl border border-line bg-bg px-4 py-3.5 text-left text-[14px] hover:bg-panel2">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="#3ECF8E" aria-hidden="true" className="shrink-0"><path d="M13.4 2.2c.5-.6 1.5-.2 1.5.6v8.2h5.3c.9 0 1.4 1 .8 1.7l-9.6 9.1c-.5.6-1.5.2-1.5-.6v-8.2H4.6c-.9 0-1.4-1-.8-1.7l9.6-9.1z" /></svg>
          <span className="flex-1">{sb ? "Supabase connected" : "Connect Supabase"}<span className="block text-[11.5px] text-faint">{sb ? "The website saves its data in your project" : "Backend for this website: database and saved data"}</span></span>
          {sb ? <Check size={16} className="text-avatar-sage" /> : <ChevronRight size={16} className="text-muted" />}
        </button>

        <button type="button" onClick={() => onOpenMore("security")} className="flex w-full items-center gap-3 rounded-2xl px-1 py-1 text-left text-[15px] hover:opacity-80">
          {findings.length ? <ShieldAlert size={20} className={high.length ? "text-avatar-coral" : "text-avatar-amber"} /> : <ShieldCheck size={20} className="text-avatar-sage" />}
          <span className="flex-1">{findings.length ? `${findings.length} security ${findings.length === 1 ? "finding" : "findings"}` : "No security findings"}</span>
          <ExternalLink size={16} className="text-muted" />
        </button>

        {high.length > 0 && !force && <div className="rounded-xl bg-avatar-coral/10 px-3 py-2.5 text-[12.5px] text-avatar-coral">A secret key is inside this website: {high[0].title}. Visitors could copy it. Remove it first. <button type="button" onClick={() => setForce(true)} className="underline">Publish anyway</button></div>}
        {(site.err || site.msg) && <div className={`rounded-xl px-3 py-2 text-[12.5px] ${site.err ? "bg-avatar-coral/10 text-avatar-coral" : "bg-avatar-sage/10 text-avatar-sage"}`}>{site.err || site.msg}</div>}

        <div className="flex items-center justify-end gap-2">
          {live && <a href={live.url} target="_blank" rel="noreferrer" className="inline-flex h-12 items-center gap-2 rounded-full border border-line px-5 text-[15px] font-medium hover:bg-panel2"><ExternalLink size={15} /> Open</a>}
          <button type="button" onClick={go} disabled={site.busy === "publish" || needsAck || (!live && name.length < 3)} className="inline-flex h-12 min-w-[7.5rem] items-center justify-center gap-2 rounded-full bg-[#2f5bff] px-7 text-[18px] font-semibold text-white hover:opacity-90 disabled:opacity-50">
            {site.busy === "publish" ? <Loader2 size={17} className="animate-spin" /> : null}{live ? "Update" : "Publish"}
          </button>
        </div>
      </div>
    </div>
  );
}
