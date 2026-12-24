// Run once after `npx cap add android` (the workflow does it). Adds what the plugins and Firebase need to the Android project,
// and installs the native scheduler (mobile/native/android/*.java): exact alarms that run your routines on the phone, on time,
// The computer itself always runs in the cloud (E2B): there is no computer on the phone.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const main = path.join(root, "android", "app", "src", "main");
const manifestPath = path.join(main, "AndroidManifest.xml");
const PKG = "com.agenticvenus.app";

if (!fs.existsSync(manifestPath)) {
  console.error("android/ folder not found. Run `npx cap add android` first.");
  process.exit(1);
}

let xml = fs.readFileSync(manifestPath, "utf8");

// 1. permissions
const PERMS = [
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
  "android.permission.WAKE_LOCK",
  // scheduler: exact alarms, come back after a reboot, and ask to be exempt from battery saving
  "android.permission.SCHEDULE_EXACT_ALARM",
  // NOTE: USE_EXACT_ALARM is deliberately NOT requested: Google Play only allows it for
  // alarm/calendar apps. SCHEDULE_EXACT_ALARM + the in-app reliability screen is the
  // Play-safe route (the user grants it once).
  "android.permission.RECEIVE_BOOT_COMPLETED",
  "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
  // voice chat + dictation inside the app (speech recognition)
  "android.permission.RECORD_AUDIO",
];
for (const p of PERMS) {
  if (!xml.includes(p)) xml = xml.replace("</manifest>", `    <uses-permission android:name="${p}" />\n</manifest>`);
}

// 2. runner service + push defaults + scheduler receivers
const APP_BLOCK = `
        <service android:name="io.capawesome.capacitorjs.plugins.foregroundservice.AndroidForegroundService" android:foregroundServiceType="dataSync" android:exported="false" />
        <receiver android:name="io.capawesome.capacitorjs.plugins.foregroundservice.NotificationActionBroadcastReceiver" android:exported="false" />
        <meta-data android:name="com.google.firebase.messaging.default_notification_icon" android:resource="@drawable/ic_stat_venus" />
        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="venus_alerts" />
`;
if (!xml.includes("AndroidForegroundService")) xml = xml.replace("</application>", APP_BLOCK + "    </application>");

const SCHED_BLOCK = `
        <receiver android:name=".VenusAlarmReceiver" android:exported="false" />
        <service android:name=".VenusSyncJob" android:permission="android.permission.BIND_JOB_SERVICE" android:exported="false" />
        <receiver android:name=".VenusBootReceiver" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
                <action android:name="android.intent.action.QUICKBOOT_POWERON" />
                <action android:name="android.intent.action.TIMEZONE_CHANGED" />
                <action android:name="android.intent.action.TIME_SET" />
                <action android:name="android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED" />
            </intent-filter>
        </receiver>
`;
if (!xml.includes(".VenusAlarmReceiver")) xml = xml.replace("</application>", SCHED_BLOCK + "    </application>");


// 2b. rich buddy notifications: our messaging service replaces the plugin's plain one
// (data-only pushes -> MessagingStyle with round buddy avatar). tools:node remove stops
// the Capacitor plugin service from also claiming MESSAGING_EVENT.
if (!xml.includes("VenusMessagingService")) {
  if (!xml.includes("xmlns:tools")) xml = xml.replace("<manifest", '<manifest xmlns:tools="http://schemas.android.com/tools"');
  const MSG_BLOCK = `
        <service android:name=".VenusMessagingService" android:exported="false">
            <intent-filter>
                <action android:name="com.google.firebase.MESSAGING_EVENT" />
            </intent-filter>
        </service>
        <service android:name="com.capacitorjs.plugins.pushnotifications.MessagingService" tools:node="remove" />
`;
  xml = xml.replace("</application>", MSG_BLOCK + "    </application>");
  fs.writeFileSync(manifestPath, xml);
}

// 3. the login link agenticvenus://auth?code=...
const FILTER = `            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="agenticvenus" android:host="auth" />
            </intent-filter>
`;
if (!xml.includes('android:scheme="agenticvenus"')) xml = xml.replace("</activity>", FILTER + "        </activity>");

// 3b. keyboard: resize the WebView when the keyboard opens, so the message
// box rides just above it instead of hiding behind it (adjustPan would
// only slide the page and can leave the composer covered).
if (/android:windowSoftInputMode="[^"]*"/.test(xml)) {
  xml = xml.replace(/android:windowSoftInputMode="[^"]*"/, 'android:windowSoftInputMode="adjustResize"');
} else {
  xml = xml.replace(/(<activity[^>]*android:name="\.MainActivity")/, '$1 android:windowSoftInputMode="adjustResize"');
}

fs.writeFileSync(manifestPath, xml);

// 4. the small white notification icon
const drawable = path.join(main, "res", "drawable");
fs.mkdirSync(drawable, { recursive: true });
fs.writeFileSync(
  path.join(drawable, "ic_stat_venus.xml"),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FFFFFFFF" android:fillType="evenOdd" android:pathData="M12,2 C7.6,2 4,5.6 4,10 L4,22 L6.7,20 L9.3,22 L12,20 L14.7,22 L17.3,20 L20,22 L20,10 C20,5.6 16.4,2 12,2 Z M9,8 L10.6,8 L10.6,12 L9,12 Z M13.4,8 L15,8 L15,12 L13.4,12 Z" />
</vector>
`
);

// 5. the native scheduler: copy the Java files next to MainActivity and register the plugins
const javaDir = path.join(main, "java", ...PKG.split("."));
fs.mkdirSync(javaDir, { recursive: true });
const srcDir = path.join(root, "native", "android");
for (const f of fs.readdirSync(srcDir).filter((n) => n.endsWith(".java"))) {
  fs.copyFileSync(path.join(srcDir, f), path.join(javaDir, f));
}
fs.writeFileSync(
  path.join(javaDir, "MainActivity.java"),
  `package ${PKG};

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VenusSchedulerPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`
);

if (!fs.existsSync(path.join(root, "android", "app", "google-services.json"))) {
  console.warn("WARNING: android/app/google-services.json is missing, push notifications will not work.");
}
// 6. app icon and splash screen (ready-made files in mobile/assets)
const res = path.join(main, "res");
for (const d of fs.readdirSync(res)) {
  if (d.startsWith("drawable")) fs.rmSync(path.join(res, d, "splash.png"), { force: true });
}
fs.cpSync(path.join(root, "assets", "android"), res, { recursive: true });

// 7. version: the name comes from package.json, the number goes up with every workflow run (Play Store needs that)
const gradlePath = path.join(root, "android", "app", "build.gradle");
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
// versionCode = minutes since 1970: always bigger than any earlier build (even from another repo or run counter),
// so Android never says "downgrade" (INSTALL_FAILED_VERSION_DOWNGRADE shows up only as "App not installed").
const versionCode = Math.floor(Date.now() / 60000);
const gradle = fs.readFileSync(gradlePath, "utf8")
  .replace(/versionCode \d+/, `versionCode ${versionCode}`)
  .replace(/versionName "[^"]*"/, `versionName "${version}"`);
fs.writeFileSync(gradlePath, gradle);

// 8. fixed signing key: every build gets the SAME signature, so a new APK installs over the old app.
// (A random key per run is the usual reason for "App not installed".)
{
  let g = fs.readFileSync(gradlePath, "utf8");
  if (!g.includes("venus-debug.keystore")) {
    const block = `    signingConfigs {
        debug {
            storeFile file("../../signing/venus-debug.keystore")
            storePassword "android"
            keyAlias "androiddebugkey"
            keyPassword "android"
        }
    }
`;
    if (/^\s*buildTypes\s*\{/m.test(g)) g = g.replace(/^(\s*)buildTypes\s*\{/m, (m) => block + m);
    else throw new Error("buildTypes not found in app/build.gradle, cannot set the signing key");
    fs.writeFileSync(gradlePath, g);
  }
}

// 9. build-tools 35 (matches compileSdk/targetSdk 35). Without this AGP asks for
// build-tools 34 and a machine with only 35 installed fails with a licence error.
{
  const rootGradle = path.join(root, "android", "build.gradle");
  let g = fs.readFileSync(rootGradle, "utf8");
  if (!g.includes("buildToolsVersion")) {
    g += `\nallprojects {\n    afterEvaluate { project ->\n        if (project.hasProperty("android")) project.android.buildToolsVersion = "35.0.0"\n    }\n}\n`;
    fs.writeFileSync(rootGradle, g);
  }
}

// 10. VenusMessagingService extends FirebaseMessagingService, but the push plugin
// only brings firebase-messaging as its own implementation dependency, so the app
// module cannot compile against it. Add it to the app too (same version as plugin).
{
  let g = fs.readFileSync(gradlePath, "utf8");
  if (!g.includes("firebase-messaging")) {
    g = g.replace(
      "dependencies {",
      "dependencies {\n    implementation \"com.google.firebase:firebase-messaging:24.1.0\""
    );
    fs.writeFileSync(gradlePath, g);
  }
}

// the offline screen needs the website address for its "Try again" button
const offline = path.join(root, "www", "index.html");
const appUrl = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
if (appUrl) fs.writeFileSync(offline, fs.readFileSync(offline, "utf8").replace(/__APP_URL__|https:\/\/(?:www\.)?agenticvnus\.xyz\/app-login|https:\/\/app\.agenticvnus\.xyz\/app-login/, appUrl + "/app-login"));

console.log("Android project prepared (scheduler installed).");
