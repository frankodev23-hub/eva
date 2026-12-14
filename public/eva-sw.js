function safePath(value) {
  try {
    const url = new URL(value, self.location.origin);
    return url.origin === self.location.origin && url.pathname === "/employee" ? url.pathname + url.search : "/employee";
  } catch { return "/employee"; }
}

function recordOnce(id) {
  return new Promise((resolve) => {
    const request = indexedDB.open("eva-push-receipts", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("seen");
    request.onerror = () => resolve(true);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("seen", "readwrite");
      const records = tx.objectStore("seen");
      const insert = records.add(Date.now(), id);
      let added = true;
      insert.onerror = (event) => { event.preventDefault(); added = false; };
      const cursor = records.openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        if (row.value < Date.now() - 172800000) row.delete();
        row.continue();
      };
      tx.oncomplete = () => { db.close(); resolve(added); };
      tx.onabort = () => { db.close(); resolve(true); };
    };
  });
}

self.addEventListener("push", (event) => {
  event.waitUntil((async () => {
    let data;
    try { data = event.data?.json(); } catch { return; }
    if (!data || typeof data.id !== "string" || !/^[a-f0-9-]{36}$/i.test(data.id) || !(await recordOnce(data.id))) return;
    await self.registration.showNotification("EVA", {
      body: data.body === "Notificación de prueba." ? data.body : "Tienes un aviso operativo.",
      tag: data.id, icon: "/eva-icon-192.png", data: { href: safePath(data.href) },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const href = safePath(event.notification.data?.href);
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const employee = windows.find((client) => new URL(client.url).pathname === "/employee");
    if (employee) {
      const updated = await employee.navigate(href);
      if (updated) { await updated.focus(); return; }
    }
    await self.clients.openWindow(href);
  })());
});
