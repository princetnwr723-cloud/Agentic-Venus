# iOS buddy notifications — Notification Service Extension

Goal: a push from a coworker ("Inbox Manager") looks like a message from a
person — circular buddy avatar on the left, small AgenticVenus logo badge —
instead of a plain system alert. Preview mock:
`your_files/notification-buddy-preview.png` (illustration, not a screenshot).

**Honest status:** `NotificationService.swift` in this folder is a template.
It does **nothing** until someone with a Mac adds the extension target in
Xcode, enables the capability, and signs a build. There is no way to ship
this from the web deploy or from `prepare-ios.mjs` alone — Apple requires
the extension to be a real, signed target inside the app bundle. This code
has not been compiled here (no Xcode in this environment); expect to fix
small things on first build in Xcode.

## What already exists (server side)

- The server builds every notification with the buddy's name + avatar
  (`lib/notification-core.ts`): title = buddy name, and the data payload
  carries `avatarUrl` (PNG from `/api/buddy-avatar`), `badgeUrl`,
  `buddyName`, `chatId`, `kind`, `url`.
- The push is sent with `mutable-content: 1` in the APNs payload, which is
  what wakes this extension before iOS shows the notification. Without
  `mutable-content`, the extension never runs.
- `mobile/scripts/prepare-ios.mjs` copies this folder's template files into
  `ios/App/NotificationService/` when the generated `ios/` project exists,
  so the files are in place when you open Xcode. Copying files does **not**
  create the Xcode target — that step is manual (below) and only needs
  doing once; afterwards commit the generated `ios/` project (or re-add
  the target after each `npx cap add ios`, since Capacitor regenerates it).

## One-time setup in Xcode (needs a Mac + Apple Developer account)

1. Generate the iOS project if needed: in `mobile/`, `npx cap add ios`,
   then `node scripts/prepare-ios.mjs` (copies the template into
   `ios/App/NotificationService/`).
2. Open `ios/App/App.xcworkspace` in Xcode.
3. **Add the extension target:** File → New → Target → *Notification
   Service Extension*. Name it exactly `NotificationService`. When Xcode
   asks to activate the scheme, you can say no. This creates a
   `NotificationService` group with its own `NotificationService.swift`
   and `Info.plist` — replace the generated Swift file's contents with
   this template (or point the target at the copied file and delete the
   generated one; keep exactly one copy in the target).
   - The extension's `Info.plist` must keep
     `NSExtensionPointIdentifier = com.apple.usernotifications.service`
     and `NSExtensionPrincipalClass` pointing at the class
     (`$(PRODUCT_MODULE_NAME).NotificationService`). Xcode's template sets
     these; don't remove them.
   - Deployment target: iOS 15+ for Communication Notifications; the
     attachment fallback in the template also works on older versions.
4. **Communication Notifications capability (main app target):**
   select the `App` target → Signing & Capabilities → + Capability →
   *Communication Notifications*. This adds the entitlement
   `com.apple.developer.usernotifications.communication` to the app.
   - This is the entitlement that allows the circular sender avatar with
     the app-icon badge. Without it, `content.updating(from:)` in the
     template throws, and the extension silently falls back to attaching
     the avatar as a thumbnail (right side / expanded view) — still
     better than nothing, but not the Messages-style look.
   - Apple may require the capability to be enabled for the App ID in the
     Apple Developer portal too; Xcode's automatic signing usually syncs
     it. If signing complains, enable it on the App ID there and let Xcode
     regenerate provisioning profiles.
5. **Intent declaration (main app `Info.plist`):** add
   `NSUserActivityTypes` containing `INSendMessageIntent` if it isn't
   there, so iOS accepts the intent donation the template makes.
6. **Push Notifications capability (main app target):** Signing &
   Capabilities → + Capability → *Push Notifications* (adds
   `aps-environment`), plus *Background Modes* → *Remote notifications*
   if not already present (Capacitor/Firebase setups usually have these).
7. **APNs key in Firebase:** Apple Developer portal → Certificates,
   Identifiers & Profiles → Keys → create a key with *Apple Push
   Notifications service (APNs)* enabled, download the `.p8` once, then
   Firebase Console → Project settings → Cloud Messaging → Apple app
   configuration → upload the APNs Authentication Key with its Key ID and
   your Team ID. Without this, FCM cannot deliver to iOS at all —
   no extension trick fixes that.
8. **Signing:** both the `App` target and the `NotificationService`
   target need the same team; the extension's bundle ID must be the app's
   bundle ID plus a suffix (e.g. `com.agenticvenus.app.NotificationService`,
   which Xcode generates by default). Automatic signing is fine. The
   extension is embedded in the app automatically ("Embed App Extensions"
   build phase) — verify it exists if notifications arrive unmodified.
9. Build to a **real iPhone** (push does not work in the Simulator),
   allow notifications, and send yourself a proactive/chat push. Check:
   buddy avatar + logo badge (communication style), or avatar thumbnail
   (fallback). If you only get the thumbnail, the entitlement in step 4
   is missing/not provisioned. If you get no avatar at all, check that
   the payload really has `mutable-content: 1` and a reachable HTTPS
   `avatarUrl`, and that the extension target is embedded.

## Limits, plainly

- **No entitlement, no person-style avatar.** The circular avatar + badge
  is Apple's Communication Notifications UI; there is no other supported
  way to get it. The attachment fallback is the ceiling without it.
- **The badge is the app icon.** iOS draws your app icon as the small
  badge automatically; you cannot substitute a different badge image.
  (`badgeUrl` in the payload is for Android/web, where we control it.)
- **Avatar must download fast.** The extension gets ~30 seconds total;
  the template caps the download at ~15s and delivers the plain
  notification on any failure. Keep `/api/buddy-avatar` fast and cached.
- **Regenerating `ios/` wipes the target.** `npx cap add ios` recreates
  the project; `prepare-ios.mjs` re-copies the template files but cannot
  re-create the Xcode target/entitlements. Commit the configured `ios/`
  folder to avoid redoing steps 3–6.
- **Untested on device.** Written against the documented iOS 15+
  `UNNotificationServiceExtension` / `INSendMessageIntent` APIs, but not
  compiled or run here. First Xcode build + real-device push is the test.
