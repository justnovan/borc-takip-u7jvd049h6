/* Borç Takip — otomatik şifreli yedek.
   Veri telefonda (tarayıcıda, WebCrypto AES-GCM 256) şifrelenir, yedek sunucusuna yalnız şifreli hâli gider.
   Anahtar: bu telefonda üretilen 32 haneli kurtarma kodu (160 bit rastgele). Koddan HKDF-SHA256 ile üç ayrı anahtar
   türetilir: sunucuya kimlik (yalnız özeti sunucuda durur), şifreleme ve değişiklik özeti. Sunucu veriyi açamaz.
   Kod kaybolursa (telefon silinir ve kod saklanmamışsa) yedek açılamaz.
   Ne zaman gönderilir: veri değişince ~20 sn sonra, uygulama açılınca/öne gelince/internet gelince, günde en az bir kez.
   İnternet yoksa "bekliyor" işaretlenir (kalıcı), internet gelince en son hâl gönderilir. */
(function (root) {
  'use strict';
  var API = 'https://95-111-254-223.sslip.io/v1/';
  var CFG_KEY = 'borc-takip-yedek';
  var AAD = 'borc-takip-yedek-v1';
  var ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // Crockford base32 (I, L, O, U yok)
  var DAY = 86400000;
  var cryptoObj = root.crypto || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
  var enc = new TextEncoder(), dec = new TextDecoder();

  /* ---------- Saf yardımcılar (birim testli) ---------- */
  function b32(bytes) {
    var bits = 0, val = 0, out = '';
    for (var i = 0; i < bytes.length; i++) {
      val = (val << 8) | bytes[i]; bits += 8;
      while (bits >= 5) { out += ALPHA[(val >>> (bits - 5)) & 31]; bits -= 5; }
    }
    if (bits > 0) out += ALPHA[(val << (5 - bits)) & 31];
    return out;
  }
  function groupCode(s) { return s.match(/.{1,4}/g).join('-'); }
  function newCode() {
    var b = new Uint8Array(20);
    cryptoObj.getRandomValues(b);
    return groupCode(b32(b));
  }
  /* Elle yazılan kodu toparla: boşluk/tire yok sayılır, küçük harf olur, O→0, I/L→1. Geçersizse null. */
  function normCode(s) {
    var t = String(s || '').toUpperCase().replace(/[\s\-_.]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
    if (t.length !== 32) return null;
    for (var i = 0; i < t.length; i++) if (ALPHA.indexOf(t[i]) < 0) return null;
    return groupCode(t);
  }
  function b64u(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), b = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b;
  }
  var keyCache = {};
  function derive(code) {
    var c = normCode(code);
    if (!c) return Promise.reject(new Error('kod'));
    if (keyCache[c]) return keyCache[c];
    var sub = cryptoObj.subtle, salt = enc.encode(AAD);
    keyCache[c] = sub.importKey('raw', enc.encode(c.replace(/-/g, '')), 'HKDF', false, ['deriveBits', 'deriveKey']).then(function (base) {
      function info(t) { return { name: 'HKDF', hash: 'SHA-256', salt: salt, info: enc.encode(t) }; }
      return Promise.all([
        sub.deriveBits(info('kimlik'), base, 256),
        sub.deriveKey(info('sifre'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
        sub.deriveKey(info('ozet'), base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign'])
      ]).then(function (r) { return { token: b64u(r[0]), aes: r[1], mac: r[2] }; });
    });
    return keyCache[c];
  }
  /* Değişiklik özeti: kur gibi kendiliğinden değişen alanlar ve dışa aktarma zamanı sayılmaz */
  function stableText(data) {
    var o = {};
    Object.keys(data).sort().forEach(function (k) { if (k !== 'exportedAt') o[k] = data[k]; });
    if (o.settings) { var s = {}; Object.keys(o.settings).sort().forEach(function (k) { if (k !== 'fx') s[k] = o.settings[k]; }); o.settings = s; }
    return JSON.stringify(o);
  }
  function digest(data, keys) {
    return cryptoObj.subtle.sign('HMAC', keys.mac, enc.encode(stableText(data))).then(function (s) { return b64u(s).slice(0, 32); });
  }
  function encrypt(data, keys) {
    var iv = new Uint8Array(12);
    cryptoObj.getRandomValues(iv);
    return Promise.all([
      cryptoObj.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: enc.encode(AAD) }, keys.aes, enc.encode(JSON.stringify(data))),
      digest(data, keys)
    ]).then(function (r) { return { v: 1, iv: b64u(iv), ct: b64u(r[0]), h: r[1], at: new Date().toISOString() }; });
  }
  function decrypt(env, keys) {
    if (!env || env.v !== 1) return Promise.reject(new Error('bicim'));
    return cryptoObj.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(env.iv), additionalData: enc.encode(AAD) }, keys.aes, unb64u(env.ct))
      .then(function (p) { return JSON.parse(dec.decode(p)); });
  }

  /* Durum metni: { kind: 'ok' | 'wait' | 'err' | 'start', text } — Ayarlar satırı için */
  function hm(d) { return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function dayKey(d) { return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); }
  var AY = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  function when(iso, now) {
    var d = new Date(iso), n = now || new Date();
    var y = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1);
    if (dayKey(d) === dayKey(n)) return 'bugün ' + hm(d);
    if (dayKey(d) === dayKey(y)) return 'dün ' + hm(d);
    return d.getDate() + ' ' + AY[d.getMonth()] + (d.getFullYear() !== n.getFullYear() ? ' ' + d.getFullYear() : '') + ' ' + hm(d);
  }
  var ERR = { internet: 'İnternet yok', sunucu: 'Yedek sunucusuna ulaşılamadı', yer: 'Sunucu yeni yedek kabul etmedi', kimlik: 'Yedek kodu tanınmadı' };
  function statusOf(cfg, now) {
    now = now || new Date();
    // Bağlantı bir iki kez kopunca korkutma: kendiliğinden yeniden denenir. Üçüncüden sonra açıkça söylenir.
    if (cfg.err === 'sunucu' && cfg.fails && cfg.fails < 3 && (!cfg.ok || Date.parse(cfg.errAt) > Date.parse(cfg.ok))) {
      return { kind: 'wait', text: 'Yedek sırada, birazdan yeniden denenecek' + (cfg.ok ? ' · son yedek ' + when(cfg.ok, now) : '') };
    }
    if (cfg.err && (!cfg.ok || Date.parse(cfg.errAt) > Date.parse(cfg.ok))) {
      return { kind: cfg.err === 'internet' ? 'wait' : 'err', text: (ERR[cfg.err] || 'Yedeklenemedi') + (cfg.ok ? ' · son yedek ' + when(cfg.ok, now) : ' · henüz yedek yok') };
    }
    if (cfg.ok) return { kind: cfg.pending ? 'wait' : 'ok', text: 'Son yedek: ' + when(cfg.ok, now) + (cfg.pending ? ' · yeni değişiklik gönderiliyor' : ' ✓') };
    return { kind: 'start', text: 'İlk yedek alınıyor…' };
  }
  /* Ana ekrandaki küçük uyarı: yalnız son deneme başarısız VE 3 günden uzun süredir başarılı yedek yoksa */
  function needsWarn(cfg, now) {
    now = +(now || new Date());
    if (!cfg.err || !cfg.errAt) return false;
    if (cfg.ok && Date.parse(cfg.ok) > Date.parse(cfg.errAt)) return false;
    var since = cfg.ok || cfg.since;
    return !!since && now - Date.parse(since) >= 3 * DAY;
  }
  /* Gönderim gerekli mi: bekleyen değişiklik, hiç yedek yok ya da son yedek 20 saatten eski */
  function isDue(cfg, now) {
    now = +(now || new Date());
    if (cfg.pending || !cfg.ok) return true;
    return now - Date.parse(cfg.ok) >= 20 * 3600 * 1000;
  }

  /* ---------- Ayar kaydı (ana veriden ayrı; "Tüm veriyi sil" ve geri yükleme bunu silmez) ---------- */
  var storage = null;
  try { storage = root.localStorage; } catch (e) { storage = null; }
  var cfgMem = null;
  function loadCfg() {
    var c = null, raw = null;
    try { raw = storage.getItem(CFG_KEY); c = JSON.parse(raw || 'null'); } catch (e) { c = null; }
    c = c && typeof c === 'object' ? c : {};
    if (!normCode(c.code)) {
      // Okunamayan ayar silinmez: içinde eski kurtarma kodu olabilir, ham hâli ayrı anahtarda kalır
      if (raw && raw !== 'null') { try { storage.setItem(CFG_KEY + '-bozuk-' + Date.now(), raw); } catch (e) { return cfgMem || (cfgMem = { code: newCode(), since: new Date().toISOString(), pending: true }); } }
      c = { code: newCode(), since: new Date().toISOString(), pending: true }; saveCfg(c);
    }
    return c;
  }
  function saveCfg(c) { try { storage.setItem(CFG_KEY, JSON.stringify(c)); } catch (e) { /* yer yok */ } }

  /* ---------- Gönderim motoru ---------- */
  var cfg = null, getData = null, onStatus = null, timer = null, busy = null, gen = 0, hidAt = 0, started = false;
  var DEBOUNCE = 20000;
  function apiBase() {
    var q = root.location && /[?&]yedek=([^&]+)/.exec(root.location.search);   // test için başka sunucu
    return q ? decodeURIComponent(q[1]).replace(/\/?$/, '/') : API;
  }
  function req(path, opts, keys) {
    opts = opts || {};
    var ac = typeof AbortController === 'function' ? new AbortController() : null;
    var to = setTimeout(function () { if (ac) ac.abort(); }, 20000);
    var h = { 'Authorization': 'Bearer ' + keys.token };
    if (opts.body) h['Content-Type'] = 'application/json';
    return fetch(apiBase() + path, {
      method: opts.method || 'GET', headers: h, body: opts.body, cache: 'no-store', credentials: 'omit',
      referrerPolicy: 'no-referrer', signal: ac ? ac.signal : undefined, keepalive: !!opts.keepalive
    }).then(function (r) {
      clearTimeout(to);
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.ok && j.ok) return j;
        var e = new Error('http'); e.kind = r.status === 401 ? 'kimlik' : r.status === 404 ? 'yok' : r.status === 429 || r.status === 413 ? 'yer' : 'sunucu'; throw e;
      });
    }, function () {
      clearTimeout(to);
      var e = new Error('ag'); e.kind = root.navigator && root.navigator.onLine === false ? 'internet' : 'sunucu'; throw e;
    });
  }
  function emit() { if (onStatus) try { onStatus(); } catch (e) { /* yok say */ } }
  function fail(kind) {
    cfg.err = kind; cfg.errAt = new Date().toISOString(); cfg.fails = (cfg.fails || 0) + 1;
    cfg.nextTry = Date.now() + Math.min(30 * 60000, 30000 * Math.pow(2, Math.min(cfg.fails - 1, 6)));
    saveCfg(cfg); emit();
  }
  /* Şimdi gönder. force: bekleme süresini yok say. Promise<bool> */
  function sync(force, keepalive) {
    if (!getData) return Promise.resolve(false);
    if (busy) return busy;
    cfg = loadCfg();
    if (!force && cfg.nextTry && Date.now() < cfg.nextTry) return Promise.resolve(false);
    if (root.navigator && root.navigator.onLine === false) { if (cfg.err !== 'internet' || !cfg.errAt) fail('internet'); return Promise.resolve(false); }
    var myGen = gen, data = getData(), began = Date.now();
    if (!data) return Promise.resolve(false);   // kayıt okunamadıysa boş hâli yedeğe gönderme
    busy = derive(cfg.code).then(function (keys) {
      return encrypt(data, keys).then(function (env) {
        var body = JSON.stringify(env);
        return req('yedek', { method: 'POST', body: body, keepalive: keepalive && body.length < 60000 }, keys).then(function (j) {
          cfg = loadCfg();
          cfg.ok = new Date().toISOString(); cfg.serverAt = j.at; cfg.okH = env.h; cfg.count = j.kopya; cfg.err = null; cfg.errAt = null; cfg.fails = 0; cfg.nextTry = 0;
          if (gen === myGen) cfg.pending = false;
          saveCfg(cfg); emit();
          if (cfg.pending) schedule();
          return true;
        });
      });
    }).catch(function (e) {
      cfg = loadCfg();
      // Telefon uygulamayı arka plana alınca yarım kalan istek hata değildir: bekler, öne gelince hemen gider
      if (e && e.message === 'ag' && (hidAt >= began || (root.document && root.document.hidden))) {
        cfg.pending = true; cfg.nextTry = 0; saveCfg(cfg); emit();
        if (!root.document.hidden) schedule(800);
        return false;
      }
      fail((e && e.kind) || 'sunucu'); return false;
    })
      .then(function (r) { busy = null; return r; });
    return busy;
  }
  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(function () { sync(false); }, ms == null ? DEBOUNCE : ms);
  }
  function tick() { cfg = loadCfg(); if (isDue(cfg)) sync(false); }
  /* Veri değişti (Store.save çağırır) */
  function changed() {
    if (!started) return;
    gen++;
    cfg = loadCfg();
    if (!cfg.pending) { cfg.pending = true; saveCfg(cfg); emit(); }
    schedule();
  }
  function start(o) {
    if (started) return;
    started = true;
    getData = o.getData; onStatus = o.onStatus;
    if (o.debounce != null) DEBOUNCE = o.debounce;
    cfg = loadCfg();
    setTimeout(tick, o.firstDelay == null ? 1500 : o.firstDelay);
    setInterval(tick, 60000);
    root.addEventListener('online', function () { cfg = loadCfg(); cfg.nextTry = 0; saveCfg(cfg); tick(); });
    root.document.addEventListener('visibilitychange', function () {
      if (root.document.hidden) { hidAt = Date.now(); cfg = loadCfg(); if (cfg.pending) sync(true, true); }
      else tick();
    });
  }

  /* ---------- Geri yükleme ---------- */
  function list(code) {
    return derive(code || loadCfg().code).then(function (keys) { return req('yedekler', {}, keys); }).then(function (j) { return j.yedekler || []; });
  }
  function fetchOne(name, code) {
    return derive(code || loadCfg().code).then(function (keys) {
      return req('yedek/' + encodeURIComponent(name), {}, keys).then(function (j) { return decrypt(j.yedek, keys); });
    });
  }
  /* Başka telefondaki kodu bu telefona al: bundan sonra yedekler o koda gider */
  function useCode(code) {
    var c = normCode(code);
    if (!c) return false;
    var old = loadCfg();
    if (old.code === c) return true;
    saveCfg({ code: c, since: new Date().toISOString(), pending: true, prevCode: old.code });
    return true;
  }

  root.Yedek = {
    API: API, CFG_KEY: CFG_KEY,
    newCode: newCode, normCode: normCode, derive: derive, encrypt: encrypt, decrypt: decrypt, digest: digest, stableText: stableText,
    statusOf: statusOf, needsWarn: needsWarn, isDue: isDue, when: when, b64u: b64u, unb64u: unb64u,
    cfg: function () { return loadCfg(); }, start: start, changed: changed, sync: sync, list: list, fetchOne: fetchOne, useCode: useCode
  };
})(typeof window !== 'undefined' ? window : globalThis);
