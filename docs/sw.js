const cacheName = 'em-dia-assets-v56';
const appShell = './index.html';
const assets = [
  appShell,
  './style.css?v=56',
  './brand.svg?v=56',
  './app.js?v=56',
  './access.js?v=56',
  './bank-import.js?v=56',
  './vendor/tesseract/tesseract.min.js?v=56',
  './manifest.webmanifest?v=56',
  './em-dia-icon.png?v=56',
  './icon.png',
  './icon-512.png',
  './em-dia-icon-512.png?v=56',
  './banks/brands.png?v=56'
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
