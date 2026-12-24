import type { Metadata } from "next";
import Link from "next/link";
import Logo from "@/components/Logo";
import { DOWNLOAD_LINKS, SUPPORTED_SYSTEMS } from "@/lib/download-links";

// This repo is the app/agent only. The marketing site lives at
// https://www.agenticvnus.xyz — the root here is just Get the app / Sign in.
export const metadata: Metadata = {
  title: "Get the app — AgenticVenus",
  description: "Download AgenticVenus or sign in.",
  robots: { index: false, follow: false },
};

const btn = "rounded-full bg-white px-6 py-3 text-sm font-medium text-bg hover:opacity-90";
const ghost = "rounded-full border border-line px-6 py-3 text-sm font-medium text-ink hover:opacity-90";

export default function Page() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-bg px-6 py-16 text-center">
      <Logo size={34} />
      <h1 className="mt-8 text-3xl font-semibold tracking-tight text-ink">Get the app</h1>
      <p className="mt-3 max-w-md text-sm leading-relaxed text-muted">
        Your AI teammates work from the AgenticVenus app. Download it for your
        computer, or sign in here.
      </p>
      <div id="download" className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <a href={DOWNLOAD_LINKS.windows} className={btn}>Windows</a>
        <a href={DOWNLOAD_LINKS.macArm} className={btn}>Mac (Apple silicon)</a>
        <a href={DOWNLOAD_LINKS.macIntel} className={ghost}>Mac (Intel)</a>
        <a href={DOWNLOAD_LINKS.linux} className={ghost}>Linux</a>
      </div>
      <p className="mt-4 text-xs text-faint">
        {SUPPORTED_SYSTEMS.windows} · {SUPPORTED_SYSTEMS.mac}
      </p>
      <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
        <Link href="/login" className={btn}>Sign in</Link>
        <a href="https://www.agenticvnus.xyz" className={ghost}>About AgenticVenus</a>
      </div>
      <p className="mt-10 text-xs text-faint">
        <a href="https://www.agenticvnus.xyz/terms" className="hover:text-ink">Terms</a>
        {" · "}
        <a href="https://www.agenticvnus.xyz/privacy" className="hover:text-ink">Privacy</a>
      </p>
    </main>
  );
}
