/* Borç Takip — çevrimdışı çalışma. Sürüm değişince eski önbellek silinir. */
var CACHE = 'borc-takip-v1.9.0-1b83247230';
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
/* Dosya özetleri (SHA-256) yayında yazılır; yereldeyken boştur. Yarım inmiş ya da eski kalmış tek dosya bile varsa
   kurulum yapılmaz: telefondaki sürüm olduğu gibi çalışır, sonraki açılışta yeniden denenir. */
var OZET = {
  'index.html': '1d72695047b68b3eb916e959cc818d09dd40fc61d95b7c4942d539b016b7ff60',
  'manifest.webmanifest': '0f8710f57b7d273ee5a8eeda75ec341b37ff59af3c671c61993956ae54d42508',
  'css/app.css': '905a3524d03c8febe931580dab64772f7d428af58c5da73710da41f6eb827021',
  'js/logic.js': '2a9649aa6d0c1690c66f390f74720484ca7dff99b91b2e7b371473b72fd3e0da',
  'js/store.js': 'ab9ddec78129f47d2b5393c68be26e1274e1e6b723b7153249c3b09400df93be',
  'js/yedek.js': '58df71268b41a6e70db99ed9c6cc692ce52f4b449d873fc2bb1a29fb7fb3340e',
  'js/final.js': '59e4a75d38ad5cdc8c9bd09cee2584ae4b0410cbc813a8b28d9f293105d3860e',
  'js/app.js': 'ad5ea872866b18093655e15eca219cfd70d746c835a6af765146b577620e7070',
  'icons/apple-touch-icon.png': '2d4e4d8dc27995786c20200884912bd4677b3027e075d268621e88b5571e66ba',
  'icons/icon-192.png': '4fdbffcf7a5b2cc142345fe8ad892bf17a19ed20d473971c07fbb65cf66f8d13',
  'icons/icon-512.png': 'c4b0b9cef6b0c1d483408eb5364b773c558a97e6a6458bd501a7fce5b7d98bb6',
  'icons/icon-maskable-192.png': '39f0fe92f4235ccfa03ebc44e855c2b89aae1e2eaab4be7f9a4b026cd25709a2',
  'icons/icon-maskable-512.png': 'df860459d243f5c6295d4552d1602947f6d9abc96848f90b49b1bada815dc7f6',
  'icons/icon.svg': 'dd2ac4794e95e0244013b5d4741b23088c53b1c47da442f68e50bfa7beb2f4af'
};
function saglam(f, r) {
  if (!r || !r.ok || r.status !== 200) return Promise.reject(new Error('inmedi: ' + f));
  var h = OZET[f === './' ? 'index.html' : f];
  if (!h || !self.crypto || !self.crypto.subtle) return Promise.resolve(r);
  return r.clone().arrayBuffer().then(function (b) { return self.crypto.subtle.digest('SHA-256', b); }).then(function (d) {
    var s = Array.prototype.map.call(new Uint8Array(d), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    if (s !== h) throw new Error('uyusmadi: ' + f);
    return r;
  });
}
/* Olmasa da kurulum bozulmasın (yayında video yoksa final YouTube yedeğine düşer) */
var OPTIONAL = [
  'media/final.mp4',
  'media/final-kapak.jpg'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // cache: 'reload' → tarayıcının HTTP önbelleğindeki eski dosyalar yeni sürüme karışmasın (GitHub Pages 10 dk önbellekler)
    // Önce hepsi iner ve denetlenir, sonra yazılır.
    return Promise.all(FILES.map(function (f) {
      return fetch(new Request(f, { cache: 'reload' })).then(function (r) { return saglam(f, r); });
    })).then(function (rs) {
      return Promise.all(rs.map(function (r, i) { return c.put(FILES[i], r); }));
    }).then(function () {
      return Promise.all(OPTIONAL.map(function (f) {
        return fetch(f, { cache: 'reload' }).then(function (r) { if (r && r.ok && r.status === 200) return c.put(f, r); }).catch(function () { });
      }));
    });
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE && k.indexOf('borc-takip-') === 0; }).map(function (k) { return caches.delete(k); }));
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
