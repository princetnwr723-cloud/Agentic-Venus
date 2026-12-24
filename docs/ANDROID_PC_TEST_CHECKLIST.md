# Android + PC Test Checklist (Prince ke liye)

Simple rule: har step ke baad tick karo. Jo fail ho, uska screenshot/video bhej do —
error ka text dikhe to woh bhi photo me aana chahiye. Koi bhi technical error
screen par nahi aana chahiye; aaye to woh bug hai, note kar lo.

App khulta hai: **https://app.agenticvnus.xyz/** par (login page `app-login` se).
`www` landing site hai, app nahi — PC/mobile app hamesha `app` subdomain kholte hain
(desktop: `desktop/config.json` `appUrl`, override `VENUS_APP_URL`; mobile:
`mobile/capacitor.config.js`, override `APP_URL`).

> **Prince step (DNS, ek baar):** `app.agenticvnus.xyz` subdomain abhi bana nahi hai.
> Cloudflare DNS me `app` ka record banao aur use app host par point karo (jahan ye
> app/agent repo deploy hoga), phir browser me `https://app.agenticvnus.xyz` khulna
> check karo. Jab tak DNS nahi banta, naye PC/mobile build login page nahi kholenge.
> Firebase Authentication → Authorized domains me `app.agenticvnus.xyz` bhi add karo.

---

## Aaj — Android phone test

### 1. Install
- [ ] `AgenticVenus-android-debug.apk` phone me download/copy karo.
- [ ] File tap karo → "Install unknown apps" permission maange to **Allow** karo
      (ye sirf is file ke liye hai, Play Store wala build nahi hai).
- [ ] Install complete → icon home screen par dikhe: **turquoise fuzzy buddy**.
      Purana icon dikhe to note karo.
- [ ] App open karo → splash ke baad login screen aaye, black/blank screen na atke.
- [ ] Internet band karke app kholo → "Can't reach Agentic Venus" + **Try again**
      button aaye. Internet on karke Try again → login wapas aaye.

### 2. Login
- [ ] Google se login karo (browser khulega, wapas app me aana chahiye —
      ye `agenticvenus://auth` deep link hai).
- [ ] App band karke dobara kholo → login yaad rahe, dobara login na maange.
- [ ] Keyboard khulne par message box keyboard ke **upar** dikhe, chhupa na ho.
- [ ] Status bar / neeche gesture bar ke neeche text na kate (edge-to-edge check).

### 3. Chat command (sabse important)
- [ ] "Hlo" bhejo → reply aaye, koi red/technical error na aaye.
- [ ] Ek real kaam do, jaise: "Delhi se Mumbai flight ki price check karo"
      ya "ek chhoti si report banao" → kaam start ho, dots wala working pill dikhe.
- [ ] Kaam chalte time dusri chat/screen par jao, wapas aao → kaam wahi se dikhe.
- [ ] App ko recent-apps se band karo, 1 minute baad kholo → kaam/result mile,
      kaam gayab na ho (always-on check).

### 4. Stop
- [ ] Lamba kaam do → composer ka **blue circle / white square** stop button dabao.
- [ ] Kaam turant rukna chahiye, "stopped" jaisa saaf message aaye, error na aaye.
- [ ] Stop ke baad naya command do → normal reply aaye.

### 5. Cloud PC / browser
- [ ] Browser wala kaam do (website kholna, price dekhna) → browser screen dikhe,
      page jump/loop na kare, black screen na aaye.
- [ ] Flight/shopping type kaam → aakhir me **"Open & pay"** type ka ready link/card
      aaye, agent khud pay na kare. Price/date invented na ho — jo site par hai wahi ho.

### 6. Notification
- [ ] App pehli baar notification permission maange to **Allow** karo.
- [ ] Routine/reminder 2 minute baad ka banao, app band karo → time par notification aaye.
- [ ] Note: is debug APK me push ke liye `google-services.json` nahi hai, isliye
      **server push notification is build me kaam nahi karega** — ye expected hai,
      bug nahi. Local routine/alarm notification phir bhi aani chahiye; na aaye to note karo.
- [ ] Phone restart karke routine check karo (boot ke baad alarm wapas set hona chahiye).
- [ ] Settings me battery optimisation / exact alarm permission maange to Allow karo,
      warna routine late ho sakti hai.

### 7. Routine
- [ ] Ek routine banao: "Roz subah 9 baje kal ka summary bhejo" type ka.
- [ ] Routine list me dikhe, time sahi ho, band/chalu (on/off) ho sake.
- [ ] Ek routine 2-3 minute baad ki rakho → time par chale aur result chat me aaye.

### 8. Teach / yaad (memory)
- [ ] Agent ko kuch sikhao: "Yaad rakho, mera dhaba Brij Chaupati hai" type ka.
- [ ] Nayi chat me poochho → yaad se jawab de.
- [ ] Galat yaad delete/edit ho sake to woh bhi check karo.

### 9. Backup model / apna key
- [ ] Settings → model/key wala section kholo.
- [ ] Backup model select karke ek command chalao → reply aaye.
- [ ] Apna API key lagaya hai to woh save rahe, app reopen par bhi rahe.
      (Key kisi ko chat me mat bhejo, screenshot me bhi na dikhe.)

### 10. Settings
- [ ] Settings ke har main option ko ek-ek karke kholo — koi screen blank/error na de.
- [ ] Plan/limits sheet kholo → numbers sahi dikhe, coworker creation limit me na dikhe.
- [ ] Logout → login screen wapas; dobara login → chats wapas dikhe.

### 11. Trial / plan
- [ ] Plans page: Pro "$1 for 3 days, then $29/mo", Plus "$1 for 3 days, then $59/mo",
      Max "$5 for 3 days, then $100/mo", neeche "Billed monthly", button "Start for $1"/"Start for $5".
- [ ] Checkout kholo → ek short line: aaj kitna, baad me kitna/kab, cancel anytime.
      Price dark-on-dark / padhne me mushkil na ho.
- [ ] **Asli payment test sirf tab karo jab pehle se decide ho** — fresh account se
      $1 trial, wallet button (Apple Pay/Google Pay jahan applicable), plan active,
      banner, phir cancel karke dekho aage charge na lage.
- [ ] Tumhara apna account trial ke liye ineligible hai — wahan normal monthly price
      dikhna expected hai, bug nahi.

---

## Kal — PC (Windows) test

### Build/run (do options)

**Option 1 — bina build, seedha run (sabse fast test):**
```powershell
cd desktop
npm install
npm start
```
Node.js pehle se installed hona chahiye (nodejs.org se LTS). `npm start` se
Electron app khulega aur https://app.agenticvnus.xyz load karega.

**Option 2 — Windows installer (.exe) banao:**
```powershell
cd desktop
npm install
npm run dist:win
```
- Installer `desktop\dist\` me banega: `AgenticVenus-win-x64.exe`
  (NSIS installer + portable, dono x64/arm64 config me hain; `dist:win` x64 banata hai).
- Build unsigned hai, isliye Windows SmartScreen "unidentified developer" warning
  dega → **More info → Run anyway**. Ye expected hai.
- Mac ke liye: `npm run dist:mac` (universal dmg+zip, macOS 11+).
  Linux ke liye: `npm run dist:linux` (AppImage x64).
- Windows 10/11 hi chalega; Windows 7/8 par modern Electron nahi chalta.

### PC checklist
- [ ] App khule → tray (neeche right corner) me turquoise buddy icon aaye,
      panel khule: "Your AgenticVenus computer".
- [ ] Login karo (browser khulega, wapas app me login ho jaye).
- [ ] Chat me "Hlo" → reply aaye, error na aaye.
- [ ] Ek browser/cloud kaam do → complete ho, stop button kaam kare.
- [ ] **Venus Dive:** chat se dive start karo ya `Ctrl+Space` dabao →
      upar beech me pill aaye, screen dikhe/live chale (screenshot wala purana
      tareeka nahi), command do → mouse/keyboard khud chale.
- [ ] Dive me **STOP** dabao / `Esc` do baar → turant ruke, summary chat me wapas aaye.
- [ ] Dive me koi send/delete/pay wala kaam do → pehle tumse **OK/confirm** maange,
      bina poochhe na kare.
- [ ] Local computer (own PC) setup: panel me jo missing cheez bataye (jaise QEMU)
      woh note karo; setup complete ho to agent ko own-PC wala kaam dekar dekho.
      PC band/asleep ho to saaf message aaye: "The computer is asleep" + Wake up —
      technical error nahi.
- [ ] Coding agents window (tray menu se) khule → Claude Code/Codex/OpenCode
      status dikhe. (Sirf isi window ke click se tool chalega, website se nahi.)
- [ ] App window band karo → app tray me chalta rahe; tray se Quit → poora band ho.
- [ ] Routine, teach/memory, backup model, settings, trial — Android wale
      steps 7-11 PC par bhi ek-ek karke check karo.

---

## Result kaise bhejna hai
Har fail par: **step number + screenshot/video + phone/PC model**.
Example: "Step 4 stop fail, kaam ruk nahi raha — video attached."
Pass wale steps par sirf tick list bhej do, kaafi hai.

### /free landing page
- [ ] Browser me **https://www.agenticvnus.xyz/free** kholo → wahi landing page
      khule jo home par hai: video proofs aur trial card ($1 for 3 days,
      then $29/mo) dikhein. Free plan ka koi vaada nahi hai, sirf address hai.
