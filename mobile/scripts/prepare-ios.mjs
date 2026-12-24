// Run once after `npx cap add ios` (the iOS workflow does it). Adds the login link agenticvenus://auth to the iPhone/iPad app.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const plistPath = path.join(root, "ios", "App", "App", "Info.plist");

// Notification Service Extension template (buddy avatar on pushes): copy the
// template files next to the generated project so they're ready to add as an
// Xcode target (see native/ios/README.md — copying alone does not create the
// target). Guarded: silently skipped when ios/ doesn't exist yet, and any
// copy error is logged, never fatal.
try {
  const templateDir = path.join(root, "native", "ios");
  const iosDir = path.join(root, "ios");
  if (fs.existsSync(iosDir) && fs.existsSync(templateDir)) {
    const destDir = path.join(iosDir, "App", "NotificationService");
    fs.mkdirSync(destDir, { recursive: true });
    for (const file of ["NotificationService.swift", "README.md"]) {
      const src = path.join(templateDir, file);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(destDir, file));
    }
    console.log("NotificationService template copied to ios/App/NotificationService/ (add the extension target in Xcode — see its README).");
  }
} catch (err) {
  console.error("NotificationService template copy skipped:", err?.message || err);
}

if (!fs.existsSync(plistPath)) {
  console.error("ios/App/App/Info.plist not found. Run `npx cap add ios` first.");
  process.exit(1);
}

let plist = fs.readFileSync(plistPath, "utf8");

if (!plist.includes("<string>agenticvenus</string>")) {
  const urlTypes = `\t<key>CFBundleURLTypes</key>
\t<array>
\t\t<dict>
\t\t\t<key>CFBundleURLName</key>
\t\t\t<string>com.agenticvenus.app</string>
\t\t\t<key>CFBundleURLSchemes</key>
\t\t\t<array>
\t\t\t\t<string>agenticvenus</string>
\t\t\t</array>
\t\t</dict>
\t</array>
`;
  if (plist.includes("<key>CFBundleURLTypes</key>")) {
    // the template already has a list: add our scheme as one more entry
    plist = plist.replace(
      "<key>CFBundleURLTypes</key>\n\t<array>",
      `<key>CFBundleURLTypes</key>\n\t<array>\n\t\t<dict>\n\t\t\t<key>CFBundleURLSchemes</key>\n\t\t\t<array>\n\t\t\t\t<string>agenticvenus</string>\n\t\t\t</array>\n\t\t</dict>`
    );
  } else {
    plist = plist.replace(/<\/dict>\s*<\/plist>\s*$/, urlTypes + "</dict>\n</plist>\n");
  }
  fs.writeFileSync(plistPath, plist);
}
// app icon and splash screen
const xc = path.join(root, "ios", "App", "App", "Assets.xcassets");
for (const [set, file] of [["AppIcon.appiconset", "icon.png"], ["Splash.imageset", "splash.png"]]) {
  for (const f of fs.readdirSync(path.join(xc, set)).filter((n) => n.endsWith(".png"))) {
    fs.copyFileSync(path.join(root, "assets", file), path.join(xc, set, f));
  }
}

// no custom encryption (only HTTPS): skips the export question on every upload
const info = fs.readFileSync(plistPath, "utf8");
if (!info.includes("ITSAppUsesNonExemptEncryption")) {
  fs.writeFileSync(plistPath, info.replace(/<\/dict>\s*<\/plist>\s*$/, "\t<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>\n</dict>\n</plist>\n"));
}

// the offline screen needs the website address for its "Try again" button
const offline = path.join(root, "www", "index.html");
const appUrl = (process.env.APP_URL || "").trim().replace(/\/+$/, "");
if (appUrl) fs.writeFileSync(offline, fs.readFileSync(offline, "utf8").replace(/__APP_URL__|https:\/\/(?:www\.)?agenticvnus\.xyz\/app-login|https:\/\/app\.agenticvnus\.xyz\/app-login/, appUrl + "/app-login"));

console.log("iOS project prepared (login link added).");
