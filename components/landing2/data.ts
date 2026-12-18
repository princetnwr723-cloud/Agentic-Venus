// Words and links for the landing page, in one place.

export const PROMPTS = [
  "Send me every unpaid invoice from this month",
  "Call my 3 clients and confirm Friday's meeting",
  "Every weekday at 9, clear my inbox and tell me what matters",
  "Build a landing page for my bakery and publish it",
  "Research my 5 competitors and put the prices in a sheet",
  "Make a 30 second video about our new launch",
];

export const PROVIDERS = [
  { n: "Claude", c: "#e8825c" },
  { n: "ChatGPT", c: "#10a37f" },
  { n: "Gemini", c: "#5fa6f0" },
  { n: "Grok", c: "#b3b3bb" },
  { n: "DeepSeek", c: "#4d6bfe" },
];

export type Menu = { label: string; items: { t: string; d?: string; href: string }[] };
export const MENUS: Menu[] = [
  { label: "Product", items: [
    { t: "Overview", d: "Your AI team in one app", href: "/#top" },
    { t: "Cloud PC", d: "A computer of their own", href: "/#features" },
    { t: "Venus Call", d: "Live phone calls", href: "/#features" },
    { t: "Venus Code & V Password", d: "Build, and pay safely", href: "/#features" },
  ] },
  { label: "Marketplace", items: [
    { t: "Coworkers", d: "Bots trained on your apps", href: "/marketplace?tab=bots" },
    { t: "Skills", d: "Taste, Grill Me and more", href: "/marketplace?tab=skills" },
    { t: "Apps", d: "Gmail, Slack, HubSpot...", href: "/marketplace?tab=apps" },
    { t: "Routines", d: "Ready-made schedules", href: "/marketplace?tab=routines" },
  ] },
  { label: "Teams", items: [
    { t: "Sales", href: "/marketplace?tab=bots&cat=Sales" },
    { t: "Marketing", href: "/marketplace?tab=bots&cat=Marketing" },
    { t: "Finance", href: "/marketplace?tab=bots&cat=Finance" },
    { t: "Engineering", href: "/marketplace?tab=bots&cat=Engineering" },
  ] },
  { label: "Resources", items: [
    { t: "Docs", d: "Guides and answers", href: "/docs" },
    { t: "Status", href: "/status" },
    { t: "Privacy", href: "/privacy" },
    { t: "Terms", href: "/terms" },
  ] },
];

export const FAQ: { q: string; a: string }[] = [
  { q: "What is AgenticVenus?", a: "AgenticVenus gives you a team of AI teammates with a computer of their own. You describe a job once; a teammate does it in your browser and real apps like Gmail and Slack, can make phone calls, build websites and videos, and comes back only when a decision needs you." },
  { q: "Which AI do the teammates use?", a: "The AI you already have: your own API key for Claude, OpenAI, Gemini, Grok, DeepSeek and more, or your ChatGPT plan. In the PC app, coding tasks can also run through your own installed Claude Code (Claude plan), Codex (ChatGPT plan) or OpenCode. You can also add AgenticVenus to Claude as a connector. Provider fees and limits apply on your own account." },
  { q: "What does a coworker from the Marketplace need?", a: "Coworkers are trained on specific apps. A Sales Closer needs HubSpot and your mail, an Inbox Cleaner needs Gmail or Outlook. It does nothing until those apps are connected, then it tells you exactly what is missing instead of guessing." },
  { q: "Can a teammate send or pay without asking?", a: "No. You choose how much each teammate may do alone. By default it asks before anything that sends, posts, pays or deletes. V Password adds budgets and per-day limits for anything that costs money." },
  { q: "Is it free?", a: "Yes. The Free plan runs on your own AI key and your own cloud computer key. Paid plans add a cloud computer that is already set up, with 30, 60 or 100 hours every month." },
  { q: "Where does it run?", a: "On the web and in the desktop app for Mac, Windows and Linux. Teammates work on a cloud computer, so they keep going when your laptop is closed." },
];

export const INCLUDED = [
  "Unlimited teammates", "A live desktop to watch or take over", "Gmail, Slack, GitHub, Notion and more",
  "Routines that run day and night", "Venus Call, Venus Code and V Password", "Cancel any time",
];

const BASE = (typeof process !== "undefined" && process.env?.NEXT_PUBLIC_DOWNLOAD_BASE) || "https://github.com/princetnwr723-cloud/AgenticVenus/releases/latest/download";
export const DOWNLOADS = [
  { id: "web", name: "Web", note: "In your browser. Sign in to start.", glow: "#e5792a", links: [{ t: "Open in browser", href: "/login?mode=signin", ext: false }] },
  { id: "mac", name: "macOS", note: "macOS 12 or later", glow: "#7c4dff", links: [
    { t: "Apple silicon", href: `${BASE}/AgenticVenus-mac-arm64.dmg`, ext: true },
    { t: "Intel", href: `${BASE}/AgenticVenus-mac-x64.dmg`, ext: true } ] },
  { id: "win", name: "Windows", note: "Windows 10 or later", glow: "#2f6df6", links: [
    { t: "x64", href: `${BASE}/AgenticVenus-win-x64.exe`, ext: true },
    { t: "Arm", href: `${BASE}/AgenticVenus-win-arm64.exe`, ext: true } ] },
  { id: "linux", name: "Linux", note: "AppImage · X11 sessions", glow: "#e6338f", links: [
    { t: "AppImage x64", href: `${BASE}/AgenticVenus-linux-x64.AppImage`, ext: true },
    { t: "AppImage Arm", href: `${BASE}/AgenticVenus-linux-arm64.AppImage`, ext: true } ] },
];

export const FOOTER: { h: string; links: { t: string; href: string }[] }[] = [
  { h: "Product", links: [{ t: "Overview", href: "/#top" }, { t: "Pricing", href: "/#pricing" }, { t: "Download", href: "/#download" }, { t: "Docs", href: "/docs" }] },
  { h: "Marketplace", links: [{ t: "Coworkers", href: "/marketplace?tab=bots" }, { t: "Skills", href: "/marketplace?tab=skills" }, { t: "Apps", href: "/marketplace?tab=apps" }, { t: "Routines", href: "/marketplace?tab=routines" }] },
  { h: "Teams", links: [{ t: "Sales", href: "/marketplace?tab=bots&cat=Sales" }, { t: "Marketing", href: "/marketplace?tab=bots&cat=Marketing" }, { t: "Finance", href: "/marketplace?tab=bots&cat=Finance" }, { t: "Engineering", href: "/marketplace?tab=bots&cat=Engineering" }] },
  { h: "Company", links: [{ t: "Status", href: "/status" }, { t: "Privacy", href: "/privacy" }, { t: "Terms", href: "/terms" }] },
];
