// Public web (apex + www + /free) is landing only; the app lives inside this
// Android app (bundled shell + bridge/Firebase backend), never on the web.
// APP_URL is a local-dev shell override only; no remote app host by default.
const url = String(process.env.APP_URL || "").trim().replace(/\/+$/, "");

module.exports = {
  appId: "com.agenticvenus.app",
  appName: "AgenticVenus",
  webDir: "www",
  backgroundColor: "#0a0a0b",
  // Bundled shell by default; remote shell only when APP_URL is set for dev.
  ...(url ? { server: {
    url: url + "/app-login?app=1",
    androidScheme: "https",
    errorPath: "index.html",
    allowNavigation: [new URL(url).hostname],
  } } : {}),
  android: {
    allowMixedContent: false,
    // Android 15+ draws apps edge-to-edge: keep the page clear of the status bar and the gesture bar
    adjustMarginsForEdgeToEdge: "force",
  },
  plugins: {
    PushNotifications: { presentationOptions: ["badge", "sound", "alert"] },
  },
};