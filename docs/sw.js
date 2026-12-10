const cacheName = 'em-dia-assets-v63';
const appShell = './index.html';
const assets = [
  appShell,
  './style.css?v=63',
  './brand.svg?v=63',
  './app.js?v=63',
  './access.js?v=63',
  './bank-import.js?v=63',
  './vendor/tesseract/tesseract.min.js?v=63',
  './manifest.webmanifest?v=63',
  './em-dia-icon.png?v=63',
  './icon.png',
  './icon-512.png',
  './em-dia-icon-512.png?v=63',
  './banks/brands.png?v=63'
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(assets.map(path=>new Request(new URL(path,self.registration.scope),{cache:'reload'})))
  ).then(()=>self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys
    .filter(key=>key.startsWith('em-dia-assets-') && key!==cacheName)
    .map(key=>caches.delete(key))
  )).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  const url = new URL(event.request.url);
  const root = new URL(self.registration.scope);
  const shell = new URL(appShell,root);
  if (event.request.method!=='GET' || url.origin!==root.origin) return;
  if (event.request.mode==='navigate' && [root.pathname,shell.pathname].includes(url.pathname)) {
    event.respondWith(fetch(event.request,{cache:'reload'}).catch(()=>caches.open(cacheName).then(cache=>cache.match(shell.href))));
    return;
  }
  if (!assets.some(asset=>new URL(asset,root).href===url.href)) return;
  event.respondWith(caches.open(cacheName).then(async cache=>{
    const cached = await cache.match(event.request);
    return cached || fetch(event.request);
  }));
});
