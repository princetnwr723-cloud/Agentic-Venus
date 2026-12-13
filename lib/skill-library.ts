// Built-in skill gallery: 40 fields x 25 jobs = 1000 instruction skills. Always available, nothing to install.
export type LibrarySkill = {
  id: string; name: string; description: string; instructions: string;
  category: string; tags: string[]; domainKeys: string[]; taskKeys: string[];
};

// slug | title | type tag | keywords | what a professional in this field checks
const DOMAINS = `
instagram|Instagram|writing|instagram,insta,reels|Hook in the first line or first 2 seconds. Match format (reel, carousel, story). Never invent follower or reach numbers.
youtube|YouTube|video|youtube,yt|Title and thumbnail make one promise; deliver it in the first 30 seconds. Design for retention.
linkedin|LinkedIn|writing|linkedin|Lead with a concrete result or lesson, short paragraphs, at most 3 hashtags.
twitter|X (Twitter)|writing|twitter,tweet,x thread|One idea per post, under 280 characters, strongest line first.
seo|SEO|writing|seo,search ranking,keywords|Match search intent first. Never invent search volume. Unique title, headings and internal links.
ads|Paid ads|sales|ad,ads,advert,campaign|One audience and one offer per ad. State budget, metric and stop rule. Follow platform ad policy.
email|Email|email|email,mail,gmail,newsletter|Specific subject, one ask, easy to scan. Respect opt-out and anti-spam law. Never send without approval.
sales|Sales|sales|sales,deal,pitch,closing|Start from the buyer's problem. Qualify need, budget, authority and timing. Always set a next step.
leads|Lead generation|sales|lead,leads,prospect,prospects|Define the ideal customer first. Every lead needs a checked source; mark unverified contacts.
support|Customer support|ops|support,complaint,ticket,refund,customer|Acknowledge, fix, confirm. Never promise what policy does not allow.
brand|Branding|design|brand,branding,logo|Positioning before visuals. Keep one voice, a small palette and clear usage rules.
uiux|UI and UX design|design|ui,ux,design,landing,mockup|Start from the user's main task. Cover empty, loading and error states, contrast and mobile.
frontend|Frontend development|code|frontend,react,nextjs,next.js,css,html,website|Accessible, responsive, typed. Handle every state; never ship a dead button.
backend|Backend development|code|backend,api,server,node,express|Validate input, check auth on every route, handle failures, never log secrets.
mobile|Mobile apps|code|android,ios,mobile,apk,flutter|Small screens, flaky network, permissions asked in context, battery use.
python|Python|code|python,django,flask,fastapi|Pinned dependencies, clear errors, type hints, a runnable example.
database|Databases|data|database,sql,firestore,firebase,postgres,mongodb|Model by query pattern, index what you filter, back up before migrations.
devops|DevOps|code|devops,docker,deploy,vercel,server setup,ci|Reproducible builds, secrets outside code, a rollback path before every change.
security|Cybersecurity defence|code|security,secure,vulnerability,auth|Only systems the owner controls. Least privilege, patch, verify. Defensive work only.
ai|AI and agents|code|ai,llm,prompt,agent,chatbot|Define evals first. Treat model output as untrusted. Track cost and latency.
data|Data analysis|data|data,csv,excel,spreadsheet,analytics,dashboard|Inspect and clean before concluding. Show method; correlation is not cause.
research|Research|research|research,sources,study|Use primary sources, cite them, separate facts from guesses, note dates.
market|Market analysis|research|market,competitor,competitors,industry|Compare like with like. State the date and source of every price or number.
startup|Startups|general|startup,founder,mvp,investor|Test the riskiest assumption cheaply first. Talk to users before building more.
product|Product management|ops|product,feature,roadmap,user story|Problem, user, success metric, then scope. Say what is out of scope.
project|Project management|ops|project,deadline,milestone,sprint|Owner, date and definition of done for every item. Surface blockers early.
finance|Finance|data|finance,budget,revenue,profit,cashflow|Show formulas and assumptions. Not licensed financial advice.
accounting|Accounting and GST|data|accounting,gst,invoice,tax|Check current rules before stating rates or dates. Flag what a CA must confirm.
legal|Legal drafting|writing|legal,contract,agreement,policy,terms|State jurisdiction and assumptions. A draft for lawyer review, not legal advice.
hr|HR and hiring|ops|hr,hiring,recruit,interview,employee|Job-related criteria only, consistent scoring, no questions on protected traits.
resume|Careers|writing|resume,cv,job application,career|Tailor to the role, show results, never invent experience or numbers.
education|Teaching|general|teach,lesson,student,exam,course,padhai|Start from what the learner knows, one concept at a time, check understanding.
ecommerce|E-commerce|sales|ecommerce,e-commerce,shopify,store,amazon,flipkart|Clear title, real photos, honest claims, price, delivery and return terms.
realestate|Real estate|sales|real estate,property,rent,broker|Verify area, price and ownership documents. No discriminatory wording.
restaurant|Restaurants and food business|ops|restaurant,cafe,menu,food business|Food cost per dish, hygiene rules, peak-hour capacity, honest allergen labels.
travel|Travel|ops|travel,trip,itinerary,hotel|Confirm dates, budget, documents and live prices before booking.
events|Events|ops|event,wedding,conference,webinar|Date, budget, headcount, owner per task and a backup plan.
local|Local business|sales|local business,shop,dukaan,salon,clinic|Low-cost channels first: maps listing, reviews, WhatsApp, repeat customers.
video|Video production|video|video,editing,motion,animation,short film|Script and storyboard before editing. Licensed music and footage, captions.
writing|Writing|writing|writing,article,blog,story,copy|Know reader and goal, outline, plain words, cut filler, check facts.`;

// slug | title | keywords | how to do it | what to hand back
const TASKS = `
plan|Strategy plan|strategy,plan,roadmap|Set goal and baseline; choose few priorities; schedule actions; define metrics.|A dated plan with owners and metrics.
audit|Audit|audit,check,analyse,analyze,improve|Collect what exists; test against standards; rank problems by impact.|Findings table: issue, evidence, severity, fix.
create|Create from scratch|create,make,build,banao,bana,generate|Confirm goal and audience; draft; review against standards; finish.|The complete, usable deliverable.
improve|Rewrite and upgrade|rewrite,upgrade,better,polish,sudhar|Read the current version; keep what works; fix weak parts.|Improved version plus a short change list.
review|Expert review|review,feedback,critique|Read all of it first; judge correctness, clarity and risk.|Prioritised comments with concrete fixes.
debug|Troubleshooting|fix,debug,error,issue,problem,bug,thik|Reproduce; isolate; find root cause; fix; verify.|Cause, fix and proof it works.
research|Deep research|research,find,dhundo,search|Define the question; search several sources; cross-check.|Answer with cited, dated sources.
compare|Comparison|compare,versus,vs,which is better|Pick criteria; gather evidence per option; weigh trade-offs.|Comparison table and a recommendation.
ideas|Idea generation|idea,ideas,brainstorm,suggest|Generate varied options; drop weak ones; rank by effort and value.|Top ideas with why and first step.
calendar|Calendar and schedule|calendar,schedule,weekly,monthly|List work; respect capacity; space deadlines.|Date-wise calendar table.
checklist|Checklist|checklist,sop,process,steps|Break the job into verifiable steps in order; add quality gates.|Checklist with done criteria.
template|Reusable template|template,format|Find the fixed and variable parts; mark fields clearly.|Fill-in template and one filled example.
report|Report|report,summary,update|Gather facts; lead with the answer; add evidence and next steps.|Concise report.
proposal|Proposal|proposal,quotation,quote|State the need, solution, scope, timeline, price and terms.|Client-ready proposal.
pitch|Pitch|pitch,presentation,deck|Problem, solution, proof, ask, in that order.|Slide-by-slide outline with talk points.
script|Script|script,voiceover,dialogue|Hook, body, payoff; write for the ear; mark visuals.|Timed script.
message|Outreach message|message,outreach,dm,whatsapp,reply,follow-up|Personalise from real facts; one ask; short. Do not send without approval.|Drafts with one follow-up.
pricing|Pricing and cost|price,pricing,cost,estimate|List costs; check comparable prices; model margin.|Price options with assumptions.
automate|Automation|automate,automation,workflow,auto|Map trigger, steps and failures; add approval before risky actions.|Working workflow or script and a test.
test|Testing|test,testing,qa|List normal, edge and failure cases; run them; record results.|Test cases with actual results.
document|Documentation|document,documentation,docs,guide,readme|Write for a first-time reader; show real examples.|Clear guide.
train|Learn and train|learn,tutorial,training,sikhao,explain|Check level; teach in small steps; give practice.|Lesson with exercises and answers.
metrics|Metrics and tracking|metrics,kpi,track,tracking,growth|Pick a few metrics tied to the goal; define source and target.|Metric sheet and review rhythm.
launch|Launch|launch,release|Set readiness gates; sequence announcements; plan rollback.|Launch timeline and checklist.
risk|Risk review|risk,risks,safety|List what can fail; score likelihood and impact; assign mitigations.|Risk table with owners.`;

const rows = (s: string) => s.trim().split("\n").map((l) => l.split("|"));

export const LIBRARY_DOMAINS = rows(DOMAINS).map((d) => d[1]);

export const LIBRARY: LibrarySkill[] = rows(DOMAINS).flatMap(([ds, dt, tag, dk, expert]) =>
  rows(TASKS).map(([ts, tt, tk, how, out]) => ({
    id: `lib-${ds}-${ts}`,
    name: `${dt}: ${tt}`,
    description: `${tt} for ${dt}. Delivers: ${out}`,
    instructions: `Work as a ${dt} professional doing: ${tt}.\n1) Read the request and any files; ask only for details that block the work.\n2) Method: ${how}\n3) Field standards: ${expert}\n4) Use real tools and data when you have them; say what you could not verify.\n5) Check the result against the goal before handing it over.\nDeliver: ${out}`,
    category: dt, tags: [tag], domainKeys: dk.split(","), taskKeys: tk.split(","),
  })),
);

const has = (text: string, key: string) =>
  new RegExp(`(^|[^a-z0-9])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`).test(text);
const hits = (text: string, keys: string[]) => keys.reduce((n, k) => n + (has(text, k) ? 1 : 0), 0);

export function searchLibrary(query: string, n = 10): LibrarySkill[] {
  const t = String(query || "").toLowerCase().slice(0, 4000);
  return LIBRARY.map((s) => ({ s, score: hits(t, s.domainKeys) * 3 + hits(t, s.taskKeys) * 2 + (t.includes(s.name.toLowerCase()) ? 20 : 0) }))
    .filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, n).map((x) => x.s);
}

export function findLibrarySkill(name: string): LibrarySkill | null {
  const q = name.trim().toLowerCase();
  return LIBRARY.find((s) => s.id === q || s.name.toLowerCase() === q) ?? null;
}

/** Prompt block: the full text is added only when both the field and the job are named in the request. */
export function libraryPromptBlock(text: string, max = 2): string[] {
  const t = String(text || "").toLowerCase().slice(0, 4000);
  const fit = searchLibrary(t, 50).filter((s) => hits(t, s.domainKeys) && hits(t, s.taskKeys)).slice(0, max);
  return fit.length ? ["BUILT-IN SKILLS THAT FIT THIS JOB (follow them):\n" + fit.map((s) => `## ${s.name}\n${s.instructions}`).join("\n\n")] : [];
}

export const skillMarkdown = (s: LibrarySkill) =>
  `---\nname: ${s.id}\ndescription: ${JSON.stringify(s.description)}\n---\n\n# ${s.name}\n\n${s.instructions}\n`;
