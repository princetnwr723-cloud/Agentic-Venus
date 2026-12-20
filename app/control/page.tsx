"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Activity, ArrowLeft, MessageCircle, Search, ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import ActivityTab from "@/components/control/ActivityTab";
import RulesTab from "@/components/control/RulesTab";
import ResearchTab from "@/components/control/ResearchTab";
import ChannelsTab from "@/components/control/ChannelsTab";
import { signInPath } from "@/lib/app-home";

const TABS = [
  { id: "activity", label: "Activity", icon: Activity },
  { id: "rules", label: "Rules & safety", icon: ShieldCheck },
  { id: "research", label: "Morning research", icon: Search },
  { id: "channels", label: "WhatsApp", icon: MessageCircle },
] as const;
type TabId = (typeof TABS)[number]["id"];

export default function ControlCenter() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const [tab, setTab] = useState<TabId>("activity");

  useEffect(() => { if (!loading && !user) router.replace(signInPath()); }, [loading, user, router]);
  useEffect(() => { const h = window.location.hash.slice(1) as TabId; if (TABS.some((t) => t.id === h)) setTab(h); }, []);
  if (!user) return <div className="flex h-screen items-center justify-center bg-bg text-sm text-muted">Loading…</div>;

  return (
    <div className="min-h-screen bg-bg">
      <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
        <button onClick={() => router.push("/dashboard")} className="mb-4 flex items-center gap-1.5 text-xs text-muted hover:text-ink"><ArrowLeft size={14} /> Dashboard</button>
        <h1 className="text-xl font-semibold text-ink">Control Center</h1>
        <p className="mt-1 text-sm text-muted">See what your agent is doing right now, set the rules it must follow, and let it prepare your day.</p>
        <div className="mt-5 flex gap-1 overflow-x-auto border-b border-line">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => { setTab(t.id); history.replaceState(null, "", `#${t.id}`); }}
              className={`flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-xs ${tab === t.id ? "border-gold text-ink" : "border-transparent text-muted hover:text-ink"}`}>
              <t.icon size={13} /> {t.label}
            </button>
          ))}
        </div>
        <div className="mt-6">
          {tab === "activity" && <ActivityTab uid={user.uid} />}
          {tab === "rules" && <RulesTab uid={user.uid} />}
          {tab === "research" && <ResearchTab uid={user.uid} />}
          {tab === "channels" && <ChannelsTab uid={user.uid} />}
        </div>
      </div>
    </div>
  );
}
