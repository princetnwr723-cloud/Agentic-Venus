// Commands, answers and payment approvals that arrive from a chat app (Telegram, WhatsApp, SMS, Slack).
// handleInbound() calls this first; it returns true when the message was handled here and must not go to the model.
import { getAdminDb } from "@/lib/firebase-admin";
import { connect } from "@/lib/e2b-server";
import { resolveValue } from "@/lib/vault";
import { answerPcJob } from "@/lib/pc-runner-server";
import { approvePayment, denyPayment, getChannelPay, payEnabled } from "@/lib/pay-channel";
import { pcStatusText, stopPcTask } from "@/lib/pc-start-server";
import { appBaseUrl } from "@/lib/voice-server";
import { isPin, matchOption, parseCommand } from "@/lib/channel-commands";
import { pickE2bKeyFor } from "@/lib/e2b-key-server";
import { friendlyErrorText } from "./friendly-error";

type Ask = { jobId: string; sandboxId: string; qid: string; kind: "login" | "choice" | "text"; options: string[]; until: number };
type State = { ask?: Ask | null; awaitPin?: { payId: string; until: number } | null };
type P = { uid: string; chatId: string; text: string; reply: (t: string) => Promise<void>; wipe?: () => Promise<void> };

const YES = /^\s*(yes|y|haan|han|ha|ok|okay|kar\s?do|karo|confirm|sure|approve)\W*$/i;
const NO = /^\s*(no|n|nahi|nah|cancel|mat\s?karo)\W*$/i;

const HELP = [
  "I am your agent. Write anything and it will get done.",
  "",
  "Work on the computer (browser, forms, login, scraping): just write it, for example \"find the price of X on Amazon\". You will have to say YES once.",
  "/jobs or /status: computer task progress",
  "/stop: stop the computer task",
  "/skip: skip the agent's question",
  "approve <id> <PIN>: approve a card payment (set the PIN first in the app at /channel-pay)",
  "deny <id>: decline a payment",
].join("\n");

const payLink = () => { try { return `${appBaseUrl()}/channel-pay`; } catch { return "the /channel-pay page in the app"; } };

async function sendAnswer(uid: string, ask: Ask, reply: Record<string, unknown>) {
  const raw = ((await getAdminDb().collection("users").doc(uid).get()).data() as { e2bKey?: string } | undefined)?.e2bKey;
  const sb = await connect(await pickE2bKeyFor(uid, raw ? await resolveValue(uid, raw) : ""), ask.sandboxId);
  await answerPcJob(sb, ask.jobId, ask.qid, reply);
}

export async function handleChannelCommand(p: P): Promise<boolean> {
  const { uid, chatId, reply } = p;
  const sref = getAdminDb().collection("users").doc(uid).collection("channelState").doc(`pc_${chatId}`);
  const st = ((await sref.get()).data() ?? {}) as State;
  const now = Date.now();
  const cmd = parseCommand(p.text);
  const ask = st.ask && st.ask.until > now ? st.ask : null;
  const wantPin = st.awaitPin && st.awaitPin.until > now ? st.awaitPin : null;
  const wipe = async () => { await p.wipe?.().catch(() => {}); };

  const answer = async (a: Ask, text: string) => {
    await sendAnswer(uid, a, { type: "answer", text });
    await sref.set({ ask: null }, { merge: true });
    await reply(text ? `✅ Answer sent: ${text.slice(0, 80)}` : "⏭ Skipped.");
  };

  const startApprove = async (id: string, pin?: string) => {
    if (!payEnabled(await getChannelPay(uid))) {
      await reply(`Payments from chat are off. First set a PIN at ${payLink()} (or approve in the app).`);
      return true;
    }
    if (pin) { await wipe(); await reply((await approvePayment(uid, id, pin)).msg); return true; }
    await sref.set({ awaitPin: { payId: id, until: now + 3 * 60_000 } }, { merge: true });
    await reply("🔐 Send your PIN to approve the payment (4-8 digits).\nIn Telegram this message is deleted right away.");
    return true;
  };

  try {
    // a PIN that was asked for
    if (wantPin && cmd.kind === "text" && isPin(cmd.text)) {
      await wipe();
      await sref.set({ awaitPin: null }, { merge: true });
      await reply((await approvePayment(uid, wantPin.payId, cmd.text.trim())).msg);
      return true;
    }

    switch (cmd.kind) {
      case "help": await reply(HELP); return true;
      case "jobs":
      case "status": await reply(await pcStatusText(uid, chatId)); return true;
      case "stop": await reply(await stopPcTask(uid, chatId)); return true;
      case "deny": await reply((await denyPayment(uid, cmd.id)).msg); return true;
      case "approve": return startApprove(cmd.id, cmd.pin);
      case "skip":
        if (!ask) { await reply("No question is pending right now."); return true; }
        await answer(ask, ask.kind === "choice" ? "Cancel" : "");
        return true;
      case "callback": {
        if (cmd.action === "ap") return startApprove(cmd.value);
        if (cmd.action === "dn") { await reply((await denyPayment(uid, cmd.value)).msg); return true; }
        if (!ask) { await reply("This question is no longer pending (it may have expired)."); return true; }
        if (cmd.action === "sk") { await answer(ask, ask.kind === "choice" ? "Cancel" : ""); return true; }
        const opt = ask.options[Number(cmd.value)];
        if (!opt) { await reply("That option was not found."); return true; }
        await answer(ask, opt);
        return true;
      }
      case "text": {
        if (!ask || ask.kind === "login") return false; // a login is answered in the app (passwords never travel through chat apps)
        if (ask.kind === "text") { await answer(ask, cmd.text.slice(0, 2000)); return true; }
        let opt = matchOption(cmd.text, ask.options);
        if (!opt && YES.test(cmd.text) && ask.options.includes("Approve")) opt = "Approve";
        if (!opt && NO.test(cmd.text) && ask.options.includes("Cancel")) opt = "Cancel";
        if (!opt) {
          await reply("Choose an option: " + ask.options.map((o, i) => `${i + 1}. ${o}`).join("  ") + "  (or /skip)");
          return true;
        }
        await answer(ask, opt);
        return true;
      }
    }
    return false;
  } catch (e) {
    await reply(`⚠️ ${friendlyErrorText(e, "Something went wrong. Please try again in a moment.")}`).catch(() => {});
    return true;
  }
}