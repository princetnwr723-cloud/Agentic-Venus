# Canva connector: get the Client ID and Client Secret

AgenticVenus has two ways to connect Canva:

1. **Canva MCP (no setup)**: Connectors → Custom → type `canva` → Sign in. Nothing to configure.
2. **Canva Connect API (official OAuth app)**: Connectors → Apps → **Canva** → Connect. This needs a Client ID and Client Secret, set once by the site owner (steps below).

If `CANVA_CLIENT_ID` is not set, "connect canva" in the chat quietly falls back to the Canva MCP.

## Steps

1. Open the Canva developer portal: https://www.canva.com/developers/ and sign in with the Canva account that will own the app.
2. **Your integrations → Create an integration → Public** (anyone can connect their own Canva account). Name it e.g. `AgenticVenus`.
   - Canva may ask you to turn on **multi-factor authentication** for your account first. Do that, then continue.
3. Open the integration → **Scopes**. Tick these (they match `lib/tools/oauth-catalog.ts`):
   `profile:read`, `design:meta:read`, `design:content:read`, `design:content:write`, `asset:read`, `asset:write`, `folder:read`, `folder:write`.
4. Open **Authentication** (Configuration) → **Authorized redirects** → add exactly:
   `https://bridge.agenticvnus.xyz/api/connectors/oauth/callback` (bridge host — public web is landing only, the app is native-only)
   (If you set `OAUTH_REDIRECT_URI` in the server environment, add that exact URL instead. For local testing add `http://127.0.0.1:3000/api/connectors/oauth/callback`.)
5. On the same Authentication page copy the **Client ID**, then press **Generate secret** and copy the **Client Secret** immediately (Canva shows it only once).
6. In your server / bridge environment variables, add:

   | Name | Value |
   |---|---|
   | `CANVA_CLIENT_ID` | the Client ID |
   | `CANVA_CLIENT_SECRET` | the Client Secret |

7. **Redeploy** (Deployments → ⋯ → Redeploy). Env vars only apply to new deployments.
8. In AgenticVenus: dashboard → plug icon (Connectors) → Apps → **Canva** → Connect → approve on Canva's page. The card shows "Connected as <your Canva name>".

## Notes

- The integration starts in **development mode**: only you (the owner) and your team can authorize it. To let any user connect, submit it for review in the developer portal (**Submit for review**).
- Canva requires PKCE and sends the client credentials as a Basic header. Both are already handled for provider `canva`.
- The agent gets one tool, `oauth_canva.request`, limited to `api.canva.com` (base `https://api.canva.com/rest/v1`).
- "Token exchange failed" usually means the redirect URI in step 4 differs from the one the app sent, or the secret was copied wrongly.
