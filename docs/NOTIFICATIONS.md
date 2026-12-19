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
- **Web/PWA**: `public/sw.js` shows icon = buddy avatar, badge = logo.
  Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
  (`npx web-push generate-vapid-keys`) to switch it on.

Payload builder: `lib/notification-core.ts`. Tests: `scripts/tests/notification-buddy.test.mjs`.
