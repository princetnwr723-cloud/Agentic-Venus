# Connectors with Composio

Every connector in AgenticVenus is a [Composio](https://composio.dev) app (about a thousand: Gmail, Google Sheets, Slack, Notion, GitHub, HubSpot, Shopify, YouTube ...).
The old OAuth / MCP / API-key connectors were removed.

## Setup (one time)
1. Create a key at <https://platform.composio.dev> (Settings → API keys).
2. Add it to Your server / bridge environment variables as `COMPOSIO_API_KEY`, then redeploy.
3. Composio managed sign-in needs nothing else. (Own OAuth app credentials are optional and live in the Composio dashboard.)

## Two places to connect
| Where | What it does |
| --- | --- |
| **Connectors** in the sidebar (`/connectors`) | Switches an app on for **all chats** (universal). Every coworker, including new ones, gets its tools. |
| **Connectors** inside a chat (plug icon in the chat menu) | Switches an app on for **this chat only**, or shares it with all chats from the app's panel. |

Signing in happens once per app on Composio's own page. The sign-in belongs to the owner (`user_id` = Firebase uid), so it is shared by every chat; the switches decide which chats may use it.

## How the agent sees it
- Apps that are switched on and signed in add their most useful tools to the tool list as `composio_<app>.<TOOL_NAME>`.
- `composio.search {query, app?}` finds any other tool of a connected app, `composio.run {tool, args}` runs it.
- `composio.connect {app}` shows the owner a Connect button in the chat. "connect gmail" typed in the chat does the same.
- Reads run at once. Anything that sends, creates, changes or deletes asks the owner first (unless "Ask me before changes" is turned off for that app in that chat).

## Where the code is
- `lib/composio.ts` — Composio REST client (apps, tools, sign-in links, execution)
- `lib/composio-store.ts` — which chats may use which app (chat keys `composio:<app>` and `users/{uid}/prefs/composio`)
- `lib/tools/composio-tools.ts` — the agent tools
- `app/api/composio/route.ts` — one endpoint for the screens
- `components/connectors/*`, `app/connectors/page.tsx`, `components/dashboard/ConnectCard.tsx` — UI
