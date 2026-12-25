# Vercel recover — pahale jaisa (Prince, 25 Dec 2026)

Prince ka final faisla: **sab Vercel pe chalega, pahale jaisa.** Marketing ke liye time bachana hai.
Tijori (Firebase sealed keys) **backup** hai, page band (404) rahega. Agent-machine / no-bridge
rasta code me hai lekin **switch band** hai (`NEXT_PUBLIC_AGENT_MACHINE` set mat karo).

## Route map

| Address | Kya chalega |
|---|---|
| `agenticvnus.xyz` | Vercel web — apex se www redirect |
| `www.agenticvnus.xyz` | Vercel web — landing, `/login`, `/dashboard` agent, `/checkout` |
| `www.agenticvnus.xyz/free` | Wahi landing (trial cards, demo video nahi) |
| Mobile app / PC app | Pahale jaisa: `https://www.agenticvnus.xyz` (app-login / dashboard) |
| `/tijori` | 404 — keys sealed backup, Firestore `ops/tijoriSetup.enabled=true` se hi khulega |
| Whop webhook | `https://www.agenticvnus.xyz/api/billing/whop` — badalna nahi |

Cloudflare landing project (`broken-cherry-dc5d`) delete nahi — standby/rollback.
Nameservers Cloudflare hi rahenge; sirf DNS records Vercel ki taraf honge (checklist dekho).

## CPU saving (on hai)

- 23 Dec wala CPU-saving build live hai: polling band/slow, notifications push-only,
  hidden tab me checks band. Reply path untouched.
- **Warning:** Vercel Hobby Fluid Active CPU 4 hours / rolling 30 days. 24 Dec subah
  sirf ~11 minute bache the. Har deploy + agent test CPU khata hai. Limit cross hua to
  projects pause ho sakte hain (~30 din, khud resume nahi). Doosra Vercel account kabhi nahi.
- Ek hi deploy karo, Usage pehle dekho, test minimal rakho, phir marketing.

## Keys

Vercel Environment Variables waisi hi rahengi (values chat me kabhi nahi).
Tijori me sealed copy backup hai — Vercel keys kaam karti rahen to tijori chhedna nahi.
Model trial me bhi user ka apna key/plan hai.
