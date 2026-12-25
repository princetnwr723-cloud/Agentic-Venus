# No Bridge. Apna System. Apni Tijori.

Prince ka faisla (25 Dec 2026): **bridge ka role hi nahi hoga beech me.
Keys bridge/Cloudflare me store nahi hongi. Apna khud ka system hoga.**

## Bandobast

```
Landing (Cloudflare, static)     dukaan — profile, plan buy, app download. Ek bhi key nahi.
App (PC/Android)                 seedha Firebase se baat karta hai. Job Firestore me likhta hai.
Firebase                         daftar — login, chat, job, plan state. Plain key kabhi nahi.
Agent Machine (Prince ki)        mahine wali VPS (shuru me ek lambi E2B machine).
                                 Firestore se job uthata hai, agent chalata hai,
                                 routine apni ghadi se, Whop/Resend webhook seedha yahi.
User ka PC                       Venus Dive + local kaam, user ki key wahi.
```

Beech me koi bridge nahi, koi Cloudflare Worker nahi, koi chaukidar service nahi.

## Do tijori

### 1. Owner Vault — Prince ki keys, bas Prince ko pata
Firebase service account, E2B, Whop, Resend jaisi important keys.
- AES-256-GCM se band, har key apne naam se bandhi (AAD).
- Data Key teen chabiyon se band: **Prince ki passphrase** (PBKDF2 600k),
  **recovery code** (kagaz par offline), **machine key file** (agent machine
  par 0600, taaki machine reboot par khud khul jaye).
- Vault file me sirf ciphertext hai. Firebase/GitHub par backup rakhna bhi
  surakshit hai — bina chabi ke wo kachra hai.
- Cloudflare me **zero secret**. Landing par zero key.
- Har set/get/rotate ka hash-chained audit record (naam aur samay, value kabhi nahi).
- Rotation: passphrase/machine key badalna = sirf rewrap, keys chhuti nahi.
  Key badalna = naya version, purana rollback ke liye rakha, phir purge.

### 2. User Vault — user ki keys, bas user ko pata
- User ki API key / Claude-ChatGPT plan: user ke PC/phone ke device vault me,
  ya hamare server par **sirf ciphertext** (`users/{uid}/vault`).
- Har user ki apni Data Key, sirf user ki passphrase/device key se band.
  **Owner wrap hai hi nahi — Prince user ki key khol hi nahi sakta.**
- Job ke samay app 5-minute ka unlock session cloud PC ko deta hai, key sirf
  job ki memory me khulti hai, job khatam = lock. Server par plain kabhi nahi.
- User passphrase bhool jaye to hum bhi nahi khol sakte, key dobara lagani
  hogi. Onboarding me ye saaf likhna hai.
- Trial me bhi model user ka hi hai (Prince, 24 Dec): user ki key, user ka kharcha.

## Webhook kahan jayega (sach)
Payment aur email ka sach janne ke liye ek public pata chahie hi chahie —
yeh physics hai, bridge ho ya na ho. Fark ye hai ki abb wo pata **Prince ki
apni machine** hai (Cloudflare Tunnel se `hooks.agenticvnus.xyz` -> machine),
koi teesri service beech me nahi, keys machine ke vault me band.
- Whop webhook -> machine HMAC verify -> Firestore me plan likha.
  App khud ko plan nahi de sakta: plan field machine-write only (Firestore rules).
- Resend inbound -> machine verify -> job bana, jawab owner approval ke baad hi.

## Routines / background
Machine hamesha chalu hai, routine uski apni ghadi se chalte hain.
Phone band, PC band — cloud wala kaam chalta rahega. Machine band ho to
kaam rukega: ye is bandobast ki ekmatra kamzori hai, isliye machine ka
backup + lease-reclaim (mara hua job dobara uth jata hai) rakha hai.

## E2B kab
Agent machine khud kaam karti hai. Browser/file wala bhaari kaam E2B cloud PC
par ja sakta hai — E2B key owner vault se machine ki memory me khulti hai,
app me kabhi nahi jaati. User ki apni E2B key ho to wo user vault se.

## Prince ko kya karna hai
1. Agent machine par: `VENUS_VAULT_PASSPHRASE='lambi sentence' node vault-admin.mjs init`
2. Recovery code kagaz par likh kar offline rakho. Dobara nahi dikhega.
3. Ek-ek key stdin se daalo: `node vault-admin.mjs set E2B_API_KEY` (value chat me kabhi nahi)
4. Machine chalao: `VAULT_FILE=./vault.json MACHINE_KEY_FILE=./machine.key node server.mjs`
5. Whop/Resend webhook ka pata machine ke tunnel pate par badlo, test karo.
6. Tab Vercel delete. Bridge deploy kabhi nahi karna — `services/bridge` purana code hai, role khatam.

## Sach / baki
- Code + test tayyar hain (vault, user vault, machine core, webhook verify).
- Machine abhi kharidi nahi gayi (UPI wali Indian VPS, pehle paid user par).
  Tab tak ek lambi E2B machine par yahi code chalega.
- Firestore plan-write helper machine par lagana baki hai (`firestore-plan.mjs`).
- App ka job likhna seedha Firestore par hai; purana bridge rasta band karna
  app build me pakka karna baki hai (NEXT_PUBLIC_BRIDGE_URL khali rakho).

## Wiring ho gayi (25 Dec, tijori band hone ke baad)
- App seedha Firestore me job likhta hai (`lib/cloud-agent/client.ts`),
  bridge URL wala rasta code se gaya. Machine live ho tab
  `NEXT_PUBLIC_AGENT_MACHINE=1` lagao — usse pehle purana rasta chalta hai,
  job khali me queue nahi hota.
- Firestore rules: app sirf `state=queued` job bana sakta hai; plan gate,
  claim, metering machine ke. Stop/approval bhi seedha Firestore.
- Machine: `firestore-rest.mjs` (service-account REST), `firestore-plan.mjs`
  (Whop webhook -> plan write), `routing.mjs` (chat/tool = cloud PC soya,
  browser = PC jaaga), server poll loop har 5s.
- Executor (agent engine/Composio/E2B hands) machine boot par
  `EXECUTORS_MODULE` se lagta hai; bina executor job calm fail hota hai,
  jhootha success kabhi nahi.
- Firestore me tijori kahan dikhegi: `users/{Prince uid}/tijori/owner`
  (sealed box, key naam + version, value kabhi plain nahi),
  `users/{uid}/tijori/user` (user keys), `ops/tijoriSetup` (page band/open),
  `users/{uid}/billing/plan` (plan detail), `users/{uid}/jobs/{jobId}`.
- PC shell: window chat paint hone par hi dikhta hai, menu bar band.
  Android: dark splash chat tak, keyboard native resize.
