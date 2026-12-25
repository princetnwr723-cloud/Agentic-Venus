// APP_URL overrides the website if needed (no slash at the end); default is the live site,
// so a plain local build works without setting anything.
const url = (process.env.APP_URL || "https://www.agenticvnus.xyz").trim().replace(/\/+$/, "");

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
    // Claude-like shell: dark splash held until chat paints, no website flash.
    SplashScreen: { launchShowDuration: 0, launchAutoHide: false, backgroundColor: "#0a0a0b", showSpinner: false },
    Keyboard: { resize: "native", resizeOnFullScreen: true },
  },
};