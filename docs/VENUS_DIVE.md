# Venus Dive — Skydive analysis + hamara jawab (19 Dec 2026)

> Sach pehle: Venus Dive desktop overlay + web page ban chuka hai; **live video stream + live mic**
> 19 Dec 2026 ko add hua (neeche section 7). Asli PC par naapa test abhi baki hai —
> speed ka dawa tabhi hoga jab eval number hoga.
> Prince ka order: "Skydive analysis best-to-best" + "live taiyaari tak sab ko ten by ten".

## 1. ChatGPT Skydive kya hai (analysis)

OpenAI ne **14 Dec 2026** ko Skydive launch kiya — ChatGPT **macOS desktop app** ke andar
live computer-use. Source: https://openai.com/index/meet-skydive/
(Purana plan: `AgenticVenus-Skydive-Plan.md`, 17 Dec 2026 — wahi analysis yahan aage badhaya gaya hai.)

| Hissa | Skydive (verified claims, OpenAI page se) |
|---|---|
| Dekhna | Poori desktop ki **live video stream** model ko — screenshot loop nahi. Action chalte hue bhi model dekhta rehta hai |
| Bolna | **Live voice** seedha model me; bolte-bolte pehla step shuru, sentence khatam hone ka wait nahi. Text/voice ek session me switch |
| Karna | Khud **click, type, scroll**, apps ke beech navigate — user dekhte hue rok/disha badal sakta hai |
| Samjhana | Screen par **overlay annotations** — likhna, ghera (circle) banana, "yahan click karo" sikhana |
| UI | Screen ke **top-center me chhota panel**; **Ctrl+Space** se bulana; mouse hilate hi control user ka, Esc×2 = band |
| Model | **GPT-6.1 Terra** (GPT-6 family) — sirf OpenAI ka, bandha hua |
| Speed claim | **10–26× faster** (mode ke hisaab se; purane plan me Default 17× / Fastest 26×, OSWorld 2.1 task ~11 min → ~2 min, accuracy wahi) |
| Kisko milta hai | Sirf **Pro / Business Premium**, sirf **macOS** (Windows "soon") |
| Limit | **Weekly caps** (plan ke hisaab se ~5–25 ghante/hafte) |
| Safety | **Send/delete jaise kaam se pehle pause** karke review; har action se pehle safeguard check; screen video/mic audio store nahi hota |

Skydive ki asal taakat 3 cheezon me hai: (1) live video = tez + sahi timing,
(2) voice stream = bolna hi command hai, (3) overlay = bharosa ("wo kya kar raha hai" dikhta hai).
Uski kamzori bhi saaf hai: macOS-only, mehenga plan, weekly cap, ek hi bandha model, English-first.

## 2. Venus Dive vs Skydive — hum kahan jeet sakte hain

| Hissa | Skydive | Venus Dive (target) |
|---|---|---|
| Platform | macOS only, Windows "soon" | **Windows + Mac day one** — India/global users zyada tar Windows par; yahi sabse badi jeet |
| Model | GPT-6.1 Terra bandha | **Model choice**: recommendation **GPT-6.3 Astra / Fable 5.2** class ka tez vision model, lekin user apna **plan (Claude Pro/Max, ChatGPT Plus/Pro) ya API key** la sakta hai — BYOK/plan-engine jo AgenticVenus me pehle se hai |
| Bhasha | English-first voice | **Hinglish voice goal** pehle din se: "bhai ye Excel kholo, total nikaal ke WhatsApp pe bhej do — bhejne se pehle dikha dena" |
| Safety | Send/delete se pehle pause | **Approval cards** (Yes/No) — AgenticVenus me pehle se hai (proactive cards); send/delete/payment/password kabhi auto nahi |
| Price | Pro/Business Premium + weekly cap | AgenticVenus plans (Pro $29 / Plus $59 / Max $100) ya apni key par free — cap humari nahi, provider ki |
| Kaam ka daira | Sirf usi Mac par | Asli computer (Dive) **+ cloud computer (E2B) + connected tools** (Gmail/Slack/GitHub…) ek hi teammate me |

Sach ye bhi hai: model humara apna nahi hai. Skydive ka speed advantage uske live-video
pipeline + khaas model dono se aata hai. Hum pipeline sudhaar sakte hain, model user ka hoga —
isliye "10–26× faster" jaisa dawa hum **bina apne eval number ke kabhi nahi karenge**.

## 3. Architecture — honest gap: frame-diff vs live video

Aaj AgenticVenus ka computer-use **screenshot loop** hai: screenshot → model → action → screenshot.
Skydive **live video** hai. Venus Dive ka realistic rasta beech ka hai:

1. **Frame-diff streaming (Phase A, cloud + desktop dono):** poori screen har baar bhejne ke
   bajaye sirf **badla hua hissa (changed region)** bhejo, 2–5 fps se shuru. Token aur time
   dono bachega. Ye live video nahi hai — motion/timing wale kaam (video scrub, drag precision)
   me Skydive aage rahega, ye gap doc me saaf likha hai, chhupaya nahi.
2. **Pipeline loop:** action bhejte hi agla frame stream se aaye — dekho→socho→karo overlap ho,
   ek ke baad ek wait na ho.
3. **Accessibility tree + screenshot dono:** sirf photo nahi, button ke naam bhi
   (macOS Accessibility / Windows UI Automation) — galat click kam.
4. **Overlay:** agent ka cursor, click ripple, "ab ye kar raha hai" annotation, top-center panel,
   global shortcut, bada STOP, Esc×2 band, user ka mouse hamesha agent se upar.
5. **Voice:** streaming speech-to-text, partial words par pehla **safe/read-only** step shuru;
   bhejna/delete hamesha approval ke baad. Hinglish test set pehle din se.
6. **Measure:** apna 20-task eval set (Excel total, form bharna, file dhundhna, WhatsApp draft…)
   har release par time + success-rate log. Bina number ke speed ka koi dawa nahi.

## 4. Safety + permissions (har phase me lazmi)

- **Approval cards:** send, delete, payment, password, post — hamesha Yes/No card, kabhi auto nahi.
  Skydive ka "pause before send/delete" humare paas pehle se design me hai.
- **Permissions saaf shabdon me:** macOS Screen Recording + Accessibility, Windows capture/input —
  onboarding me batao kya dikhega, kya **kabhi store nahi hoga** (screen video/mic audio save nahi),
  aur har session ka action log user ko dikhe.
- **Secret masking ki koshish:** screen par OTP/card/password dikhe to model ko bhejne se pehle
  mask/blur ki koshish + user ko batao ki screen dikh rahi hai. (100% guarantee ka dawa nahi.)
- **Kill switch:** Esc×2 / STOP button / mouse hilana = turant control user ka.
- **Signing:** Windows code-signing + macOS notarisation bina download page par
  "unknown publisher" warning aayega — ye Prince-only step hai (docs/LAUNCH_NOW.md).

## 5. Roadmap

- **Phase A — Cloud computer tez karo** (bina desktop ke): frame-diff stream PcPanel me,
  cursor overlay, speed setting (Slow/Normal/Fast), eval number. Sabse sasta, sabse pehle.
- **Phase B — Voice se kaam:** streaming STT, Hinglish, bolte-bolte safe step, overlay jawab.
- **Phase C — Asli computer (Venus Dive desktop):** Windows + Mac native capture/input,
  accessibility tree, overlay window, permission onboarding, signed installers, `/venus-dive` page.
- **Uske baad:** live-video ke kareeb jaana (zyada fps, motion-aware frames) — tabhi jab
  eval number bole ki frame-diff bottleneck hai, pehle nahi.

## 6. Kya dawa kar sakte hain, kya nahi

- ✅ "Windows + Mac dono par, apne plan/key par, Hinglish me bolo, bhejne se pehle approval."
- ❌ "Skydive se tez" / "10× faster" — jab tak apna eval number na ho.
- ⚠️ "Live video" — ab continuous capture stream hai (Fast ~5 fps, Balanced ~2 fps) jisme
  sirf newest changed frame bheja jata hai. Sahi bayan: **"live stream, changed-region
  sending"**. Skydive jaisi raw video-to-model pipeline ka dawa mat karo.


## 7. Live stream + live mic (19 Dec 2026)

Prince ka order: "mic aur video live stream hogi ab humare me bhi, polish karo."

**Live video stream (desktop/main.js + desktop/lib/venus-dive.js):**
- Capture loop apni clock par **lagatar** chalta hai — Fast ~5 fps, Balanced ~2 fps —
  model ke jawab ka wait kabhi nahi karta. Dekhna aur sochna overlap hote hain.
- Har frame par frame-diff: **sirf badla hua newest frame** bheja jata hai.
  Pipeline (`createFramePipeline`) ki queue depth hamesha ≤1 hai — purana frame
  queue nahi hota, drop ho jata hai (latest-frame-wins). Stale frame
  (Fast 2.5s / Balanced 4s se purana) kabhi send nahi hota.
- Step request pipelined hai: voice redirect ya STOP par in-flight request
  **abort** hoti hai, purana jawab generation check se discard — uspar action
  kabhi nahi chalta. Network drop par backoff ke saath reconnect (3 try).
- Capture fail ho to chhoti size me retry, lagatar fail par saaf error + permission hint.
- Overlay me **LIVE badge + measured fps + measured jawab latency (ms)** dikhta hai —
  number wahi jo machine par naapa gaya, banaya hua nahi.

**Live mic (desktop/renderer/dive.html):**
- Mic toggle = **continuous listening**: interim shabdon live pill me dikhte hain
  (waveform ke saath), final utterance par kaam shuru.
- Kaam ke **beech me bolna = redirect**: "ruko, pehle ye karo" current step cancel
  karke nayi disha deta hai; sirf "stop / band karo / ruko" bolne se dive rukta hai.
  Hinglish ke liye recogniser `en-IN` par chalta hai; Devanagari stop-words bhi pehchane jate hain.
- Recogniser khud restart hota hai (silence/network ke baad), permission deny ho to
  saaf message + help. **Audio kabhi store nahi hota.** Ctrl/Cmd+M = mic toggle.

**Polish:** neele logo se milta pill, state ke hisaab se rang (listening hara,
working neela, approval amber), LIVE badge, fps/latency/model/mic chips,
smooth transitions. Safety wahi: send/delete/pay par approval, password/OTP
type blocked, Esc×2 / STOP hamesha.

**Rating (design par, naapa test baki):** speed design 7.5 → **8.5**, bol kar kaam
7.5 → **8.5**, polish 8 → **8.5**. Kul design rating ~**8/10** (Skydive 8.5 speed/polish
me aage, hum Windows/keemat/model-azaadi me aage). Asli number Prince ke PC test ke baad.

## 8. Streaming command + PC speed (20 Dec 2026)

Prince ka order: Skydive ki tarah **command ke saath-saath kaam** — sentence
khatam hone ka intezaar nahi, aur PC Venus Dive aur fast. (Mobile Venus Dive
usi din try karke Prince ne hata diya — Venus Dive PC-only hai, Windows/Mac.)

### Streaming command (PC)
- Bolte hue interim transcript aata hai. ~300ms debounce ke baad **sirf safe,
  reversible prep** shuru hota hai: naam liya app kholna, website kholna,
  stable search chalana. Overlay me dikhta hai
  "Started while you speak: Opening Chrome…".
- Send / delete / pay / submit / password / unknown field me typing **kabhi**
  interim par nahi hota. Final sentence par model loop chalta hai, history me
  likha hota hai kya pehle khul chuka hai taaki repeat na ho; final command
  prep se alag ho to final hi jeetega.
- "Stop / ruko" interim par hi turant rukta hai. Kaam ke beech nayi command =
  redirect, purani in-flight request cancel.
- Sach: ye deterministic intent prep hai, Skydive jaisa raw-audio model nahi.
  Jo shabd saaf naam lete hain wahi pehle khulta hai; tone/partial word se
  andaza nahi lagta. Yahi safety trade aadhi sentence par kaam shuru karne ko
  theek banata hai.
- PC speed: Fast **10 fps** capture target, 1024px, JPEG q45, step interval
  20ms, frame poll 20ms, action gap 45ms; Balanced 5 fps saaf frame. Overlay
  measured fps / response ms / prep ms dikhata hai — target nahi, naapa number.
  Fast me chhota text blur ho sakta hai, tab Balanced.
- Page `/venus-dive` PC mockup dikhata hai; download Windows/Mac desktop app.
  Current download v0.1.0 (8 Nov) hai, naya overlay next release me — page par
  ye saaf likha hai.

### Baki verification
PC streaming Prince ke Windows/Mac par naapa test mange hai. Dawa tabhi jab
number ho.
