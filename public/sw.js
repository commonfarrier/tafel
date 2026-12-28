/* Shows booking notifications. It does not cache pages. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  const d = e.data?.json() ?? {};
  e.waitUntil(self.registration.showNotification(d.title || "Seatscape", { body: d.body, image: d.image, icon: "/icon-192.png", badge: "/badge.png", tag: d.tag, renotify: !!d.tag, requireInteraction: !!d.image, data: { url: d.url || "/" }, actions: d.image ? [{ action: "open", title: "Show QR code" }] : [] }));
});
self.addEventListener("notificationclick", (e) => {
  const url = new URL(e.notification.data.url, location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((l) => { const c = l.find((c) => c.url.split("#")[0] === url); return c ? c.focus() : self.clients.openWindow(url); }));
});
