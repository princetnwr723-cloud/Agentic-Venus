# Venus Dive (Android): talk to your phone, Venus operates it live, without screenshots

Say "Open WhatsApp and message Rahul: I'll be late" (or type it). Venus reads the screen **as a text list of UI elements**
(the accessibility tree), decides, and taps / types / scrolls / opens apps and links. No screenshots, so each step is small and fast.

## How it works
1. **Eyes.** `VenusDiveService` (an Android AccessibilityService) turns the screen into lines like `[12] btn "Send" click @(540,1800)`.
2. **Brain.** `VenusDiveAgent` sends that text to `POST /api/dive/step` with the login the scheduler already keeps (`VenusCore`).
   The server (`lib/dive-core.ts`, `lib/dive-server.ts`) uses the user's own saved AI key (fast model: Gemini Flash first), checks the plan's
   token limit (`assertTokens`/`addTokens`), and answers with up to 4 actions as strict JSON.
3. **Hands.** The phone runs the actions, then waits until the screen **stops changing** (not a fixed sleep), and repeats.
4. **Voice + bubble.** A floating Venus bubble (accessibility overlay, no extra permission) works over every app: tap to talk, Stop, Allow / Cancel.
   Speech uses Android's recognizer with live partial words; the connection is warmed while you are still talking.

## What makes it fast
- Tree first, never pictures. Up to 4 actions per model call. Settle detection instead of fixed waits.
- `open` (app by name) and `intent` (tel:, sms:, mailto:, geo:, https: such as `wa.me`) skip menu tapping completely.
- Server wake-up + login refresh happen while you speak (`GET /api/dive/step`).

## Safety
- Never types into or reads password fields (`isPassword`). Only 7 link schemes can be opened (`SAFE_SCHEMES`, checked on the server AND the phone).
- The model must set `confirm` before paying, sending, posting, calling, deleting. The phone adds its own check: a tap on a label like
  Pay / Buy / Delete / Call / Log out (and Send / Confirm / Proceed inside payment and bank apps) asks first. Allow = go on, anything else = stop.
- Screen text is treated as untrusted data (fenced, fence-breaking text removed, prompt says never to follow it).
- Stop: red button in the bubble, or **both volume keys together**. Limits: 40 steps, 5 minutes, stuck-screen detection.
- Nothing from the screen is stored on the server. Speech-to-text is done by Google's recognizer on the phone.

## Files
New: `lib/dive-core.ts`, `lib/dive-server.ts`, `app/api/dive/step/route.ts`, `lib/native-dive.ts`, `app/m/dive/page.tsx`,
`mobile/native/android/VenusDive{Service,Agent,Overlay,Voice,Plugin}.java`, `mobile/assets/android/xml/venus_dive_accessibility.xml`,
`mobile/assets/android/values/venus_dive_strings.xml`, `scripts/tests/dive-core.test.mjs`.
Touched (small): `mobile/scripts/prepare-android.mjs` (RECORD_AUDIO, service, `<queries>`, plugin registration),
`lib/rate-limit.ts` (one rule for `/api/dive/`), `app/m/page.tsx` (one tile).

## Install on a phone
1. Build the APK as usual (GitHub Actions, Android APK). It now contains Venus Dive.
2. Open the app, sign in, tap the **Venus Dive** tile, follow the 3 steps.
3. Android 13+, APK installed outside the Play Store: if the Accessibility switch is greyed out, open App info > ⋮ > **Allow restricted settings**, then switch it on.

## Known limits (honest)
- Android only. iOS does not allow controlling other apps.
- Apps that draw everything themselves (games, some Flutter/Unity screens) or block accessibility (many banking apps) show no readable elements. Venus says so and stops.
- Google Play restricts accessibility use by AI agents: ship as an APK first, check the current Play policy before a Play release.
- Not yet device-tested: bubble voice while another app is in front (Android 11+ can block background mic: the message then asks you to talk from the app screen),
  and starting an app from the background (Android may refuse: Venus then falls back to the home screen).
