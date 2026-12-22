# Buddy notifications

Every alert looks like a message from the chat's coworker: buddy name as title,
round buddy avatar (`/api/buddy-avatar?c=<colour>` PNG), AgenticVenus logo badge,
tap opens that chat. No buddy -> AgenticVenus name + logo.

- **Android**: server sends data-only FCM; `mobile/native/android/VenusMessagingService.java`
  draws a MessagingStyle notification (round buddy large icon, small logo icon).
  Channels: `venus_chat`, `venus_proactive`, `venus_routines`, `venus_alerts`.
  Needs a new app build (prepare-android registers the service).
- **iOS**: APNs alert with `mutable-content`, thread-id and avatar image.
  `mobile/native/ios/NotificationService.swift` attaches the avatar; the round
  sender-avatar (communication notification) needs the Xcode extension target +
  Communication Notifications entitlement — see `mobile/native/ios/README.md`.
- **Web/PWA**: `public/sw.js` shows icon = buddy avatar, badge = logo, sets the
  home-screen badge, and tap opens that chat. It also caches the offline shell
  (network-first navigation, `/offline.html` fallback) and cleans old caches on
  update. **No setup**: the server auto-provisions its VAPID keypair on first
  use and stores it in Firestore `ops/vapid` (Admin SDK only; rules deny all
  browser access; the private key never leaves the server). Setting
  `VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY` in the environment overrides the
  stored pair. The browser fetches the public key from `GET /api/web-push`
  (signed-in only). Permission is asked only from an explicit tap — Settings →
  Notifications → "Turn on notifications", or the one-time prompt after 60s in
  the dashboard — never on app open; already-granted devices re-subscribe
  silently. iOS: web push works only from the installed home-screen app on
  iOS 16.4+ (Add to Home Screen first); a Safari tab cannot subscribe.

Payload builder: `lib/notification-core.ts`. Tests:
`scripts/tests/notification-buddy.test.mjs`, `scripts/tests/pwa.test.mjs`.
