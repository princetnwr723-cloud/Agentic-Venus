package com.agenticvenus.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.graphics.drawable.IconCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Map;

/**
 * Rich buddy notifications: the alert looks like a message from the coworker —
 * round buddy avatar as the large icon / MessagingStyle person, buddy name as the
 * title, AgenticVenus small icon as badge. Server sends data-only messages so this
 * always runs, foreground or background. Any failure still shows a plain alert.
 */
public class VenusMessagingService extends FirebaseMessagingService {

    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> d = message.getData();
        if (d == null || d.isEmpty()) {
            if (message.getNotification() != null) {
                show("AgenticVenus", message.getNotification().getBody(), null, "venus_alerts", null, null);
            }
            return;
        }
        String title = first(d.get("title"), d.get("buddyName"), "AgenticVenus");
        String body = first(d.get("body"), "New update");
        String kind = first(d.get("kind"), "chat");
        String channel = channelFor(kind);
        Bitmap avatar = download(d.get("avatarUrl"));
        show(title, body, avatar, channel, d.get("url"), d.get("chatId"));
    }

    private static String first(String... values) {
        for (String v : values) if (v != null && !v.trim().isEmpty()) return v;
        return "";
    }

    private static String channelFor(String kind) {
        switch (kind) {
            case "proactive": return "venus_proactive";
            case "routine": return "venus_routines";
            case "needs_you": return "venus_alerts";
            default: return "venus_chat";
        }
    }

    private void ensureChannel(String id) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(id) != null) return;
        String name;
        switch (id) {
            case "venus_proactive": name = "Proactive suggestions"; break;
            case "venus_routines": name = "Routines"; break;
            case "venus_alerts": name = "Needs you"; break;
            default: name = "Coworker messages";
        }
        NotificationChannel ch = new NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH);
        ch.enableVibration(true);
        nm.createNotificationChannel(ch);
    }

    private Bitmap download(String url) {
        if (url == null || !url.startsWith("https://")) return null;
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(4000);
            c.setReadTimeout(4000);
            try (InputStream in = c.getInputStream()) {
                Bitmap raw = BitmapFactory.decodeStream(in);
                return raw == null ? null : circle(raw);
            }
        } catch (Exception e) {
            return null; // never block the alert on the picture
        }
    }

    private static Bitmap circle(Bitmap src) {
        int size = Math.min(src.getWidth(), src.getHeight());
        Bitmap out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint);
        paint.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
        Rect srcRect = new Rect((src.getWidth() - size) / 2, (src.getHeight() - size) / 2,
                (src.getWidth() + size) / 2, (src.getHeight() + size) / 2);
        canvas.drawBitmap(src, srcRect, new Rect(0, 0, size, size), paint);
        return out;
    }

    private void show(String title, String body, Bitmap avatar, String channel, String url, String chatId) {
        ensureChannel(channel);
        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (url != null && url.startsWith("/")) intent.setData(Uri.parse("agenticvenus://open" + url));
        if (chatId != null) intent.putExtra("chatId", chatId);
        PendingIntent pi = PendingIntent.getActivity(this, (title + body).hashCode(), intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, channel)
                .setSmallIcon(R.drawable.ic_stat_venus)
                .setContentTitle(title)
                .setContentText(body)
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(pi);

        if (avatar != null) {
            Person buddy = new Person.Builder()
                    .setName(title)
                    .setIcon(IconCompat.createWithBitmap(avatar))
                    .build();
            b.setLargeIcon(avatar)
             .setStyle(new NotificationCompat.MessagingStyle(buddy)
                     .setConversationTitle(title)
                     .addMessage(body, System.currentTimeMillis(), buddy));
        } else {
            b.setStyle(new NotificationCompat.BigTextStyle().bigText(body));
        }

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.notify((title + "|" + body).hashCode(), b.build());
    }
}
