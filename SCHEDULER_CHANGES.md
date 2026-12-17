# Exact-time schedules on the phone + full-tools routines

## 1. Phone alarms fire at the set second (Android)
- **Alarm-clock alarms** (`VenusCore.armFire`): routine, retry and test alarms use `AlarmManager.setAlarmClock`. Android treats them like the clock app's alarm:
  no Doze throttling, no battery-saver delay. Falls back to a normal exact alarm if that is refused.
- **Wake lock** (`VenusAlarmReceiver`): the phone stays awake until the call to `/api/device/run` is finished (max 60 s). Before, it could fall back asleep mid-call.
- **Fresh login ahead of time**: every sync makes sure the token stays valid for 35+ minutes, so an alarm needs no token refresh round trip.
- **Backup heartbeat** (`VenusSyncJob`): a persisted system job (~15 min) re-arms all alarms if a phone maker's cleaner removed them. Overdue routines are armed for "now".
- **Permission**: `USE_EXACT_ALARM` added next to `SCHEDULE_EXACT_ALARM` (Android 13+ grants it automatically). Play Store releases: check Google's current policy for it; the APK build is fine.
- Boot receiver also listens to `QUICKBOOT_POWERON`.
- The server still claims every occurrence with one lease, so phone and cloud scheduler never run the same routine twice. If the phone is off, the cloud scheduler runs it.
- iPhone: iOS allows no exact background alarms for any app. The cloud scheduler runs the routine on time and the phone gets a notification.
- Note: an alarm-clock alarm shows the small alarm icon in the status bar while one is pending. That is how Android marks these alarms.

## 2. Routines use every tool the agent has
- `mode: "auto"` (the default) now runs the **full agent** (cloud computer `terminal.run`, cloud browser `browser.run`, files, mail, connected apps, tool pack).
  Before, auto guessed from keywords and many routines ran as web-research only. `mode: "lite"` (templates, or set by you) stays web-only.
- The unattended agent is told what it has and to poll `browser.status` before it finishes. Step limit per routine run: 25 -> 40.
- Safety is unchanged: steps that change things (commands, sending, posting, writing) wait for approval unless the routine has `allow_writes` on.
  Set `allow_writes` for routines that must use the computer fully on their own.

## Files
Changed: `mobile/native/android/VenusCore.java`, `VenusAlarmReceiver.java`, `mobile/scripts/prepare-android.mjs`, `lib/routines-server.ts`, `lib/tools/routine.ts`, `lib/routines-core.ts`, `lib/marketplace-core.ts`.
New: `mobile/native/android/VenusSyncJob.java`, `scripts/tests/scheduler-exact.test.mjs`, this file.

## Not device-tested
The Java compiles at syntax level only here (no Android SDK in this environment). Build the APK with the existing GitHub Action, open **Reliability** in the app, switch on exact alarms + unrestricted battery, and press the test alarm.
