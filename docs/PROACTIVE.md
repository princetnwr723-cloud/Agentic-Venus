# Proactive teammate

Connect a tool and the teammate starts by itself. It does not wait for orders.

## How it works

1. **Tool connected** (`/connectors?connected=gmail`) calls `POST /api/watchers` with
   `{ action: "connected", tool }`.
2. **Watching switches on** (`lib/proactive-start-server.ts`): watcher settings are enabled, then a
   real signal scan runs (unread mail with deadlines, meetings in the next 48 hours, GitHub reviews,
   failed routines) through the existing watcher engine.
3. **Starter jobs** (`lib/proactive-start-core.ts`): each tool has concrete first jobs in English,
   for example Gmail inbox sorting and follow-up chasing, Stripe failed payments, HubSpot quiet leads.
4. **Yes / No cards** appear in the dashboard (`components/dashboard/ProactiveCards.tsx`, at most
   three, best first) and a message lands in the chat: "Just say yes on a card and I will start."
5. **Yes** starts a drafts-only mission. Sending, posting, paying or deleting still needs the
   owner's approval inside the run. **No** is final: stable proposal ids mean the same card never
   returns.
6. After that the watcher engine keeps scanning every 20 minutes (quiet hours and a daily cap
   apply), so new work surfaces as new cards without being asked.

## Rules (from how leading proactive agents behave)

- Watch connected sources; speak up only when something is worth it.
- Prepare the next step before asking, so a yes takes seconds.
- Anything with outside impact waits for approval.
- Cap the noise: three cards at a time, daily cap, quiet hours.
- Learn from No: dismissed offers never come back.
