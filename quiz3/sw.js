/* ============================================================
   sw.js — 离线缓存
   策略：有网络时一律取最新的并更新缓存；网络不通或 3 秒没有回应时用缓存。
   这样改了题库或代码后刷新就能看到，不会卡在旧版本上。
   同一个域名下还有别的站点，所以只管理自己前缀的缓存。
   ============================================================ */
const PREFIX = "quizv3-";
const CACHE = PREFIX + "v1";
const SHELL = [
  "./", "./index.html", "./app.css", "./core.js", "./t2s.js", "./app.js",
  "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png",
  "./data/index.json",
];
const NETWORK_WAIT = 3000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(networkFirst(req));
});

async function fromCache(cache, req) {
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  return req.mode === "navigate" ? cache.match("./index.html") : undefined;
}

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  const network = fetch(req).then((res) => {
    // 缓存时不带查询参数，避免 ?bank=… 这类地址各存一份
    if (res && res.ok) cache.put(req.url.split("?")[0], res.clone()).catch(() => {});
    return res;
  });
  network.catch(() => {});      // 已经用缓存回应之后，网络请求失败不必再报错
  let timer;
  const slow = new Promise((resolve) => { timer = setTimeout(() => fromCache(cache, req).then(resolve), NETWORK_WAIT); });
  try {
    // 网络慢时先看缓存里有没有；没有就继续等网络
    const first = await Promise.race([network, slow]);
    return first || (await network);
  } catch (err) {
    const hit = await fromCache(cache, req);
    if (hit) return hit;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
