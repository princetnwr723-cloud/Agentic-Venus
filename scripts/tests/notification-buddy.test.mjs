// Buddy notifications: payload identity + wiring assertions.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildNotification, parseBuddyColor, buddyAvatarUrl, NOTIFICATION_CHANNELS } from "../../lib/notification-core.ts";

const site = "https://www.agenticvnus.xyz";

test("title is the buddy name, avatar + badge + deep link ride along", () => {
  const n = buildNotification({
    text: "I found 3 invoices waiting.\nFollow-ups are ready to review.",
    chatId: "abc 1", site, buddyName: "Inbox Manager", buddyColor: "bd.cw-blue:#2f6df6",
  });
  assert.equal(n.title, "Inbox Manager");
  assert.match(n.body, /3 invoices/);
  assert.match(n.avatarUrl, /\/api\/buddy-avatar\?c=bd\.cw-blue%3A%232f6df6/);
  assert.equal(n.badgeUrl, site + "/logo.png");
  assert.equal(n.url, "/dashboard?chat=abc%201");
  assert.equal(n.data.buddyName, "Inbox Manager");
  assert.equal(n.channelId, "venus_chat");
});

test("kind detection: proactive / routine / needs_you channels", () => {
  const base = { chatId: "c", site, buddyName: "Main", buddyColor: "joy:#7c6cff" };
  assert.equal(buildNotification({ ...base, text: "💡 Shall I sort your inbox? Just say yes." }).channelId, "venus_proactive");
  assert.equal(buildNotification({ ...base, text: "🔁 Morning brief\n\nAll quiet." }).channelId, "venus_routines");
  assert.equal(buildNotification({ ...base, text: "⏸️ Approval needed for payment" }).channelId, "venus_alerts");
  assert.equal(Object.keys(NOTIFICATION_CHANNELS).length, 5);
});

test("no buddy -> AgenticVenus logo fallback, never broken", () => {
  const n = buildNotification({ text: "✅ Task done\n\nReport ready", chatId: "c", site });
  assert.equal(n.title, "✅ Task done");
  assert.equal(n.avatarUrl, site + "/logo.png");
  const n2 = buildNotification({ text: "hello", chatId: "c", site, buddyName: "  " });
  assert.equal(n2.title, "AgenticVenus");
  assert.equal(n2.avatarUrl, site + "/logo.png");
});

test("buddy colour parsing: buddy value, custom, preset, legacy", () => {
  assert.deepEqual(parseBuddyColor("bd.cw-blue:#2f6df6"), { hex: "#2f6df6", expr: "joy" });
  assert.deepEqual(parseBuddyColor("wink:#FF690C"), { hex: "#ff690c", expr: "wink" });
  assert.equal(parseBuddyColor("blue-wow").hex, "#1e88f0");
  assert.equal(parseBuddyColor("teal").hex, "#14b8a6");
  assert.equal(parseBuddyColor("").hex, "#7c6cff");
  assert.match(buddyAvatarUrl(site + "/", "joy:#fff000", "A B"), /n=A%20B$/);
});

test("wiring: server sends buddy identity, Android rich service, iOS mutable, web icon/badge", () => {
  const push = fs.readFileSync(new URL("../../lib/push-server.ts", import.meta.url), "utf8");
  assert.match(push, /buddyOf\(uid, chatId\)/);
  assert.match(push, /mutable-content/);
  assert.match(push, /imageUrl: n\.avatarUrl/);
  assert.match(push, /webPushToOwner/);
  const java = fs.readFileSync(new URL("../../mobile/native/android/VenusMessagingService.java", import.meta.url), "utf8");
  assert.match(java, /MessagingStyle/);
  assert.match(java, /setLargeIcon\(avatar\)/);
  assert.match(java, /ic_stat_venus/);
  const prep = fs.readFileSync(new URL("../../mobile/scripts/prepare-android.mjs", import.meta.url), "utf8");
  assert.match(prep, /VenusMessagingService/);
  assert.match(prep, /MESSAGING_EVENT/);
  const sw = fs.readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
  assert.match(sw, /icon: d\.avatarUrl/);
  assert.match(sw, /badge: d\.badgeUrl/);
});
