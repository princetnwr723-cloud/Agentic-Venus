// APP_URL overrides the app host if needed (no slash at the end); default is the app host
// (app.agenticvnus.xyz, NOT www = landing), so a plain local build works without setting anything.
const url = (process.env.APP_URL || "https://app.agenticvnus.xyz").trim().replace(/\/+$/, "");

module.exports = {
  appId: "com.agenticvenus.app",
  appName: "AgenticVenus",
  webDir: "www",
  backgroundColor: "#0a0a0b",
  server: {
    url: url + "/app-login?app=1",
    androidScheme: "https",
    // shown when the website cannot be reached (no internet)
    errorPath: "index.html",
    allowNavigation: [new URL(url).hostname],
  },
  android: {
    allowMixedContent: false,
    // Android 15+ draws apps edge-to-edge: keep the page clear of the status bar and the gesture bar
    adjustMarginsForEdgeToEdge: "force",
  },
  plugins: {
    PushNotifications: { presentationOptions: ["badge", "sound", "alert"] },
  },
};