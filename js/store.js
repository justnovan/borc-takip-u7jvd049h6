/* Borç Takip — veri saklama (yalnızca bu cihazda, localStorage) */
(function (root) {
  'use strict';
  var KEY = 'borc-takip-v1';
  // Not: eski sürümlerdeki "method" (önce hangisi) ayarı kayıtlı veride kalabilir; artık okunmaz, zararı yok.
  var DEFAULTS = { theme: 'sistem', cashPay: true };

  // Eski sürümden kalan bozuk Türkçe harfleri (Ã¼, Ä± gibi) kayıtlı verilerde onarır.
  var BAD = /[Â-Å][-¿ŒœŠšŸŽžƒˆ˜–—‘-„†-•…‰‹›€™]/;
  var CP = { 0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F };
  function fixStr(s) {
    if (typeof s !== 'string' || !BAD.test(s)) return s;
    try {
      var b = [];
      for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); b.push(CP[c] !== undefined ? CP[c] : c); }
      if (b.some(function (x) { return x > 255; })) return s;
      var out = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(b));
      return out;
    } catch (e) { return s; }
  }
  function fixText(v) {
    if (typeof v === 'string') return fixStr(v);
    if (Array.isArray(v)) return v.map(fixText);
    if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (k) { o[k] = fixText(v[k]); }); return o; }
    return v;
  }

  /* Okunamayan kayıt silinmez: üzerine yazılmadan önce ham hâli ayrı anahtara kopyalanır (aynısı ikinci kez kopyalanmaz) */
  var unsaved = null;
  function keepBroken(txt) {
    var P = KEY + '-bozuk-';
    try {
      for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k.indexOf(P) === 0 && localStorage.getItem(k) === txt) return true; }
      localStorage.setItem(P + Date.now(), txt);
      return true;
    } catch (e) { return false; }
  }

  function load() {
    var raw = null, txt = null, broken = false;
    try { txt = localStorage.getItem(KEY); } catch (e) { txt = null; }
    try { raw = JSON.parse(txt || 'null'); } catch (e) { raw = null; broken = true; }
    if (txt && (!raw || typeof raw !== 'object' || Array.isArray(raw))) { broken = txt !== 'null'; raw = null; }
    unsaved = broken && !keepBroken(txt) ? txt : null;
    var st = raw || {};
    var oldVersion = +st.version || 1;
    // Veri göçü (sürüm 1: yalnız borçlar → sürüm 2: borç + kasa/gelir/harcama). Hiçbir borç kaybolmaz.
    if (root.Logic && root.Logic.migrate) st = root.Logic.migrate(st);
    st.debts = Array.isArray(st.debts) ? st.debts : [];
    st.tx = Array.isArray(st.tx) ? st.tx : [];
    st.incomes = Array.isArray(st.incomes) ? st.incomes : [];
    st.plans = Array.isArray(st.plans) ? st.plans : [];
    st.recurring = Array.isArray(st.recurring) ? st.recurring : [];
    st.settings = Object.assign({}, DEFAULTS, st.settings || {});
    st.meta = st.meta || {};
    if (broken) st.meta.okunamadi = new Date().toISOString();
    // Kalanı ya da ödeme listesi hiç yazılmamış çok eski kayıt: eksik alan tamamlanır
    if (root.Logic && root.Logic.normalize) st.debts = st.debts.map(function (d) { return d.balance === undefined || !d.payments ? root.Logic.normalize(d, root.Logic.todayStr()) : d; });
    st.debts = fixText(st.debts);
    st.tx = fixText(st.tx);
    st.incomes = fixText(st.incomes);
    st.plans = fixText(st.plans);
    st.recurring = fixText(st.recurring);
    if (raw && oldVersion < (st.version || 2)) { st.meta.migratedFrom = oldVersion; migratedNow = true; }
    return st;
  }
  var migratedNow = false;
  var state = load();
  // Göç yapıldıysa yeni yapıyı hemen kaydet (eski veriler korunur)
  if (migratedNow) {
    // Önce eski verinin dokunulmamış kopyası ayrı anahtara yazılır (bir kez); sonra yeni yapı kaydedilir.
    try {
      var bkKey = KEY + '-gocten-once-v' + (state.meta.migratedFrom || 1);
      if (!localStorage.getItem(bkKey)) localStorage.setItem(bkKey, localStorage.getItem(KEY) || '');
    } catch (e) { /* yer yoksa yine de göç yapılır; eski alanların hiçbiri silinmez */ }
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* yok say */ }
  }

  function save() {
    state.meta.changedAt = new Date().toISOString();
    try {
      if (unsaved != null) { if (!keepBroken(unsaved)) throw new Error('kopya'); unsaved = null; }
      localStorage.setItem(KEY, JSON.stringify(state));
      if (root.Yedek) root.Yedek.changed();   // otomatik yedek: birkaç saniye içinde şifreli kopya gider
      return true;
    } catch (e) {
      // Yazılamadı (ör. yer yok): ekran telefonda gerçekten kayıtlı olanı göstersin, kullanıcıya söylensin
      state = load();
      if (Store.onFail) Store.onFail();
      return false;
    }
  }
  /* Kenara ayrılmış bozuk kayıtları birleştir (aynısı bir kez durur) */
  function mergeAside(a, b) {
    var seen = {}, out = [];
    (a || []).concat(b || []).forEach(function (x) { var k = JSON.stringify([x && x.yer, x && x.kayit]); if (!seen[k]) { seen[k] = 1; out.push(x); } });
    return out;
  }

  function uid(p) { return (p || 'b') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  var Store = {
    KEY: KEY,
    get state() { return state; },
    debts: function () { return state.debts; },
    settings: function () { return state.settings; },
    meta: function () { return state.meta; },
    uid: uid,
    /* Önerilen sıralama: puan formülü logic.js'teki saf siralamaPuani() fonksiyonundadır (birim testli). */
    siraliBorclar: function (today) { return root.Logic.onerilenSira(state.debts, today); },
    find: function (id) { for (var i = 0; i < state.debts.length; i++) if (state.debts[i].id === id) return state.debts[i]; return null; },
    onFail: null,
    /* at: yeni eklenirken sıradaki yeri (silineni geri alınca eski yerine döner) */
    upsert: function (d, at) {
      var i = -1;
      for (var k = 0; k < state.debts.length; k++) if (state.debts[k].id === d.id) i = k;
      if (i >= 0) state.debts[i] = d; else if (at >= 0) state.debts.splice(at, 0, d); else state.debts.push(d);
      return save();
    },
    remove: function (id) {
      state.debts = state.debts.filter(function (d) { return d.id !== id; });
      return save();
    },
    setSetting: function (k, v) { state.settings[k] = v; return save(); },
    setMeta: function (k, v) { state.meta[k] = v; return save(); },
    /* Para defteri: { tx, incomes, plans } (kopya döner; değiştirmek için setBook) */
    book: function () { return { tx: state.tx, incomes: state.incomes, plans: state.plans }; },
    /* Düzenli borç şablonları (debtsArr verilirse borç listesi de aynı kayıtta güncellenir) */
    recurring: function () { return state.recurring; },
    setRecurring: function (arr, debtsArr) {
      state.recurring = arr || [];
      if (debtsArr) state.debts = debtsArr;
      return save();
    },
    setBook: function (b) {
      state.tx = b.tx || []; state.incomes = b.incomes || []; state.plans = b.plans || [];
      return save();
    },
    /* recurring verilmezse (eski yedek, örnek veri) şimdiki düzenli borçlar olduğu gibi kalır */
    replaceAll: function (debts, settings, meta, book, recurring, aside) {
      state.debts = debts || [];
      if (settings) state.settings = Object.assign({}, DEFAULTS, settings);
      state.meta = Object.assign({}, state.meta, meta || {});
      if (book) { state.tx = book.tx || []; state.incomes = book.incomes || []; state.plans = book.plans || []; }
      if (recurring) state.recurring = recurring;
      if (aside && aside.length) state.ayrilan = mergeAside(state.ayrilan, aside);
      return save();
    },
    wipe: function () {
      try { localStorage.removeItem(KEY); } catch (e) { /* yok say */ }
      state = load();
    },
    exportData: function () {
      var o = {
        app: 'borc-takip', version: (root.Logic && root.Logic.DATA_VERSION) || 6, exportedAt: new Date().toISOString(),
        debts: state.debts, tx: state.tx, incomes: state.incomes, plans: state.plans, recurring: state.recurring, settings: state.settings
      };
      if (state.ayrilan && state.ayrilan.length) o.ayrilan = state.ayrilan;
      return o;
    }
  };
  root.Store = Store;
})(this);
