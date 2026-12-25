# Tijori Page — keys daalne ki jagah

Prince ka sawal tha: "kha daalunga, isko koi UI hai kya?" — abb hai: **`/tijori`**

## Kahan hai
- App ke andar: **agenticvnus.xyz/tijori** (www par bhi wahi landing se app login ke baad)
- Pehle apni profile se sign in, phir tijori khulti hai.
- **Owner tijori** tab Prince ko dikhta hai: server check OWNER_EMAILS/OWNER_UIDS, plus
  built-in recognition of Prince's login emails (SHA-256 hashes in `lib/owner.ts`, tab
  visibility only). Agar tab kabhi na dikhe: **`/tijori?owner=1`** kholo — tab hamesha
  dikhega, vault apne uid ke neeche hi seal hota hai, koi extra privilege nahi milta.
- **My keys** tab har user ko: uski apni API key, Prince bhi nahi khol sakta.

## Kaise kaam karta hai
1. Passphrase sentence rakho (12+ characters) → recovery code ek baar dikhega, kagaz par offline likho.
2. Har key ke saamne value paste karo → **Save**. Value browser me hi AES-256-GCM se seal hoti hai
   (PBKDF2 600k), Firebase me sirf sealed box jata hai (`users/{uid}/tijori/owner|user`).
3. **Test** = sealed box khul raha hai ya nahi, value dikhti nahi.
4. **Rotate** = nayi value, version badhta hai, purani **Rollback** ke liye rakhi rehti hai.
5. 5 minute me auto-lock, page chhodo to bhi lock. Value kabhi log/chat/screen par nahi.
6. Format agent-machine vault (`services/agent-machine/vault.mjs`) se compatible hai —
   machine wahi box passphrase/machine-key se kholti hai. Test: `scripts/tests/tijori-page.test.mjs`.

## Owner keys (required pehle)
FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, FIREBASE_API_KEY,
E2B_API_KEY, WHOP_API_KEY, WHOP_WEBHOOK_SECRET, WHOP_PLAN_PRO/PLUS/MAX, RESEND_API_KEY.
Optional: RESEND_WEBHOOK_SECRET, RESEND_DOMAIN, COMPOSIO_API_KEY, SEARCH_API_KEY,
ROUTINE_RUNNER_SECRET, CRON_SECRET, OWNER_EMAILS. Custom naam bhi add ho sakta hai.
Model key owner ki nahi — trial me bhi user ki key (Prince, 24 Dec).

## Page gayab — one-time setup (Prince, 25 Dec)
- Last required owner key save hote hi page **band** ho jata hai: `/tijori` abb sab ke
  liye **404**, Prince ke liye bhi. Koi nahi dekh sakta. (Server state:
  Firestore `ops/tijoriSetup` = complete:true, enabled:false.)
- Optional keys daalni hain to required se pehle daal lo; warna baad me page kholna hoga.
- **Dobara kholna sirf Prince Firestore se:** Firebase console → Firestore Database →
  `ops` collection → `tijoriSetup` document → `enabled` ko **true** karo → page phir
  dikhega. Kaam ho jaye to page par **"Page band karo"** dabao, phir gayab.
- Keys baad me add/badalna: page dobara khol kar, ya Firestore me sealed box waisa hi
  rehta hai — value kabhi plain nahi hoti.

## Sach / baki
- Firestore rules me `users/{uid}/tijori/**` owner-only add hai — **rules deploy karna baki hai**
  (Firebase console → Firestore → Rules → paste, ya `firebase deploy --only firestore:rules`).
  Rules deploy se pehle page save par permission error dega, saaf message ke saath.
- Machine par vault box Firebase se uthana + machine-key wrap lagana agla kadam hai.
- Vercel abbhi delete mat karo — keys tijori me aa jayein, test pass ho, tab.
