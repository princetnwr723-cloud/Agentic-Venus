# Team memory v2

The team now has a long-term memory per team chat (`users/{uid}/teams/{chatId}/group/mem`, at most 400 short items).
Rules live in `lib/team-memory-core.ts` (pure, tested in `scripts/tests/team-memory.test.mjs`), storage in `lib/team-memory-server.ts`.

- **What is stored**: facts, preferences, decisions, contacts, lessons, and *episodes* (one line per finished piece of work, written by code, so "last time we found ..." works without anyone writing a note).
- **How it is written**: the owner says "remember that ..." / "yaad rakho ki ..." (and "forget ..." / "bhool jao ..."); members add `MEM: <kind> | <text>` or `NOTE:` / `PIN:` lines; every finished work run and every team step adds an episode. Secrets (keys, passwords, card numbers) are never stored. Runs that read outside content keep only "X did Y", never the outside text.
- **How it is recalled**: for every answer, work run and team step, pinned items and strong preferences/decisions are always on; the rest is ranked by relevance to the current task (BM25 + fuzzy), recency (episodes fade in ~10 days, preferences in ~2 years) and weight, inside an 1800-character budget. Near-duplicates merge and gain weight; when full, the weakest unpinned item leaves.
- **Memory tab** (Team panel): add, pin, forget; see past work.

## Team members and tools
Every work run has the owner's connected apps (Composio): any member (writers, analysts, mail, calendar included) can get a work run when the router decides the message needs real tools. The browser/computer, code, video and research members stay the default for those jobs. Finished runs show the tool-logo chips and findings cards (`vrun` / `vfeed`) in the group chat too.

## Connectors
No-auth apps (Hacker News ...) are switched on without any sign-in (Composio refuses an auth config for them). Apps that ask for an API key get a custom auth config so the hosted page can collect the key; apps with no ready-made sign-in get a clear message instead of a raw Composio error.
