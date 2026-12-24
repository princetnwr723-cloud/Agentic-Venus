import { initializeApp, getApps, getApp, type FirebaseOptions } from "firebase/app";
import { browserLocalPersistence, browserPopupRedirectResolver, browserSessionPersistence, getAuth, indexedDBLocalPersistence, initializeAuth, type Auth } from "firebase/auth";
import { getFirestore } from "firebase/firestore";

// All values come from env vars so real keys never live in the repo.
// Set these in .env.local for local dev and in your server environment →
// Settings → Environment Variables for deploys. See .env.local.example.
const firebaseConfig: FirebaseOptions = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

export const firebaseApp = getApps().length
  ? getApp()
  : initializeApp(firebaseConfig);

// Safari (iPad, iPhone, private tabs) can hang on IndexedDB, and then sign-in never reports back and every page stays on "Loading".
// So try IndexedDB first, then localStorage, then the tab's session storage.
function makeAuth(): Auth {
  if (typeof window === "undefined") return getAuth(firebaseApp);
  try {
    return initializeAuth(firebaseApp, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(firebaseApp); // already initialised (hot reload)
  }
}
export const auth = makeAuth();
export const db = getFirestore(firebaseApp);