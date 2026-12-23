"use client";

import BotAvatar from "@/components/BotAvatar";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import Logo from "@/components/Logo";
import "./auth.css";

const TEAM = [
  { name: "Research", color: "purple-calm" },
  { name: "Code", color: "blue-calm" },
  { name: "Video", color: "orange-calm" },
  { name: "Meetings", color: "green-joy" },
] as const;

/** The two-panel frame of every sign-in page. The left panel shows from tablet width up. */
export default function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <main className="au">
      <div className="au-frame">
        <div className="au-lang"><LanguageSwitcher /></div>
        <aside className="au-show">
          <div className="au-brand"><Logo size={24} withWordmark={false} /> AgenticVenus</div>
          <div className="au-task">
            <b>Your teammate is on it</b>
            <ul>
              <li>Read your request</li>
              <li>Did the work on its own computer</li>
              <li>Asks you before paying</li>
            </ul>
          </div>
          <div className="au-team">
            {TEAM.map((t) => (
              <span key={t.name}><BotAvatar color={t.color} size={52} animate={false} />{t.name}</span>
            ))}
          </div>
          <div>
            <h2>Give the work. Get it finished.</h2>
            <p>AI teammates that keep working while you sleep, and come back only when a decision needs you. $1 for 3 days, then $29/mo.</p>
          </div>
        </aside>
        <section className="au-main">{children}</section>
      </div>
    </main>
  );
}
