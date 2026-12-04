const cacheName='em-dia-assets-v4';
const assets=['./','./index.html','./style.css','./app.js?v=4','./manifest.webmanifest','./icon.png','./icon-512.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(assets)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('em-dia-assets-') && key!==cacheName).map(key=>caches.delete(key))))));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if (event.request.method!=='GET' || url.origin!==location.origin || !assets.some(asset=>new URL(asset,self.registration.scope).href===url.href)) return;
  event.respondWith(fetch(event.request).then(async response=>{
    if (response.ok) {const cache=await caches.open(cacheName);await cache.put(event.request,response.clone());}
    return response;
  }).catch(()=>caches.match(event.request)));
});
