package com.agenticvenus.app;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Path;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.view.KeyEvent;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Venus Dive, the phone's hands and eyes. It reads the screen as a text list of UI elements (the accessibility tree: no screenshots,
 * so it is fast and cheap) and does taps, typing, scrolling, app launches and links. The agent loop lives in VenusDiveAgent.
 * Everything here must be called from a background thread (it waits for the screen to settle), never from the main thread.
 */
public class VenusDiveService extends AccessibilityService {

    static volatile VenusDiveService inst;
    private static final int MAX_NODES = 160;
    private static final String[] SAFE_SCHEMES = {"tel", "sms", "smsto", "mailto", "geo", "http", "https"};

    volatile long lastEventAt = 0;
    volatile String frontPkg = "";
    VenusDiveOverlay overlay;
    VenusDiveVoice voice;
    VenusDiveAgent agent;
    private long volUpAt = 0, volDownAt = 0;

    /** What is on the screen right now: the text the model reads, and the real nodes behind its numbers. */
    static final class Snap {
        String pkg = "";
        String text = "";
        int hash = 0;
        final ArrayList<AccessibilityNodeInfo> nodes = new ArrayList<>();
        final ArrayList<String> labels = new ArrayList<>();
        String label(int n) { return n >= 0 && n < labels.size() ? labels.get(n) : ""; }
    }

    // ------------------------------------------------------------ lifecycle
    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        inst = this;
        voice = new VenusDiveVoice(this);
        agent = new VenusDiveAgent(this);
        overlay = new VenusDiveOverlay(this, new VenusDiveOverlay.Cb() {
            @Override public void onMic() { agent.startVoice(); }
            @Override public void onStop() { agent.stop(); }
        });
        overlay.show();
        VenusDiveAgent.emit("idle", "");
    }

    private void shutdown() {
        VenusDiveAgent a = agent; if (a != null) a.stop();
        VenusDiveVoice v = voice; if (v != null) v.destroy();
        VenusDiveOverlay o = overlay; if (o != null) o.hide();
        agent = null; voice = null; overlay = null;
        if (inst == this) inst = null;
    }

    @Override public boolean onUnbind(Intent intent) { shutdown(); return super.onUnbind(intent); }
    @Override public void onDestroy() { shutdown(); super.onDestroy(); }
    @Override public void onInterrupt() { VenusDiveAgent a = agent; if (a != null) a.stop(); }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent e) {
        if (e == null) return;
        // our own floating bubble changing must not look like "the app is still busy"
        CharSequence ep = e.getPackageName();
        if (ep != null && ep.toString().equals(getPackageName()) && !getPackageName().equals(frontPkg)) return;
        lastEventAt = SystemClock.uptimeMillis();
    }

    /** Volume up + volume down together = stop, even when the screen is not reachable. */
    @Override
    protected boolean onKeyEvent(KeyEvent ev) {
        if (ev.getAction() != KeyEvent.ACTION_DOWN) return false;
        long now = SystemClock.uptimeMillis();
        int k = ev.getKeyCode();
        if (k == KeyEvent.KEYCODE_VOLUME_UP) volUpAt = now;
        else if (k == KeyEvent.KEYCODE_VOLUME_DOWN) volDownAt = now;
        else return false;
        VenusDiveAgent a = agent;
        if (a != null && a.isRunning() && volUpAt > 0 && volDownAt > 0 && Math.abs(volUpAt - volDownAt) < 700) {
            volUpAt = 0; volDownAt = 0;
            a.stop();
            return true;
        }
        return false;
    }

    // ------------------------------------------------------------ eyes: the screen as text
    Snap snapshot() {
        Snap s = new Snap();
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return s;
        CharSequence p = root.getPackageName();
        s.pkg = p == null ? "" : p.toString();
        frontPkg = s.pkg;
        StringBuilder sb = new StringBuilder();
        walk(root, 0, s, sb);
        s.text = sb.toString();
        s.hash = s.text.hashCode();
        return s;
    }

    String currentPkg() {
        AccessibilityNodeInfo r = getRootInActiveWindow();
        CharSequence p = r == null ? null : r.getPackageName();
        return p == null ? "" : p.toString();
    }

    private void walk(AccessibilityNodeInfo n, int depth, Snap s, StringBuilder sb) {
        if (n == null || depth > 40 || s.nodes.size() >= MAX_NODES) return;
        if (!n.isVisibleToUser()) return;
        String label = labelOf(n);
        boolean click = n.isClickable(), edit = n.isEditable(), scroll = n.isScrollable(), check = n.isCheckable();
        if (!label.isEmpty() || click || edit || scroll || check) {
            int idx = s.nodes.size();
            s.nodes.add(n);
            s.labels.add(label);
            Rect r = new Rect();
            n.getBoundsInScreen(r);
            sb.append('[').append(idx).append("] ").append(roleOf(n)).append(' ');
            if (!label.isEmpty()) sb.append('"').append(label).append("\" ");
            if (click) sb.append("click ");
            if (n.isLongClickable()) sb.append("long ");
            if (edit) sb.append("edit ");
            if (scroll) sb.append("scroll ");
            if (check) sb.append(n.isChecked() ? "on " : "off ");
            if (!n.isEnabled()) sb.append("disabled ");
            if (n.isFocused()) sb.append("focus ");
            if (n.isPassword()) sb.append("pwd ");
            sb.append("@(").append(r.centerX()).append(',').append(r.centerY()).append(")\n");
        }
        int c = n.getChildCount();
        for (int i = 0; i < c && s.nodes.size() < MAX_NODES; i++) {
            AccessibilityNodeInfo ch = n.getChild(i);
            if (ch != null) walk(ch, depth + 1, s, sb);
        }
    }

    private static String labelOf(AccessibilityNodeInfo n) {
        if (n.isPassword()) return "(password field)"; // the content of a password field is never read
        CharSequence t = n.getText();
        if (t == null || t.length() == 0) t = n.getContentDescription();
        if ((t == null || t.length() == 0) && Build.VERSION.SDK_INT >= 26) t = n.getHintText();
        if (t == null || t.length() == 0) {
            String id = n.getViewIdResourceName();
            if (id != null && id.contains("/")) t = "#" + id.substring(id.lastIndexOf('/') + 1);
        }
        if (t == null) return "";
        String s = t.toString().replace('\n', ' ').replace('\r', ' ').replace('"', '\'').trim();
        return s.length() > 80 ? s.substring(0, 80) : s;
    }

    private static String roleOf(AccessibilityNodeInfo n) {
        CharSequence cn = n.getClassName();
        String c = cn == null ? "" : cn.toString();
        if (c.endsWith("EditText") || n.isEditable()) return "input";
        if (c.endsWith("Button") && !c.endsWith("ImageButton")) return "btn";
        if (c.endsWith("ImageButton") || c.endsWith("ImageView")) return "img";
        if (c.endsWith("CheckBox") || c.endsWith("Switch") || c.endsWith("RadioButton") || c.endsWith("ToggleButton")) return "toggle";
        if (c.endsWith("RecyclerView") || c.endsWith("ListView") || c.endsWith("ScrollView") || c.endsWith("ViewPager")) return "list";
        if (c.endsWith("TextView")) return "text";
        return "view";
    }

    // ------------------------------------------------------------ waiting: until the screen stops changing
    static void sleep(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }

    /** Waits at least minMs, then until no screen change was seen for 160 ms, but never longer than maxMs. Faster than fixed pauses. */
    void settle(long minMs, long maxMs) {
        long start = SystemClock.uptimeMillis();
        sleep(minMs);
        while (SystemClock.uptimeMillis() - start < maxMs) {
            if (SystemClock.uptimeMillis() - lastEventAt >= 160) return;
            sleep(40);
        }
    }

    // ------------------------------------------------------------ hands
    private boolean gesture(Path path, long durationMs) {
        if (Build.VERSION.SDK_INT < 24) return false;
        final CountDownLatch done = new CountDownLatch(1);
        final boolean[] ok = {false};
        GestureDescription gd = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 0, durationMs)).build();
        boolean sent = dispatchGesture(gd, new GestureResultCallback() {
            @Override public void onCompleted(GestureDescription d) { ok[0] = true; done.countDown(); }
            @Override public void onCancelled(GestureDescription d) { done.countDown(); }
        }, null);
        if (!sent) return false;
        try { done.await(1500, TimeUnit.MILLISECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        return ok[0];
    }

    String tapXY(int x, int y, boolean longPress) {
        Path p = new Path();
        p.moveTo(x, y);
        return gesture(p, longPress ? 700 : 60) ? "ok" : "fail: tap at the point did not go through";
    }

    private static Rect boundsOf(AccessibilityNodeInfo n) {
        Rect r = new Rect();
        n.getBoundsInScreen(r);
        return r;
    }

    String tapNode(Snap s, int n, boolean longPress) {
        if (n < 0 || n >= s.nodes.size()) return "fail: there is no element [" + n + "] on this screen";
        AccessibilityNodeInfo node = s.nodes.get(n);
        Rect r = boundsOf(node);
        node.refresh();
        AccessibilityNodeInfo cur = node;
        for (int up = 0; up < 6 && cur != null; up++) {
            if (longPress ? cur.isLongClickable() : cur.isClickable()) {
                if (cur.performAction(longPress ? AccessibilityNodeInfo.ACTION_LONG_CLICK : AccessibilityNodeInfo.ACTION_CLICK)) return "ok";
                break;
            }
            cur = cur.getParent();
        }
        // not clickable by the book (custom views, games, web pages): touch it where it is
        return tapXY(r.centerX(), r.centerY(), longPress);
    }

    String typeText(Snap s, int n, String text, boolean enter) {
        AccessibilityNodeInfo t;
        if (n >= 0) {
            if (n >= s.nodes.size()) return "fail: there is no element [" + n + "] on this screen";
            t = s.nodes.get(n);
            t.refresh();
        } else {
            AccessibilityNodeInfo root = getRootInActiveWindow();
            t = root == null ? null : root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        }
        if (t == null) return "fail: no text field is focused, tap a field first";
        if (t.isPassword()) return "blocked: Venus never types into password fields";
        if (!t.isEditable()) return "fail: that element is not a text field";
        if (!t.isFocused()) {
            t.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
            t.performAction(AccessibilityNodeInfo.ACTION_CLICK);
            sleep(120);
        }
        Bundle b = new Bundle();
        b.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        if (!t.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b)) return "fail: the field did not accept text";
        if (enter) {
            if (Build.VERSION.SDK_INT >= 30) {
                sleep(80);
                t.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId());
            } else {
                return "ok (this Android cannot press enter: tap the send/search button)";
            }
        }
        return "ok";
    }

    String scroll(Snap s, String dir) {
        AccessibilityNodeInfo best = null;
        long bestArea = 0;
        for (AccessibilityNodeInfo n : s.nodes) {
            if (!n.isScrollable()) continue;
            Rect r = boundsOf(n);
            long area = (long) r.width() * r.height();
            if (area > bestArea) { best = n; bestArea = area; }
        }
        if (best != null) {
            best.refresh();
            int id;
            if (Build.VERSION.SDK_INT >= 23) {
                switch (dir) {
                    case "up": id = AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_UP.getId(); break;
                    case "left": id = AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_LEFT.getId(); break;
                    case "right": id = AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_RIGHT.getId(); break;
                    default: id = AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_DOWN.getId();
                }
            } else {
                id = (dir.equals("up") || dir.equals("left")) ? AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD : AccessibilityNodeInfo.ACTION_SCROLL_FORWARD;
            }
            return best.performAction(id) ? "ok" : "ok (already at the end)";
        }
        // nothing marked scrollable (web pages, maps): swipe with a finger
        DisplayMetrics m = getResources().getDisplayMetrics();
        float w = m.widthPixels, h = m.heightPixels;
        Path p = new Path();
        switch (dir) {
            case "up": p.moveTo(w / 2, h * 0.3f); p.lineTo(w / 2, h * 0.7f); break;
            case "left": p.moveTo(w * 0.2f, h / 2); p.lineTo(w * 0.8f, h / 2); break;
            case "right": p.moveTo(w * 0.8f, h / 2); p.lineTo(w * 0.2f, h / 2); break;
            default: p.moveTo(w / 2, h * 0.7f); p.lineTo(w / 2, h * 0.3f);
        }
        return gesture(p, 260) ? "ok" : "fail: swipe did not go through";
    }

    String global(String what) {
        int a;
        switch (what) {
            case "back": a = GLOBAL_ACTION_BACK; break;
            case "home": a = GLOBAL_ACTION_HOME; break;
            case "recents": a = GLOBAL_ACTION_RECENTS; break;
            default: a = GLOBAL_ACTION_NOTIFICATIONS;
        }
        return performGlobalAction(a) ? "ok" : "fail: the phone refused " + what;
    }

    private static String norm(String s) { return s == null ? "" : s.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", ""); }

    String openApp(String name) {
        String want = norm(name);
        if (want.isEmpty()) return "fail: no app name";
        PackageManager pm = getPackageManager();
        Intent q = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> apps = pm.queryIntentActivities(q, 0);
        String bestPkg = null;
        int bestScore = 0;
        ArrayList<String> hints = new ArrayList<>();
        for (ResolveInfo ri : apps) {
            String label = norm(String.valueOf(ri.loadLabel(pm)));
            String pkg = ri.activityInfo.packageName;
            int score = label.equals(want) ? 4 : label.startsWith(want) ? 3 : label.contains(want) ? 2 : norm(pkg).contains(want) ? 1 : 0;
            if (score > bestScore) { bestScore = score; bestPkg = pkg; }
            if (hints.size() < 3 && (want.contains(label) && label.length() > 2)) hints.add(String.valueOf(ri.loadLabel(pm)));
        }
        if (bestPkg == null) return "fail: no installed app is called \"" + name + "\"" + (hints.isEmpty() ? "" : " (similar: " + hints + ")");
        Intent i = pm.getLaunchIntentForPackage(bestPkg);
        if (i == null) return "fail: that app cannot be opened";
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { startActivity(i); } catch (Exception e) { return "fail: Android did not allow opening the app (" + e.getClass().getSimpleName() + "), use the home screen instead"; }
        return "ok";
    }

    static boolean safeUri(String uri) {
        if (uri == null) return false;
        int c = uri.indexOf(':');
        if (c <= 0) return false;
        String scheme = uri.substring(0, c).toLowerCase(Locale.ROOT);
        for (String s : SAFE_SCHEMES) if (s.equals(scheme)) return true;
        return false;
    }

    String openUri(String uri) {
        if (!safeUri(uri)) return "blocked: that kind of link is not allowed";
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            return "ok";
        } catch (Exception e) {
            return "fail: no app on this phone can open that link";
        }
    }
}
