// Starting points shown under the message box of a new chat. Each one has a tiny self-contained HTML preview (drawn in a sandboxed,
// scaled-down iframe, no scripts, no network) and a prompt. Tapping a card only PUTS the prompt in the message box:
// the owner finishes the sentence (business name, wishes) and sends it, and the coworker builds it with its own model.

export type TplKind = "website" | "deck" | "video";
export type Template = { id: string; kind: TplKind; title: string; tag: string; prompt: string; html: string };

const doc = (css: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>*{box-sizing:border-box;margin:0}html,body{width:100%;height:100%;overflow:hidden}body{font-family:Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased}${css}</style></head><body>${body}</body></html>`;

const NAV = (c: string) => `<nav style="display:flex;align-items:center;gap:18px;padding:18px 30px;font-size:13px;color:${c}"><b style="font-size:16px;margin-right:auto">Brand</b><span>Work</span><span>About</span><span>Pricing</span><i style="font-style:normal;padding:8px 16px;border-radius:99px;border:1px solid currentColor">Contact</i></nav>`;

export const WEBSITE_TEMPLATES: Template[] = [
  {
    id: "aurora", kind: "website", title: "Aurora", tag: "SaaS · dark gradient",
    prompt: "Build a modern SaaS landing page in a dark theme with a violet to pink gradient glow: sticky nav, big hero with one clear button, logos row, 3 feature cards, pricing with 3 plans, FAQ and footer. Responsive. My product: ",
    html: doc("body{background:#0a0a10;color:#fff}.h{margin:70px auto 0;max-width:640px;text-align:center}.h h1{font-size:62px;line-height:1;letter-spacing:-.05em}.h p{margin:18px 0 26px;color:#aaa;font-size:18px}.g{position:absolute;left:50%;top:-80px;width:900px;height:420px;transform:translateX(-50%);background:radial-gradient(closest-side,#7c4dffaa,#ff6fae55 60%,transparent);filter:blur(30px)}.b{display:inline-block;padding:14px 28px;border-radius:99px;background:linear-gradient(135deg,#8b7cff,#ff6fae,#ffa95c);font-weight:600}",
      `<div class="g"></div><div style="position:relative">${NAV("#ccc")}<div class="h"><h1>Ship work that runs itself</h1><p>One workspace for your whole team.</p><span class="b">Start free</span></div></div>`),
  },
  {
    id: "folio", kind: "website", title: "Folio", tag: "Portfolio · editorial",
    prompt: "Build a personal portfolio website with an editorial look: huge name as the headline, a short intro, a grid of 6 project tiles with hover effects, an about section and a contact form. Light background, one bold accent colour. Responsive. My name and work: ",
    html: doc("body{background:#f3efe8;color:#16140f}.h{padding:50px 40px}.h h1{font-family:Georgia,serif;font-size:110px;line-height:.9;letter-spacing:-.04em;font-weight:400}.t{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;padding:0 40px}.t i{height:130px;border-radius:14px}",
      `${NAV("#16140f")}<div class="h"><h1>Maya<br>Rao.</h1></div><div class="t"><i style="background:#ff5b2e"></i><i style="background:#16140f"></i><i style="background:#cdbfa6"></i></div>`),
  },
  {
    id: "cafe", kind: "website", title: "Cafe", tag: "Restaurant · warm",
    prompt: "Build a website for a cafe or restaurant: full-width food hero, menu with categories and prices, opening hours, a map-style location block, photo gallery and a table booking form. Warm dark-green and cream colours. Responsive. Name, city and menu: ",
    html: doc("body{background:#14281f;color:#f5ead6}.h{display:grid;grid-template-columns:1.1fr 1fr;gap:30px;padding:40px 40px 0;align-items:center}.h h1{font-family:Georgia,serif;font-size:64px;line-height:1;font-weight:400}.h p{margin:16px 0 22px;color:#c9bfa8;font-size:17px}.p{height:330px;border-radius:200px 200px 20px 20px;background:radial-gradient(circle at 40% 35%,#e9b872,#b5651d 60%,#3d2410)}.b{padding:13px 26px;border-radius:99px;background:#f5ead6;color:#14281f;font-weight:600;display:inline-block}",
      `${NAV("#f5ead6")}<div class="h"><div><h1>Slow coffee, fresh bread</h1><p>Open daily 7 to 7.</p><span class="b">Book a table</span></div><div class="p"></div></div>`),
  },
  {
    id: "fit", kind: "website", title: "Pulse", tag: "Gym · high contrast",
    prompt: "Build a landing page for a gym or fitness studio: loud black and neon-lime hero, class schedule table, trainer cards, membership plans, before and after results and a free-trial signup. Responsive. Gym name and city: ",
    html: doc("body{background:#000;color:#fff}.h{padding:50px 40px}.h h1{font-size:112px;line-height:.86;letter-spacing:-.06em;font-weight:900;text-transform:uppercase}.h em{font-style:normal;color:#c8ff2e}.b{margin-top:26px;display:inline-block;padding:15px 30px;background:#c8ff2e;color:#000;font-weight:800;border-radius:6px}",
      `${NAV("#fff")}<div class="h"><h1>Train<br><em>harder.</em></h1><span class="b">Free trial week</span></div>`),
  },
  {
    id: "agency", kind: "website", title: "Bold", tag: "Agency · playful",
    prompt: "Build a bold, playful agency website: oversized type, bright yellow background with black blocks, case studies, services list, client logos and a big contact section. Responsive. Agency name and services: ",
    html: doc("body{background:#ffd60a;color:#000}.h{padding:40px}.h h1{font-size:100px;line-height:.88;letter-spacing:-.05em;font-weight:900}.r{display:flex;gap:12px;padding:0 40px}.r i{flex:1;height:120px;background:#000;border-radius:24px}.r i:nth-child(2){background:#fff;border:3px solid #000}",
      `${NAV("#000")}<div class="h"><h1>We make brands loud.</h1></div><div class="r"><i></i><i></i><i></i></div>`),
  },
  {
    id: "estate", kind: "website", title: "Estate", tag: "Real estate · clean",
    prompt: "Build a real estate website: hero with a property search bar, featured listings grid with price, beds and baths, neighbourhood section, agent profile and an enquiry form. Clean white and deep-blue design. Responsive. Agency name and city: ",
    html: doc("body{background:#fff;color:#0b1f3a}.h{padding:30px 40px 0}.h h1{font-size:54px;letter-spacing:-.04em;line-height:1.02}.s{margin:22px 0;display:flex;gap:8px;padding:10px;border-radius:99px;border:1px solid #dde3ee;max-width:520px;font-size:14px;color:#7a869a}.s b{margin-left:auto;background:#0b1f3a;color:#fff;padding:10px 20px;border-radius:99px}.t{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;padding:0 40px}.t i{height:120px;border-radius:16px;background:linear-gradient(160deg,#9ec1ff,#3b6cf0)}",
      `${NAV("#0b1f3a")}<div class="h"><h1>Find the home<br>that fits you</h1><div class="s">City or area<b>Search</b></div></div><div class="t"><i></i><i style="background:linear-gradient(160deg,#ffd9a8,#f08a3c)"></i><i style="background:linear-gradient(160deg,#c3f0d8,#2aa876)"></i></div>`),
  },
  {
    id: "shop", kind: "website", title: "Shop", tag: "Online store · product grid",
    prompt: "Build an online store landing page: announcement bar, hero with a featured product, product grid with images, price and add-to-cart buttons, customer reviews, shipping info and newsletter signup. Minimal, soft colours. Responsive. Store name and products: ",
    html: doc("body{background:#faf7f5;color:#241a17}.a{background:#241a17;color:#fff;text-align:center;font-size:12px;padding:8px}.g{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;padding:24px 30px}.g div{height:170px;border-radius:16px}.g span{display:block;margin-top:8px;font-size:13px}",
      `<div class="a">Free shipping over $50</div>${NAV("#241a17")}<div class="g"><div style="background:#e8c9b5"></div><div style="background:#c9d6c2"></div><div style="background:#d3c9e8"></div><div style="background:#f1dfa8"></div></div>`),
  },
  {
    id: "local", kind: "website", title: "Local", tag: "Service business · trust",
    prompt: "Build a website for a local service business (salon, clinic, repair, tuition): clear headline with phone and WhatsApp buttons, services with prices, why-choose-us points, customer reviews, opening hours, map block and a booking form. Friendly teal colours. Responsive. Business name, city and services: ",
    html: doc("body{background:#effaf8;color:#08312c}.h{padding:40px}.h h1{font-size:56px;letter-spacing:-.04em;line-height:1.02;max-width:520px}.h p{margin:14px 0 22px;font-size:17px;color:#2f6a62}.b{display:inline-block;padding:14px 26px;border-radius:99px;background:#0f9d8a;color:#fff;font-weight:600;margin-right:8px}.c{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;padding:0 40px}.c i{height:90px;border-radius:18px;background:#fff;border:1px solid #cfe9e4}",
      `${NAV("#08312c")}<div class="h"><h1>Care you can trust, near you</h1><p>Book in two minutes.</p><span class="b">Call now</span><span class="b" style="background:#25d366">WhatsApp</span></div><div class="c"><i></i><i></i><i></i></div>`),
  },
];

const slide = (bg: string, fg: string, h: string, sub: string, extra = "") =>
  doc(`body{background:${bg};color:${fg};display:flex;flex-direction:column;justify-content:center;padding:0 70px}h1{font-size:68px;line-height:1;letter-spacing:-.05em;max-width:720px}p{margin-top:18px;font-size:22px;opacity:.7}${extra}`, `<h1>${h}</h1><p>${sub}</p>`);

export const DECK_TEMPLATES: Template[] = [
  { id: "pitch", kind: "deck", title: "Pitch deck", tag: "10 slides · investors",
    prompt: "/deck Make a 10 slide investor pitch deck: problem, solution, product, market size, business model, traction, competition, team, funding ask. Dark, big type, one idea per slide. My company: ",
    html: slide("#0a0a10", "#fff", "The problem is bigger than it looks", "Slide 2 of 10", "body:before{content:'';position:absolute;right:-60px;top:-60px;width:380px;height:380px;border-radius:50%;background:radial-gradient(closest-side,#7c4dffcc,transparent)}") },
  { id: "report", kind: "deck", title: "Report", tag: "Business review · light",
    prompt: "/deck Make a clean business review presentation with an executive summary, 3 key metrics with charts, what went well, risks and next steps. Light theme, blue accent. Topic and numbers: ",
    html: slide("#f4f6fb", "#0b1f3a", "Revenue grew 38% this quarter", "Q4 review", "body:after{content:'';position:absolute;right:70px;bottom:60px;width:330px;height:200px;border-radius:18px;background:linear-gradient(to top,#3b6cf0 0 30%,transparent 30%) 0 0/60px 100%,linear-gradient(to top,#9ec1ff 0 55%,transparent 55%) 80px 0/60px 100%,linear-gradient(to top,#3b6cf0 0 85%,transparent 85%) 160px 0/60px 100%;background-repeat:no-repeat}") },
  { id: "launch", kind: "deck", title: "Launch", tag: "Product reveal · gradient",
    prompt: "/deck Make a product launch presentation: teaser, what it is, 3 headline features, demo moment, pricing and availability, closing call to action. Bold gradient backgrounds and large type. Product: ",
    html: slide("linear-gradient(135deg,#5b4cf5,#ff6fae 70%,#ffa95c)", "#fff", "Meet the next big thing", "Available today") },
  { id: "lesson", kind: "deck", title: "Lesson", tag: "Teaching · friendly",
    prompt: "/deck Make a friendly lesson presentation for students: goal of the lesson, 4 key ideas with simple examples, a quick quiz slide and a summary. Bright colours, short sentences. Topic and class level: ",
    html: slide("#fff4d6", "#2b2100", "Today we learn fractions", "Class 6 · Maths", "h1{font-family:Georgia,serif;font-weight:400}") },
];

const clip = (bg: string, big: string, small: string) =>
  doc(`body{background:${bg};color:#fff;display:flex;align-items:center;justify-content:center;text-align:center}.t{font-size:64px;font-weight:800;letter-spacing:-.05em;line-height:1}.s{margin-top:14px;font-size:18px;opacity:.8}.p{position:absolute;left:50%;bottom:24px;transform:translateX(-50%);width:70%;height:6px;border-radius:9px;background:#ffffff33}.p:after{content:'';display:block;width:38%;height:100%;border-radius:9px;background:#fff}`,
    `<div><div class="t">${big}</div><div class="s">${small}</div></div><div class="p"></div>`);

export const VIDEO_TEMPLATES: Template[] = [
  { id: "explainer", kind: "video", title: "Explainer", tag: "30 seconds · captions",
    prompt: "Make a 30 second explainer video with captions and music: hook in 3 seconds, the problem, how it works in 3 steps, a call to action. Topic: ",
    html: clip("linear-gradient(135deg,#0f2b5b,#3b6cf0)", "How it works", "3 simple steps") },
  { id: "promo", kind: "video", title: "Promo", tag: "15 seconds · fast cuts",
    prompt: "Make a 15 second promo video with fast cuts, bold text on every scene, energetic music and a final call to action. Product or offer: ",
    html: clip("linear-gradient(135deg,#ff6fae,#ffa95c)", "50% OFF", "This weekend only") },
  { id: "story", kind: "video", title: "Story", tag: "45 seconds · cinematic",
    prompt: "Make a 45 second cinematic story video: a strong opening line, 5 scenes with simple visuals and narration, calm music, and an ending that lands. Story idea: ",
    html: clip("linear-gradient(160deg,#14081f,#5b2a86)", "Once, there was…", "A short story") },
];

export const TEMPLATES: Record<TplKind, Template[]> = { website: WEBSITE_TEMPLATES, deck: DECK_TEMPLATES, video: VIDEO_TEMPLATES };
export const TPL_TITLE: Record<TplKind, string> = { website: "Website templates", deck: "Slide templates", video: "Video templates" };
