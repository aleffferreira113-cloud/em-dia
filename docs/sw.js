const cacheName='em-dia-assets-v14';
const assets=['./','./?v=5','./?v=6','./?v=7','./?v=8','./?v=9','./?v=10','./?v=11','./?v=12','./?v=13','./?v=14','./index.html','./style.css?v=14','./app.js?v=14','./manifest.webmanifest?v=14','./icon.png?v=14','./icon-512.png'];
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
