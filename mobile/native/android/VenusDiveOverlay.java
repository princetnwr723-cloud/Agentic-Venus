package com.agenticvenus.app;

import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * The floating Venus Dive bubble, drawn over every app (an accessibility overlay: it needs no extra permission).
 * Idle: a small mic button. Working: what Venus is doing + Stop. Confirm: a question + Yes / No. All of it can be dragged.
 */
final class VenusDiveOverlay {
    interface Cb { void onMic(); void onStop(); }

    private static final int BRAND = Color.parseColor("#5B4CF5");
    private final Context ctx;
    private final Cb cb;
    private final WindowManager wm;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ArrayBlockingQueue<Boolean> answer = new ArrayBlockingQueue<>(1);

    private LinearLayout root, row;
    private TextView status, mic, stop, yes, no;
    private WindowManager.LayoutParams lp;
    private boolean attached = false;
    private int token = 0; // a newer screen state cancels the "go back to idle" timer of an older one

    VenusDiveOverlay(Context ctx, Cb cb) {
        this.ctx = ctx;
        this.cb = cb;
        this.wm = (WindowManager) ctx.getSystemService(Context.WINDOW_SERVICE);
    }

    private int dp(float v) { return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, ctx.getResources().getDisplayMetrics())); }

    private TextView button(String label, int bg) {
        TextView t = new TextView(ctx);
        t.setText(label);
        t.setTextColor(Color.WHITE);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(14), dp(8), dp(14), dp(8));
        GradientDrawable g = new GradientDrawable();
        g.setColor(bg);
        g.setCornerRadius(dp(22));
        t.setBackground(g);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        p.setMargins(dp(3), dp(3), dp(3), dp(3));
        t.setLayoutParams(p);
        return t;
    }

    /** Dragging by finger; a touch that did not move is a tap. */
    private View.OnTouchListener dragger(final Runnable onTap) {
        return new View.OnTouchListener() {
            float dx, dy; int sx, sy; boolean moved;
            @Override public boolean onTouch(View v, MotionEvent e) {
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN: dx = e.getRawX(); dy = e.getRawY(); sx = lp.x; sy = lp.y; moved = false; return true;
                    case MotionEvent.ACTION_MOVE:
                        if (Math.abs(e.getRawX() - dx) > dp(8) || Math.abs(e.getRawY() - dy) > dp(8)) moved = true;
                        if (moved && attached) { lp.x = sx + Math.round(e.getRawX() - dx); lp.y = sy + Math.round(e.getRawY() - dy); try { wm.updateViewLayout(root, lp); } catch (Exception ignored) { } }
                        return true;
                    case MotionEvent.ACTION_UP: if (!moved && onTap != null) onTap.run(); return true;
                    default: return true;
                }
            }
        };
    }

    void show() {
        main.post(new Runnable() { @Override public void run() {
            if (attached) return;
            root = new LinearLayout(ctx);
            root.setOrientation(LinearLayout.VERTICAL);
            root.setPadding(dp(8), dp(6), dp(8), dp(6));
            GradientDrawable bg = new GradientDrawable();
            bg.setColor(Color.parseColor("#EB101014"));
            bg.setCornerRadius(dp(26));
            bg.setStroke(dp(1), BRAND);
            root.setBackground(bg);

            status = new TextView(ctx);
            status.setTextColor(Color.parseColor("#F1F0EC"));
            status.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            status.setMaxLines(4);
            status.setMaxWidth(Math.round(ctx.getResources().getDisplayMetrics().widthPixels * 0.72f));
            status.setPadding(dp(8), dp(4), dp(8), dp(2));
            status.setOnTouchListener(dragger(null));
            root.addView(status);

            row = new LinearLayout(ctx);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            mic = button("\uD83C\uDFA4 Venus", BRAND);
            mic.setOnTouchListener(dragger(new Runnable() { @Override public void run() { cb.onMic(); } }));
            stop = button("\u25A0 Stop", Color.parseColor("#D64545"));
            stop.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { cancelWaits(); cb.onStop(); } });
            yes = button("Allow", Color.parseColor("#2E9E5B"));
            yes.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { answer.clear(); answer.offer(Boolean.TRUE); } });
            no = button("Cancel", Color.parseColor("#6B6B78"));
            no.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { answer.clear(); answer.offer(Boolean.FALSE); } });
            row.addView(mic); row.addView(stop); row.addView(yes); row.addView(no);
            root.addView(row);

            lp = new WindowManager.LayoutParams(
                    WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                    PixelFormat.TRANSLUCENT);
            lp.gravity = Gravity.TOP | Gravity.START;
            lp.x = dp(12);
            lp.y = dp(150);
            try { wm.addView(root, lp); attached = true; } catch (Exception e) { attached = false; return; }
            render("idle", "");
        } });
    }

    void hide() {
        main.post(new Runnable() { @Override public void run() {
            if (attached) { try { wm.removeView(root); } catch (Exception ignored) { } attached = false; }
        } });
    }

    /** idle | listening | working | confirm | ask | done | error */
    void render(final String state, final String text) {
        main.post(new Runnable() { @Override public void run() {
            if (!attached) return;
            final int my = ++token;
            boolean idle = state.equals("idle");
            boolean busy = state.equals("working") || state.equals("listening") || state.equals("ask");
            boolean confirm = state.equals("confirm");
            boolean finished = state.equals("done") || state.equals("error");
            String t = text == null ? "" : text;
            if (state.equals("listening") && t.isEmpty()) t = "Listening\u2026";
            status.setVisibility(idle || t.isEmpty() ? View.GONE : View.VISIBLE);
            status.setText(t);
            mic.setVisibility(idle || finished ? View.VISIBLE : View.GONE);
            stop.setVisibility(busy ? View.VISIBLE : View.GONE);
            yes.setVisibility(confirm ? View.VISIBLE : View.GONE);
            no.setVisibility(confirm ? View.VISIBLE : View.GONE);
            if (finished) {
                main.postDelayed(new Runnable() { @Override public void run() { if (token == my) render("idle", ""); } }, 6000);
            }
        } });
    }

    /** The agent thread waits here for Allow / Cancel. Anything but a clear "Allow" (also a timeout or Stop) counts as no. */
    boolean waitAnswer() {
        try {
            Boolean b = answer.poll(60, TimeUnit.SECONDS);
            return b != null && b.booleanValue();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    void clearAnswer() { answer.clear(); }
    void cancelWaits() { answer.clear(); answer.offer(Boolean.FALSE); }
}
