// Service worker: מקבל התראות Push ומציג אותן. לא שומר דפים במטמון.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "יוגה עם ליאור";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/badge-96.png",
      tag: data.tag,
      dir: "rtl",
      lang: "he",
      data: { url: data.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const w of wins) {
        if (new URL(w.url).origin === self.location.origin) {
          // navigate עובד רק על חלון שה-service worker שולט בו; אחרת פותחים חלון חדש
          try {
            await w.focus();
            const done = await w.navigate(url);
            if (done) return done;
          } catch {
            /* ממשיכים לפתיחת חלון */
          }
          break;
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
