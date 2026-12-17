package com.agenticvenus.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;

/**
 * An exact alarm went off. Works with the app closed: it only needs one short network call, so no WebView.
 * The alarm itself only holds the CPU awake while onReceive() runs; the network call runs on another thread, so we hold our own
 * wake lock until it is done. Without it a phone in deep sleep can go back to sleep in the middle of the call and the routine starts late.
 */
public class VenusAlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        final PendingResult pending = goAsync();
        final Context app = context.getApplicationContext();
        final String action = intent.getAction();
        final String id = intent.getStringExtra("id");
        final String name = intent.getStringExtra("name");
        final long at = intent.getLongExtra("at", System.currentTimeMillis());
        final int attempt = intent.getIntExtra("attempt", 0);
        PowerManager.WakeLock lock = null;
        try {
            PowerManager pm = (PowerManager) app.getSystemService(Context.POWER_SERVICE);
            lock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "venus:alarm");
            lock.setReferenceCounted(false);
            lock.acquire(60_000L); // never longer than a minute, even if something hangs
        } catch (Throwable ignored) { lock = null; }
        final PowerManager.WakeLock held = lock;
        new Thread(() -> {
            try {
                VenusCore.handle(app, action, id, at, name == null ? "Routine" : name, attempt);
            } catch (Throwable ignored) {
            } finally {
                try { if (held != null && held.isHeld()) held.release(); } catch (Throwable ignored) { }
                pending.finish();
            }
        }, "venus-alarm").start();
    }
}
