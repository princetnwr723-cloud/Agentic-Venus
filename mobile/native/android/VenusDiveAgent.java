package com.agenticvenus.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * The Venus Dive loop: look at the screen (as text), ask the server what to do (/api/dive/step), do up to 4 actions, wait until the
 * screen settles, repeat. It uses the login the scheduler already keeps (VenusCore), so it works with the app closed.
 * The phone re-checks every action: password fields, unsafe links, and anything that looks like paying / deleting / calling asks first.
 */
final class VenusDiveAgent {
    interface Listener { void on(String state, String text); }

    static volatile Listener listener;
    static volatile String lastState = "idle";
    static volatile String lastText = "";

    private static final int MAX_STEPS = 40;
    private static final long MAX_MS = 5 * 60_000L;
    private static final String PREFS = "venus_dive";
    private static final Pattern RISKY = Pattern.compile("\\b(pay|payment|transfer|send money|buy|purchase|place order|order now|checkout|delete|remove|uninstall|erase|factory reset|sign out|log out|logout|call|donate|subscribe)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern RISKY_PAYMENT_APP = Pattern.compile("\\b(send|submit|confirm|proceed|continue|ok|done|approve|authori[sz]e)\\b", Pattern.CASE_INSENSITIVE);
    private static final String[] PAYMENT_PKGS = {"paisa", "phonepe", "paytm", "bhim", "upi", "bank", "wallet", "razorpay", "sbi", "hdfc", "icici", "axis", "kotak"};

    /** Thrown to end the run with a message the user will see. */
    private static final class Stop extends RuntimeException {
        final String state;
        Stop(String state, String msg) { super(msg); this.state = state; }
    }

    private final VenusDiveService svc;
    private final Context ctx;
    private volatile boolean stop = false;
    private volatile boolean running = false;
    private Thread thread;
    private String lang = "en-IN";
    private boolean speak = true;
    private volatile boolean prewarmed = false;

    VenusDiveAgent(VenusDiveService svc) {
        this.svc = svc;
        this.ctx = svc.getApplicationContext();
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        lang = p.getString("lang", "en-IN");
        speak = p.getBoolean("speak", true);
    }

    static void emit(String state, String text) {
        lastState = state;
        lastText = text == null ? "" : text;
        Listener l = listener;
        if (l != null) { try { l.on(state, lastText); } catch (Exception ignored) { } }
        VenusDiveService s = VenusDiveService.inst;
        if (s != null && s.overlay != null) s.overlay.render(state, lastText);
    }

    static void saveSettings(Context ctx, String lang, boolean speak) {
        SharedPreferences.Editor e = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
        if (lang != null && !lang.isEmpty()) e.putString("lang", lang);
        e.putBoolean("speak", speak).apply();
        VenusDiveService s = VenusDiveService.inst;
        if (s != null && s.agent != null) { if (lang != null && !lang.isEmpty()) s.agent.lang = lang; s.agent.speak = speak; }
    }

    boolean isRunning() { return running; }

    // ------------------------------------------------------------ start / stop
    /** The mic bubble (or the app's mic button): listen, warm the connection while the user is still talking, then run. */
    void startVoice() {
        if (running) { stop(); return; } // tapping the bubble while it works means stop
        emit("listening", "");
        svc.voice.listen(lang, new VenusDiveVoice.Cb() {
            @Override public void onPartial(String t) {
                emit("listening", t);
                if (!prewarmed && t.trim().split("\\s+").length >= 2) { prewarmed = true; prewarm(); }
            }
            @Override public void onFinal(String t) { prewarmed = false; start(t); }
            @Override public void onError(String why) { prewarmed = false; emit("error", why); }
        });
    }

    /** Wakes the server function and refreshes the login token now, so the first real step does not pay for them. */
    private void prewarm() {
        new Thread(new Runnable() { @Override public void run() {
            try { VenusCore.api(ctx, "GET", "/api/dive/step", null, 8000); } catch (Exception ignored) { }
        } }, "venus-dive-warm").start();
    }

    synchronized boolean start(final String goal) {
        if (running || goal == null || goal.trim().isEmpty()) return false;
        running = true;
        stop = false;
        thread = new Thread(new Runnable() { @Override public void run() { runLoop(goal.trim()); } }, "venus-dive");
        thread.start();
        return true;
    }

    void stop() {
        stop = true;
        if (svc.voice != null) svc.voice.cancel();
        if (svc.overlay != null) svc.overlay.cancelWaits();
        Thread t = thread;
        if (t != null && running) t.interrupt();
        if (!running) emit("idle", "");
    }

    private void checkStop() { if (stop) throw new Stop("idle", "Stopped."); }

    // ------------------------------------------------------------ the loop
    private void runLoop(String goal) {
        ArrayList<String> hist = new ArrayList<>();
        long t0 = SystemClock.uptimeMillis();
        int lastHash = 0, same = 0, noop = 0;
        try {
            if (!VenusCore.configured(ctx)) throw new Stop("error", "Open the Venus app once and sign in.");
            emit("working", "Starting\u2026");
            for (int step = 0; step < MAX_STEPS; step++) {
                checkStop();
                if (SystemClock.uptimeMillis() - t0 > MAX_MS) throw new Stop("done", "Time limit reached (5 minutes), so I stopped.");
                VenusDiveService.Snap snap = svc.snapshot();
                same = (step > 0 && snap.hash == lastHash) ? same + 1 : 0;
                lastHash = snap.hash;
                if (same >= 4) throw new Stop("done", "I am stuck on this screen, so I stopped.");

                JSONObject req = new JSONObject();
                req.put("goal", goal).put("screen", snap.text).put("pkg", snap.pkg).put("step", step).put("history", new JSONArray(hist));
                JSONObject rep = callServer(req);
                checkStop();

                String say = text(rep, "say"), done = text(rep, "done"), ask = text(rep, "ask"), confirm = text(rep, "confirm");
                if (!say.isEmpty()) emit("working", say);
                if (!done.isEmpty()) throw new Stop("done", done);
                if (!ask.isEmpty()) {
                    String ans = askUser(ask);
                    if (ans == null) throw new Stop("done", "No answer, so I stopped.");
                    goal = goal + "\nQuestion: " + ask + "\nUser answered: " + ans;
                    hist.add("asked \"" + ask + "\", user said \"" + ans + "\"");
                    continue;
                }
                boolean approved = false;
                if (!confirm.isEmpty()) {
                    if (!confirmUser(confirm)) throw new Stop("done", "Cancelled. I did nothing more.");
                    approved = true;
                    hist.add("user approved: " + confirm);
                }
                JSONArray acts = rep.optJSONArray("actions");
                if (acts == null || acts.length() == 0) {
                    if (++noop >= 2) throw new Stop("done", "I could not work out the next step.");
                    hist.add("(no action returned)");
                    continue;
                }
                noop = 0;
                String pkg0 = snap.pkg;
                boolean slow = false;
                for (int i = 0; i < acts.length(); i++) {
                    checkStop();
                    JSONObject a = acts.getJSONObject(i);
                    String kind = a.optString("a");
                    String res = exec(snap, a, approved);
                    if (res.equals("declined")) throw new Stop("done", "Cancelled. I did nothing more.");
                    hist.add(describe(snap, a) + " -> " + res);
                    if (kind.equals("open") || kind.equals("intent")) slow = true;
                    if (!res.startsWith("ok")) break;
                    if (i < acts.length() - 1) {
                        svc.settle(60, 500);
                        if (!pkg0.equals(svc.currentPkg())) break; // another app came up: the rest of this batch no longer fits
                    }
                }
                while (hist.size() > 8) hist.remove(0);
                svc.settle(slow ? 400 : 120, slow ? 2600 : 1800);
            }
            throw new Stop("done", "That took too many steps, so I stopped.");
        } catch (Stop s) {
            finish(s.state, s.getMessage());
        } catch (Exception e) {
            finish(stop ? "idle" : "error", stop ? "Stopped." : "Something went wrong: " + String.valueOf(e.getMessage()));
        }
    }

    private void finish(String state, String msg) {
        running = false;
        boolean quiet = state.equals("idle");
        emit(state, quiet ? "" : msg);
        if (!quiet && svc.voice != null && speak && state.equals("done")) svc.voice.speak(msg, lang);
    }

    private static String text(JSONObject o, String k) {
        if (o == null || o.isNull(k)) return "";
        String s = o.optString(k, "");
        return "null".equals(s) ? "" : s.trim();
    }

    // ------------------------------------------------------------ talking to the server
    private JSONObject callServer(JSONObject req) throws Exception {
        String body = req.toString();
        Exception last = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            checkStop();
            try {
                VenusCore.Res r = VenusCore.api(ctx, "POST", "/api/dive/step", body, 40_000);
                if (r.code == 200) return new JSONObject(r.body);
                String err = "";
                try { err = new JSONObject(r.body).optString("error", ""); } catch (Exception ignored) { }
                if (r.code == 402) throw new Stop("error", err.isEmpty() ? "Your plan limit is used up." : err);
                if (r.code == 401) throw new Stop("error", "Please sign in again in the Venus app.");
                if (r.code == 400) throw new Stop("error", err.isEmpty() ? "The request was refused." : err);
                last = new IOException("server " + r.code + (err.isEmpty() ? "" : ": " + err));
            } catch (Stop s) {
                throw s;
            } catch (IOException e) {
                last = e;
            }
            VenusDiveService.sleep(500L * (attempt + 1));
        }
        throw new Stop("error", last instanceof IOException && String.valueOf(last.getMessage()).startsWith("server") ? "The AI server is busy. Try again in a moment." : "No internet connection.");
    }

    // ------------------------------------------------------------ the user: questions and approvals
    private String askUser(String q) {
        if (svc.voice != null && speak) svc.voice.speak(q, lang);
        emit("ask", q);
        final ArrayBlockingQueue<String> box = new ArrayBlockingQueue<>(1);
        final String question = q;
        VenusDiveService.sleep(speak ? 1200 : 0); // do not listen to our own voice
        svc.voice.listen(lang, new VenusDiveVoice.Cb() {
            @Override public void onPartial(String t) { emit("ask", question + "\n" + t); }
            @Override public void onFinal(String t) { box.offer(t); }
            @Override public void onError(String why) { box.offer(""); }
        });
        try {
            String r = box.poll(45, TimeUnit.SECONDS);
            svc.voice.cancel();
            return r == null || r.isEmpty() ? null : r;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        }
    }

    private boolean confirmUser(String q) {
        if (svc.overlay == null) return false;
        svc.overlay.clearAnswer();
        if (svc.voice != null && speak) svc.voice.speak(q, lang);
        emit("confirm", q);
        boolean ok = svc.overlay.waitAnswer();
        if (!stop) emit("working", ok ? "Okay, going ahead\u2026" : "Cancelled");
        return ok;
    }

    // ------------------------------------------------------------ doing one action
    private static boolean paymentApp(String pkg) {
        String p = pkg == null ? "" : pkg.toLowerCase(Locale.ROOT);
        for (String k : PAYMENT_PKGS) if (p.contains(k)) return true;
        return false;
    }

    /** The phone's own last check before touching something that spends, deletes or calls. */
    private boolean needsAsk(VenusDiveService.Snap snap, String label) {
        if (label.isEmpty()) return false;
        if (RISKY.matcher(label).find()) return true;
        return paymentApp(snap.pkg) && RISKY_PAYMENT_APP.matcher(label).find();
    }

    private String exec(VenusDiveService.Snap snap, JSONObject a, boolean approved) {
        String kind = a.optString("a");
        switch (kind) {
            case "tap":
            case "long": {
                int n = a.optInt("n", -1);
                String label = snap.label(n);
                if (!approved && needsAsk(snap, label) && !confirmUser("Tap \"" + label + "\"?")) return "declined";
                return svc.tapNode(snap, n, kind.equals("long"));
            }
            case "tapxy": return svc.tapXY(a.optInt("x", -1), a.optInt("y", -1), false);
            case "type": return svc.typeText(snap, a.has("n") ? a.optInt("n", -1) : -1, a.optString("t", ""), a.optBoolean("enter", false));
            case "scroll": return svc.scroll(snap, a.optString("d", "down"));
            case "back": case "home": case "recents": case "notifications": return svc.global(kind);
            case "open": return svc.openApp(a.optString("app", ""));
            case "intent": return svc.openUri(a.optString("uri", ""));
            case "wait": VenusDiveService.sleep(Math.max(100, Math.min(3000, a.optInt("ms", 500)))); return "ok";
            default: return "fail: unknown action";
        }
    }

    private static String clip(String s, int n) { return s.length() > n ? s.substring(0, n) + "\u2026" : s; }

    private String describe(VenusDiveService.Snap snap, JSONObject a) {
        String k = a.optString("a");
        switch (k) {
            case "tap": case "long": return k + " [" + a.optInt("n", -1) + "] \"" + clip(snap.label(a.optInt("n", -1)), 30) + "\"";
            case "type": return "type \"" + clip(a.optString("t", ""), 30) + "\"";
            case "open": return "open " + clip(a.optString("app", ""), 30);
            case "intent": return "link " + clip(a.optString("uri", ""), 50);
            case "scroll": return "scroll " + a.optString("d", "down");
            default: return k;
        }
    }
}
