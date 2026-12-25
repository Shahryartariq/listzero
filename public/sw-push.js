/*
 * Reminders, in the service worker (vite.config.ts adds this file to the one Workbox writes).
 * A push from the server is shown as a notification; a click on any Listzero notification opens
 * the task in a Listzero window that is already open, or in a new one. A window this service worker
 * does not control (after a hard reload, say) can't be sent to a page, so it is left as it is.
 */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  event.waitUntil(
    self.registration.showNotification(typeof data.title === "string" ? data.title : "Listzero", {
      body: typeof data.body === "string" ? data.body : "",
      tag: typeof data.tag === "string" ? data.tag : undefined,
      icon: "/icon-192.png",
      data: { url: typeof data.url === "string" ? data.url : "/today" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const wanted = (event.notification.data && event.notification.data.url) || "/today";
  const url = new URL(wanted, self.location.origin);
  // Only ever into Listzero itself.
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window" });
      for (const client of open) {
        if ("focus" in client) {
          await client.focus();
          if ("navigate" in client) await client.navigate(url.href);
          return;
        }
      }
      await self.clients.openWindow(url.href);
    })(),
  );
});
