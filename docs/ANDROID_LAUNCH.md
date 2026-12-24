# Android launch checklist (AgenticVenus)

## Done in code
- [x] Venus Dive removed completely (no Accessibility service — Play policy safe)
- [x] USE_EXACT_ALARM not requested (Play restricted); exact alarms via user grant
- [x] App name "AgenticVenus", package com.agenticvenus.app, Capacitor 7 (target API 35)
- [x] Icons, splash, notification icon, login deep link (agenticvenus://auth)
- [x] Privacy policy page (/privacy), terms (/terms), account export/delete (/account)
- [x] Gumroad payments live in code (docs/GUMROAD_SETUP.md)
- [x] Play assets: docs/play-store/icon-512.png, feature-graphic-1024x500.png
- [x] GitHub workflow builds APK + signed .aab when keystore secrets exist (.github/workflows/android.yml)

## Owner steps (one time)
1. Play Console account ($25) → create app "AgenticVenus", package com.agenticvenus.app.
2. Upload key: `keytool -genkeypair -v -keystore release.jks -alias venus -keyalg RSA -keysize 2048 -validity 10000`
   Keep release.jks + passwords safe forever. Add GitHub secrets:
   GOOGLE_SERVICES_JSON (Firebase Android app) — no APP_URL: the shell is
   bundled in the app, backend is bridge + Firebase; apex/www//free are landing only,
   ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD.
3. Run GitHub Actions → "Android APK" → download venus-android-playstore (.aab).
4. Store listing: short/full description, icon + feature graphic (docs/play-store/),
   phone screenshots (take from the app: Main chat, sidebar, plans, routines),
   privacy policy URL https://www.agenticvnus.xyz/privacy, category Productivity.
5. Data safety form: account email, user content (chats/files), app activity;
   data encrypted in transit; users can delete account at /account.
6. Declarations: exact alarm (SCHEDULE_EXACT_ALARM — routines/reminders),
   foreground service dataSync (long agent tasks), notifications.
7. Gumroad: 3 membership products + Ping URL + env (docs/GUMROAD_SETUP.md).
   Note: Play policy — digital subscriptions sold inside the app normally must use
   Google Play Billing. Gumroad checkout opens in the browser; if Play review objects,
   either use Play Billing for Android or keep paid-plan purchase on the website only.
8. Internal testing track first: install the .aab build on your phone, sign in,
   run a task, switch pages mid-task, buy/cancel a plan, then promote to production.

## Store listing draft
Short: "AI teammates that finish the work — chat, browser, routines and follow-ups."
Full: AgenticVenus gives you a team of AI coworkers. Give a job in the Main chat
and it works on the server while you do other things: research, inbox and invoice
follow-ups, lead chasing, websites, documents and scheduled routines. Nothing is
sent or spent without your approval. Bring your own AI key; paid plans include a
cloud computer.
