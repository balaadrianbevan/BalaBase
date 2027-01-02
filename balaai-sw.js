const CACHE="balaai-shell-v1";
const SHELL=["/","/manifest.webmanifest","/balaai-icon.svg","/balaai-install.js"];
self.addEventListener("install",event=>{event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener("activate",event=>{event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim()))});
self.addEventListener("fetch",event=>{
 const request=event.request,url=new URL(request.url);
 if(request.method!=="GET"||url.origin!==self.location.origin||url.pathname.startsWith("/api/"))return;
 if(request.mode==="navigate"){event.respondWith(fetch(request).catch(()=>caches.match("/")));return}
 if(SHELL.includes(url.pathname)){event.respondWith(caches.match(request).then(cached=>cached||fetch(request)));return}
});
