/* Borç Takip — çevrimdışı çalışma. Sürüm değişince eski önbellek silinir. */
var CACHE = 'borc-takip-v1.8.0-c1cde46ba1';
/* Yollar sw.js'e göre görelidir: alt yolda (ör. /depo/) da çalışır. */
var FILES = [
  './',
  'index.html',
  'css/app.css',
  'js/logic.js',
  'js/store.js',
  'js/yedek.js',
  'js/final.js',
  'js/app.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-192.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png'
];
/* Olmasa da kurulum bozulmasın (yayında video yoksa final YouTube yedeğine düşer) */
var OPTIONAL = [
  'media/final.mp4',
  'media/final-kapak.jpg'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // cache: 'reload' → tarayıcının HTTP önbelleğindeki eski dosyalar yeni sürüme karışmasın (GitHub Pages 10 dk önbellekler)
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); })).then(function () {
      return Promise.all(OPTIONAL.map(function (f) {
        return fetch(f, { cache: 'reload' }).then(function (r) { if (r && r.ok && r.status === 200) return c.put(f, r); }).catch(function () { });
      }));
    });
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

/* iPhone Safari videoyu parça parça (Range) ister; önbellekteki dosyadan 206 yanıtı üret */
function rangeResponse(req, res) {
  var header = req.headers.get('range');
  var m = /bytes=(\d*)-(\d*)/.exec(header || '');
  if (!m) return res;
  return res.arrayBuffer().then(function (buf) {
    var size = buf.byteLength;
    var start = m[1] === '' ? Math.max(0, size - (+m[2])) : +m[1];
    var end = m[1] !== '' && m[2] !== '' ? Math.min(+m[2], size - 1) : size - 1;
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    }
    return new Response(buf.slice(start, end + 1), {
      status: 206, statusText: 'Partial Content',
      headers: {
        'Content-Type': res.headers.get('Content-Type') || 'video/mp4',
        'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
        'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes'
      }
    });
  });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Sayfa açılışı: önbellekten ver (sorgu parametresi ne olursa olsun)
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('index.html').then(function (r) { return r || fetch(req); }).catch(function () { return caches.match('index.html'); }));
    return;
  }
  if (req.headers.get('range')) {
    e.respondWith(caches.match(req.url, { ignoreSearch: true }).then(function (r) { return r ? rangeResponse(req, r) : fetch(req); }));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(function (r) {
    return r || fetch(req).then(function (res) {
      if (res && res.ok && res.status === 200) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, copy); }); }
      return res;
    });
  }));
});
