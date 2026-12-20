"use client";
// Page content shell for the new surfaces. The slim rail belongs to the dashboard redesign;
// these pages keep a quiet top bar (own logo + section links) so they also work standalone.
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { CalendarDays, FolderOpen, Gauge, Home, MessageSquare, Store, Workflow } from "lucide-react";
import Logo from "@/components/Logo";
import BotAvatar from "@/components/BotAvatar";
import { useAuth } from "@/lib/auth-context";

export const SECTIONS = [
  { href: "/home", label: "Home", Icon: Home },
  { href: "/library", label: "Library", Icon: FolderOpen },
  { href: "/planning", label: "Planning", Icon: CalendarDays },
  { href: "/workflows", label: "Workflows", Icon: Workflow },
  { href: "/usage", label: "Usage", Icon: Gauge },
  { href: "/marketplace", label: "Marketplace", Icon: Store },
  { href: "/dashboard", label: "Chat", Icon: MessageSquare },
] as const;

export function EmptyState({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-3xl border border-dashed border-line bg-panel/60 px-6 py-14 text-center">
      <BotAvatar color="teal" size={56} />
      <h2 className="mt-4 text-base font-semibold text-ink">{title}</h2>
      <p className="mt-1 max-w-md text-sm leading-relaxed text-muted">{body}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center rounded-3xl border border-red-900/50 bg-red-950/30 px-6 py-12 text-center">
      <h2 className="text-base font-semibold text-ink">Could not load this</h2>
      <p className="mt-1 max-w-md text-sm text-muted">{message}</p>
      <button onClick={onRetry} className="mt-5 rounded-full bg-white px-5 py-2 text-sm font-medium text-bg hover:opacity-90">Retry</button>
    </div>
  );
}

export const Loading = () => (
  <div className="space-y-3" aria-label="Loading">
    {[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-3xl border border-line bg-panel" />)}
  </div>
);

export default function SurfaceShell({ title, sub, children, action }: {
  title: string; sub: string; children: React.ReactNode; action?: React.ReactNode;
}) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => { if (!loading && !user) router.replace("/"); }, [loading, user, router]);

  const embedded = path.startsWith("/dashboard");
  if (embedded) {
    return (
      <div className="h-full overflow-y-auto bg-bg text-ink">
        <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-6 sm:px-6">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
              <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted">{sub}</p>
            </div>
            {action}
          </div>
          {!user ? <Loading /> : children}
        </div>
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-bg text-ink">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-72 opacity-50"
        style={{ background: "radial-gradient(38% 60% at 22% 0%, #5b4cf555, transparent 70%), radial-gradient(34% 55% at 62% 0%, #c04cff44, transparent 70%), radial-gradient(30% 50% at 88% 0%, #ffa95c33, transparent 70%)" }} />
      <div className="relative mx-auto w-full max-w-6xl px-4 pb-20 pt-5 sm:px-6">
        <header className="flex flex-wrap items-center gap-3">
          <Link href="/home" aria-label="AgenticVenus home"><Logo size={20} /></Link>
          <nav className="ml-auto flex flex-wrap gap-1 rounded-full border border-line bg-panel/80 p-1" aria-label="Sections">
            {SECTIONS.map(({ href, label, Icon }) => (
              <Link key={href} href={href}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] ${path === href ? "bg-white font-medium text-bg" : "text-muted hover:text-ink"}`}>
                <Icon size={14} /> <span className="hidden sm:inline">{label}</span>
              </Link>
            ))}
          </nav>
        </header>
        <div className="mb-7 mt-10 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted sm:text-base">{sub}</p>
          </div>
          {action}
        </div>
        {!user ? <Loading /> : children}
      </div>
    </div>
  );
}
