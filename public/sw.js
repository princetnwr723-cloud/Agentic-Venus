// AgenticVenus web push: buddy avatar as icon, logo as badge, tap opens the chat.
self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { body: event.data ? event.data.text() : "" }; }
  const title = d.title || d.buddyName || "AgenticVenus";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: d.body || "New update",
      icon: d.avatarUrl || "/logo.png",
      badge: d.badgeUrl || "/logo.png",
      tag: d.chatId ? "venus-" + d.chatId : "venus",
      renotify: true,
      data: { url: d.url || "/dashboard" },
    })
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/dashboard";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) { if ("focus" in c) { c.navigate(url); return c.focus(); } }
      return clients.openWindow(url);
    })
  );
});
