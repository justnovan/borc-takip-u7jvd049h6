/* Borç Takip — arayüz */
(function () {
  'use strict';
  var L = window.Logic, S = window.Store, Y = window.Yedek;
  var VERSION = '1.9.0';

  /* ---------- Yardımcılar ---------- */
  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function today() {
    var q = /[?&]bugun=(\d{4}-\d{2}-\d{2})/.exec(location.search);
    return q ? q[1] : L.todayStr();
  }
  /* Görüntü birimindeki (TL ya da dolar) borç tutarı: büyük yazı */
  function money(n, cls, cur) {
    cur = cur || viewCur();
    var s = L.fmtMoney(n, false, cur).replace(' ' + L.curSym(cur), '');
    var i = s.lastIndexOf(',');
    return '<span class="num ' + (cls || '') + '">' + s.slice(0, i) + '<span class="dec">' + s.slice(i) + '</span><span class="cur">' + L.curSym(cur) + '</span></span>';
  }
  function plainMoney(n) {
    var s = L.fmtMoney(n).replace(' ₺', '');
    return /,00$/.test(s) ? s.slice(0, -3) : s;
  }
  function pct(x) { return '%' + Math.round(x * 100); }
  function debts() { return S.debts(); }

  /* ---------- Para birimi ve kur ----------
     Borçlar kendi biriminde saklanır (cur: 'USD' ya da yok = TL). Ekranda her şey seçili birimde (TL / Dolar) görünür.
     Kur = 1 $ kaç ₺. Otomatik kur ücretsiz ve anahtarsız kaynaktan alınır; kullanıcı elle de girebilir (elle girilen önce gelir). */
  var FX_SRC = [
    { id: 'er', url: 'https://open.er-api.com/v6/latest/USD', name: 'open.er-api.com' },
    { id: 'ff', url: 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=TRY', name: 'frankfurter' }
  ];
  function fxNow() {
    var s = S.settings();
    if (s.fxManual && L.validRate(s.fxManual.rate)) return { rate: s.fxManual.rate, date: s.fxManual.date, manual: true };
    if (s.fx && L.validRate(s.fx.rate)) return { rate: s.fx.rate, date: s.fx.date, src: s.fx.src, manual: false };
    return null;
  }
  function rate() { var f = fxNow(); return f ? f.rate : null; }
  function viewCur() { return S.settings().view === 'USD' && rate() ? 'USD' : 'TRY'; }
  function vdebts() { var c = viewCur(), r = rate(); return debts().map(function (d) { return L.debtIn(d, c, r); }); }
  function vdebt(id) { var d = S.find(id); return d ? L.debtIn(d, viewCur(), rate()) : null; }
  function fmtV(n) { return L.fmtMoney(n, false, viewCur()); }          // görüntü biriminde
  function fmtO(n, d) { return L.fmtMoney(n, false, L.curOf(d)); }       // borcun kendi biriminde
  function hasUSD() {
    function u(x) { return L.curOf(x) === 'USD'; }
    var b = S.book();
    return debts().some(u) || (b.incomes || []).some(u) || (b.plans || []).some(u);
  }
  function rateText(f) {
    f = f || fxNow();
    if (!f) return 'Kur yok';
    return '1 $ = ' + L.fmtMoney(f.rate) + ' · ' + (f.date ? L.fmtDate(f.date) : 'tarih yok') + (f.manual ? ' · elle girildi' : '');
  }
  /* Kayıtlı borcun asıl tutarı (çevrildiyse): "100 $ → ≈ 5.079 ₺". field: balance | total | due */
  function origText(vd, field) {
    if (!vd || !vd.converted) return '';
    field = field || 'balance';
    var v = field === 'due' ? L.dueAmount(vd) : vd[field];
    return L.fmtMoney(vd.orig[field], false, vd.origCur) + ' → ≈ ' + fmtV(v);
  }
  function origNote(vd, field) {
    var t = origText(vd, field);
    return t ? '<small class="orig" data-test="asil-tutar">' + esc(t) + '</small>' : '';
  }
  var fxBusy = null;
  /* Kuru internetten al. Başarılıysa kaydeder ve true döner; internet yoksa son kur kalır. */
  function fetchRate(force) {
    var f = S.settings().fx;
    if (!force && f && f.at && Date.now() - f.at < 6 * 3600 * 1000) return Promise.resolve(false);
    if (fxBusy) return fxBusy;
    if (typeof fetch !== 'function') return Promise.resolve(false);
    function get(i) {
      if (i >= FX_SRC.length) return Promise.resolve(null);
      var s = FX_SRC[i], ac = typeof AbortController === 'function' ? new AbortController() : null, late;
      // Cevap vermeyen kaynak en çok 7 sn beklenir, sonra ötekine geçilir
      var wait = new Promise(function (_, no) { late = setTimeout(function () { no(new Error('gec')); if (ac) ac.abort(); }, 7000); });
      return Promise.race([wait, fetch(s.url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ac ? ac.signal : undefined })
        .then(function (r) { return r.ok ? r.json() : null; })])
        .then(function (j) { var x = L.readRate(s.id, j); if (x) x.src = s.name; return x; })
        .catch(function () { return null; })
        .then(function (x) { clearTimeout(late); return x || get(i + 1); });
    }
    fxBusy = get(0).then(function (x) {
      fxBusy = null;
      if (!x) return false;
      S.setSetting('fx', { rate: x.rate, date: x.date || today(), src: x.src, at: Date.now() });
      return true;
    });
    return fxBusy;
  }
  /* Dolar gerekiyorsa (dolar borç var ya da dolar görünüm seçili) kuru tazele; değiştiyse ekranı yenile */
  function refreshRateIfNeeded() {
    if (!hasUSD() && S.settings().view !== 'USD') return;
    fetchRate(false).then(function (ok) { if (ok && !sheetOpen) render(); });
  }
  /* Kur şart olan iş için: kur varsa hemen, yoksa önce internetten dener, olmazsa elle girdirir */
  var rateWait = false;
  function needRate(then) {
    if (rate()) { then(); return; }
    if (rateWait) return;   // beklerken yeniden dokunulursa iş iki kez yapılmasın
    rateWait = true;
    toast('Dolar kuru alınıyor…', '', null, 15000);
    fetchRate(true).then(function (ok) { rateWait = false; $('#toast-root').innerHTML = ''; if (ok) then(); else manualRate(then, 'İnternetten kur alınamadı. 1 doların kaç TL olduğunu yaz, sonra internet gelince güncellenir.'); });
  }
  function manualRate(then, text) {
    var f = fxNow();
    dialog({
      title: 'Dolar kuru', test: 'kur-elle',
      text: text || ('Şu an: <b>' + esc(rateText(f)) + '</b><br>1 doların kaç TL olduğunu yaz.'),
      input: { ph: f ? L.fmtMoney(f.rate).replace(' ₺', '') : 'Örn. 42,50', kmoney: true }, ok: 'Kaydet',
      onOk: function (val) {
        var r = L.readMoney(val);
        if (r.err) return r.err;
        var v = r.k / 100;
        if (!L.validRate(v) || v < 1) return 'Geçerli bir kur yaz. Örnek: 42,50';
        S.setSetting('fxManual', { rate: v, date: today() });
        render();
        toast('Kur kaydedildi: <b>1 $ = ' + esc(L.fmtMoney(v)) + '</b>');
        if (then) setTimeout(then, 0);
        return true;
      }
    });
  }
  function openFx() {
    var s = S.settings(), f = fxNow(), auto = s.fx && L.validRate(s.fx.rate) ? s.fx : null;
    var rows = [['1 dolar', f ? esc(L.fmtMoney(f.rate)) : 'Henüz yok'],
      ['Kur tarihi', f && f.date ? esc(L.fmtDate(f.date)) : '—'],
      ['Nereden', f ? (f.manual ? 'Elle girdin' : esc(auto.src || 'İnternet')) : '—']];
    if (f && f.manual && auto) rows.push(['İnternetteki kur', esc(L.fmtMoney(auto.rate)) + ' · ' + esc(L.fmtDate(auto.date))]);
    openSheet('<div class="grab"></div><div class="sheet-head"><h3>Dolar kuru</h3><button class="icon-btn" data-action="close" aria-label="Kapat">' + I.close + '</button></div>' +
      '<div class="sheet-body" data-test="kur-sayfa"><section class="card kv">' + rows.map(function (r) { return '<div class="r"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>'; }).join('') + '</section>' +
      '<p class="set-desc">Kur internet varken kendiliğinden güncellenir. İnternet yoksa son kur kullanılır.</p>' +
      '<div class="btn-row" style="margin-top:8px"><button class="btn primary" data-action="fx-refresh">Şimdi güncelle</button><button class="btn soft" data-action="fx-manual">Elle gir</button></div>' +
      (f && f.manual ? '<button class="btn plain" data-action="fx-auto" style="margin-top:10px">Otomatik kura dön</button>' : '') +
      '<div style="height:calc(var(--sab) + 6px)"></div></div>');
  }
  function fxRefresh() {
    var page = sheetOpen;
    toast('Kur alınıyor…', '', null, 15000);
    fetchRate(true).then(function (ok) {
      // Cevap geç geldiyse ve başka bir sayfa (ör. borç formu) açıldıysa ona dokunma
      if (!sheetOpen) render();
      else if (sheetOpen === page) { closeSheet(true); render(); openFx(); }
      toast(ok ? 'Kur güncellendi: <b>' + esc(rateText()) + '</b>' : 'İnternete ulaşılamadı. Son kur kullanılıyor.');
    });
  }
  function setView(cur) {
    if (cur === 'USD') { needRate(function () { S.setSetting('view', 'USD'); render(); }); return; }
    S.setSetting('view', 'TRY'); render();
  }
  function curToggle() {
    var v = viewCur();
    return '<div class="cur-toggle" role="group" aria-label="Para birimi" data-test="birim">' +
      '<button data-action="view-cur" data-v="TRY" class="' + (v === 'TRY' ? 'on' : '') + '" aria-pressed="' + (v === 'TRY') + '">₺</button>' +
      '<button data-action="view-cur" data-v="USD" class="' + (v === 'USD' ? 'on' : '') + '" aria-pressed="' + (v === 'USD') + '">$</button></div>';
  }

  var I = {
    kart: '<svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M2.5 10h19M6.5 15h4"/></svg>',
    kredi: '<svg viewBox="0 0 24 24"><path d="M3 9.5 12 4l9 5.5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20.5h18"/></svg>',
    kisi: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c1.2-3.8 4-5.5 7.5-5.5s6.3 1.7 7.5 5.5"/></svg>',
    fatura: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    chev: '<svg class="chev" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
    warn: '<svg viewBox="0 0 24 24"><path d="M12 3.5 2.5 20h19zM12 10v4.5M12 17.5v.01"/></svg>',
    bell: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2.2 2.2 0 0 0 4 0"/></svg>',
    shield: '<svg viewBox="0 0 24 24"><path d="M12 3 4.5 6v5.5c0 4.5 3.2 8 7.5 9.5 4.3-1.5 7.5-5 7.5-9.5V6z"/><path d="m9 12 2 2 4-4"/></svg>',
    lock: '<svg viewBox="0 0 24 24"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>',
    save: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/></svg>',
    restore: '<svg viewBox="0 0 24 24"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19.5h14"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/></svg>',
    spark: '<svg viewBox="0 0 24 24"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/></svg>',
    flag: '<svg viewBox="0 0 24 24"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>',
    lira: '<svg viewBox="0 0 24 24"><path d="M9 3.5v13.5c4.5 0 8-2.5 8.5-7M5.5 10.5l8-3.5M5.5 14.5l8-3.5"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.01"/></svg>',
    wallet: '<svg viewBox="0 0 24 24"><path d="M5 7.5V7a2.5 2.5 0 0 1 2.5-2.5H17V7.5"/><rect x="3.5" y="7.5" width="17" height="12" rx="2.5"/><path d="M16 13.5h.01"/></svg>',
    gelir: '<svg viewBox="0 0 24 24"><path d="M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5M4.5 15.5v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    minus: '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>',
    cal: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    fwd: '<svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>',
    plan: '<svg viewBox="0 0 24 24"><rect x="5" y="4.5" width="14" height="16" rx="2.5"/><path d="M9 4.5V3h6v1.5M8.5 12.5l2.5 2.5 4.5-4.5"/></svg>'
  };
  // Harcama kategorisi simgeleri
  var CI = {
    market: '<svg viewBox="0 0 24 24"><path d="M4 9h16l-1.5 10.5h-13zM8.5 9 12 4l3.5 5M9.5 13v3M14.5 13v3"/></svg>',
    yemek: '<svg viewBox="0 0 24 24"><path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M16.5 21V3c-2 1-3.5 3.5-3.5 7 0 1.5 1 2.5 3.5 2.5"/></svg>',
    ulasim: '<svg viewBox="0 0 24 24"><rect x="5" y="3.5" width="14" height="14" rx="3"/><path d="M5 11h14M8 17.5V20M16 17.5V20M8.5 14.5h.01M15.5 14.5h.01"/></svg>',
    fatura: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/></svg>',
    eglence: '<svg viewBox="0 0 24 24"><path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/></svg>',
    diger: '<svg viewBox="0 0 24 24"><circle cx="6" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18" cy="12" r="1.6"/></svg>'
  };

  var TYPES = {
    kart: { label: 'Kredi kartı', hint: 'Her ay ödenen kart borcu', plan: 'aylik', ph: 'Örn. Garanti kredi kartı' },
    kredi: { label: 'Kredi', hint: 'Taksitli kredi, telefon taksiti', plan: 'taksit', ph: 'Örn. İhtiyaç kredisi' },
    kisi: { label: 'Kişiye borç', hint: 'Arkadaş, aile, tanıdık', plan: 'tek', ph: "Örn. Ahmet'e borç" },
    fatura: { label: 'Fatura / diğer', hint: 'Elektrik, kira, vergi', plan: 'tek', ph: 'Örn. Elektrik faturası' }
  };
  var PLANS = { taksit: 'Taksitle', aylik: 'Her ay', tek: 'Tek seferde' };
  // Önerilen sıralama açıklaması (tek sıra; eski "önce hangisi" seçimi kaldırıldı)
  var SIRA_NOT = 'Gecikenler en üstte. 5.000 ₺ ve altı borçlar tarihe göre önde; büyük borçlar tarihi yaklaştıkça öne çıkar.';
  function typeOf(d) { return TYPES[d.type] ? d.type : 'fatura'; }
  function avatar(d, danger) { return '<div class="avatar' + (danger ? ' danger' : '') + '">' + I[typeOf(d)] + '</div>'; }
  function planText(d) {
    if (d.recurId && d.recurMonth) return 'Düzenli · ' + L.AYLAR[+d.recurMonth.slice(5, 7) - 1];
    if (d.plan === 'taksit') return 'Taksit ' + Math.min(d.paidCount + 1, d.count) + '/' + d.count;
    if (d.plan === 'aylik') return 'Her ayın ' + d.day + "'" + suffix(d.day);
    return TYPES[typeOf(d)].label;
  }
  // Türkçe sayı eki: 1'i 2'si 3'ü 4'ü 5'i 6'sı 7'si 8'i 9'u 10'u ...
  function suffix(n) {
    if (n === 0) return 'ı';
    var last = n % 10, tens = Math.floor(n / 10) % 10;
    var map = { 1: 'i', 2: 'si', 3: 'ü', 4: 'ü', 5: 'i', 6: 'sı', 7: 'si', 8: 'i', 9: 'u', 0: '' };
    if (last === 0) return { 1: 'u', 2: 'si', 3: 'u' }[tens] || 'u';
    return map[last];
  }

  /* ---------- Gezinme ---------- */
  var ui = { tab: 'ana', filter: 'aktif', paraSeg: 'ay', mvFilter: 'hepsi', mvLimit: 60, monthOff: 0, how: false };
  function go(tab) {
    ui.tab = tab;
    render(true);
    window.scrollTo(0, 0);
  }

  var drawnDay = null;
  function render(anim) {
    var v = $('#view');
    var t = today();
    drawnDay = t;
    var html;
    try {
      if (recurDay !== t) { recurDay = t; runRecur(); }
      html = ui.tab === 'yaklasan' ? viewUpcoming(t) : ui.tab === 'borclar' ? viewDebts(t) : ui.tab === 'ayarlar' ? viewSettings() : ui.tab === 'para' ? viewPara(t) : viewHome(t);
    } catch (e) {
      // Bir ekran çizilemese de uygulama açık kalır; öteki ekranlar ve yedek çalışır
      if (window.console) console.error(e);
      html = '<section class="empty" data-test="ekran-hatasi"><h2>Bu ekran açılamadı</h2><p>Verilerin duruyor. Uygulamayı kapatıp yeniden aç.</p>' +
        '<button class="btn soft" data-action="backup">Verilerimi dosyaya kaydet</button></section>';
    }
    v.innerHTML = html;
    v.className = 'view' + (anim ? ' enter' : '');
    var onTab = ui.tab === 'para' ? 'ana' : ui.tab;
    $$('.tab').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === onTab); });
    updateBadge();
  }

  /* ---------- Ana ekran ---------- */
  function isSample(x) { return !!x.sample; }
  function hasSample() {
    var b = book();
    return debts().some(isSample) || b.tx.some(isSample) || b.incomes.some(isSample) || b.plans.some(isSample);
  }
  function viewHome(t) {
    var all = vdebts(), bk = book(), hasM = L.hasMoney(bk);
    var sampleChip = (all.length || hasM) && hasSample() ? '<button class="sample-chip" data-action="clear-sample">' + I.spark + 'Örnek veri · Temizle</button>' : '';
    var head = '<header class="topbar"><div><div class="eyebrow">' + esc(L.fmtLong(t)) + '</div><h1>Borç Takip</h1></div><div class="tb-right">' + sampleChip + ((all.length || hasM) ? curToggle() : '') + '</div></header>';
    if (S.meta().okunamadi) head += lostCard();
    if (!all.length && !hasM) return head + (S.meta().okunamadi ? '' : emptyHome());
    var s = L.summary(all, t);
    var list = L.onerilenSira(all, t, rate());
    var bud = L.budget(bk, debts(), t, rate(), S.recurring());
    var out = head;

    if (s.overdue) out += banner('danger', I.warn, '<b>' + s.overdue + ' ödemen gecikti.</b> Hemen öde.', 'Göster', 'show-overdue');
    else {
      var soon = list.filter(function (d) { return L.status(d, t).days <= 1; }).length;
      if (soon) out += banner('info', I.bell, '<b>' + soon + ' ödemenin günü geldi.</b>', '', '');
    }
    if (bud.pendingMain) out += banner('info', I.gelir, '<b>' + esc(bud.pendingMain.name) + ' geldi mi?</b> ' + esc(kshort(bud.pendingMain.amount)), 'Geldi', 'income-got', bud.pendingMain.id);
    // Yedek hatırlatması yok: yedek kendiliğinden alınır. Yalnız 3+ gündür gerçekten alınamıyorsa küçük uyarı.
    lastWarn = yedekOn() && Y.needsWarn(Y.cfg());
    if (lastWarn) out += banner('warn', I.shield, '<b>Yedek 3 gündür alınamadı.</b>', 'Bak', 'yedek-open');

    out += hasM ? spendCard(bud) + monthMini(t) : '';
    if (!all.length) {
      return out + '<div class="section-title"><h2>Borçların</h2></div>' +
        '<section class="card allclear nodebt"><div class="ok">' + I.check + '</div><h3>Kayıtlı borcun yok</h3><p>Borcun varsa ekle; ödeme günlerini harcama hesabına katalım.</p>' +
        '<button class="btn soft" data-action="add" style="margin-top:14px">' + I.plus + 'Borç ekle</button></section>';
    }
    out += '<div class="section-title"><h2>Borçların</h2><span>' + s.activeCount + ' aktif</span></div>';

    out += '<section class="card summary">' +
      '<div class="label">Toplam borcun</div>' +
      '<div class="big" data-test="toplam">' + money(s.total) + '</div>' +
      ((hasUSD() || viewCur() === 'USD') ? '<button class="fx-note" data-action="fx-open" data-test="kur-notu">' + (rate() ? 'Kur: ' + esc(rateText()) : 'Kur yok · elle gir ›') + '</button>' : '') +
      '<div class="bar thin" style="margin-top:10px"><i style="width:' + Math.round(s.progress * 100) + '%"></i></div>' +
      (s.activeCount ? '<div class="free">' + I.flag + '<span>' + freeText(s) + '</span></div>' : '<div class="free">' + I.check + '<span>Bütün borçların bitti. Tebrikler!</span></div>') +
      '<div class="stats">' +
      stat('Bu ay ödenecek', money(s.dueMonth)) +
      stat('Bu ay ödenen', money(s.paidMonth)) +
      stat('Gecikmiş', s.overdue ? '<span class="danger">' + s.overdue + '</span>' : '0', s.overdue ? 'danger' : '') +
      '</div></section>';

    out += '<div class="gap"></div>';
    if (!list.length) {
      out += '<section class="card allclear"><div class="ok">' + I.check + '</div><h3>Ödenecek borç kalmadı</h3><p>Yeni bir borç eklemek için ortadaki + düğmesine dokun.</p></section>';
      return out;
    }
    out += heroCard(list[0], t);
    if (list.length > 1) {
      out += '<div class="section-title"><h2>Önerilen sıralama</h2><span>' + (list.length - 1) + ' borç daha</span></div>';
      out += '<section class="card list" id="queue">' + list.slice(1).map(function (d) { return queueRow(d, t); }).join('') + '</section>';
    }
    return out;
  }

  function freeText(s) {
    if (!s.debtFreeDate) return '';
    var m = s.monthsLeft;
    var when = L.fmtMonthYear(s.debtFreeDate);
    if (m <= 0) return 'Bu ay borçsuz oluyorsun';
    return 'Borçsuz olmaya ' + m + ' ay kaldı · ' + when;
  }
  function stat(k, v, cls) { return '<div class="stat"><div class="k">' + k + '</div><div class="v ' + (cls || '') + '">' + v + '</div></div>'; }
  function banner(kind, icon, html, act, action, id) {
    return '<div class="banner ' + kind + '">' + icon + '<div class="txt">' + html + '</div>' +
      (act ? '<button class="act" data-action="' + action + '"' + (id ? ' data-id="' + esc(id) + '"' : '') + '>' + act + '</button>' : '') + '</div>';
  }

  function heroCard(d, t) {
    var st = L.status(d, t);
    var p = L.progressOf(d);
    return '<section class="hero" data-test="hero" data-id="' + d.id + '">' +
      '<div class="row1"><span class="kicker">ŞİMDİ NE ÖDEMELİYİM?</span><span class="chip' + (st.overdue ? ' danger' : '') + '">' + esc(st.label) + '</span></div>' +
      '<button class="name" data-action="detail" data-id="' + d.id + '">' + esc(d.name) + '</button>' +
      '<div class="sub">' + esc(planText(d)) + ' · ' + esc(L.fmtDayMonth(d.nextDue)) + '</div>' +
      (d.amtPending
        ? '<div class="money pending" data-test="tutar-bekleniyor">Tutar bekleniyor</div>' +
          '<div class="actions"><button class="btn-pay" data-action="recur-amount" data-id="' + d.id + '">' + I.edit + 'Tutarı gir</button></div></section>'
        : '<div class="money">' + money(st.due) + '</div>' + origNote(d, 'due') +
      (p > 0 || d.plan !== 'tek'
        ? '<div class="bar light thin"><i style="width:' + Math.round(p * 100) + '%"></i></div>' +
          '<div class="meta"><span>Kalan borç ' + esc(fmtV(d.balance)) + '</span><span>' + pct(p) + ' ödendi</span></div>'
        : '') +
      '<div class="actions">' +
      '<button class="btn-pay" data-action="pay" data-id="' + d.id + '">' + I.check + 'Ödendi</button>' +
      '<button class="btn-ghost-light" data-action="partial" data-id="' + d.id + '">Başka tutar</button>' +
      '</div></section>');
  }

  function whenCls(st) { return st.overdue ? 'danger' : st.days <= 1 ? 'soon' : ''; }
  function queueRow(d, t) {
    var st = L.status(d, t);
    return '<button class="row" data-action="detail" data-id="' + d.id + '">' + avatar(d, st.overdue) +
      '<div class="mid"><div class="t">' + esc(d.name) + '</div><div class="s">' + esc(planText(d)) + ' · ' + esc(L.fmtDayMonth(d.nextDue)) + '</div>' +
      '<div class="bar thin"><i style="width:' + Math.round(L.progressOf(d) * 100) + '%"></i></div></div>' +
      '<div class="end"><div class="amt' + (d.amtPending ? ' pend' : '') + '">' + (d.amtPending ? 'Tutar bekleniyor' : esc(fmtV(st.due))) + '</div>' + (d.converted ? '<div class="orig-s">' + esc(L.fmtMoney(d.orig.due, false, d.origCur)) + '</div>' : '') + '<div class="when ' + whenCls(st) + '">' + esc(st.label) + '</div></div></button>';
  }

  function emptyArt() {
    return '<svg class="art" viewBox="0 0 190 150" aria-hidden="true">' +
      '<ellipse cx="95" cy="136" rx="70" ry="8" fill="var(--line)"/>' +
      '<rect x="38" y="30" width="114" height="96" rx="20" fill="var(--card)" stroke="var(--line)" stroke-width="2"/>' +
      '<rect x="54" y="50" width="52" height="8" rx="4" fill="var(--accent-soft)"/>' +
      '<rect x="54" y="66" width="82" height="8" rx="4" fill="var(--line)"/>' +
      '<rect x="54" y="82" width="64" height="8" rx="4" fill="var(--line)"/>' +
      '<rect x="54" y="100" width="82" height="8" rx="4" fill="var(--line)"/><rect x="54" y="100" width="46" height="8" rx="4" fill="var(--accent)"/>' +
      '<circle cx="146" cy="38" r="22" fill="var(--accent)"/><path d="m136 38.5 6.5 6.5 13-13" fill="none" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>';
  }
  function lostCard() {
    return '<section class="card allclear nodebt" data-test="okunamadi" style="margin-bottom:14px"><h3>Kayıtların açılamadı</h3>' +
      '<p>Eski kaydın silinmedi, ayrıca saklandı. Son yedeğini geri getirebilirsin.</p>' +
      '<button class="btn primary" data-action="yedek-restore" style="margin-top:14px">Yedekten geri getir</button>' +
      '<button class="btn plain" data-action="lost-ok" style="margin-top:10px">Yedeksiz devam et</button></section>';
  }
  function emptyHome() {
    return '<section class="empty" data-test="bos">' + emptyArt() +
      '<h2>Paranı ve borçlarını tek yerde topla</h2>' +
      '<p>Borçlarını ekle, hangi borcu ne zaman ödeyeceğini sana biz söyleyelim.</p>' +
      '<button class="btn primary" data-action="add">' + I.plus + 'Borç ekle</button>' +
      '<button class="btn plain" data-action="sample">' + I.spark + 'Örnek verilerle dene</button>' +
      '<div class="privacy">' + I.lock + 'Verilerini senden başka kimse göremez.</div></section>';
  }

  /* =====================================================================
     PARA: kasa, gelir, harcama (bütün tutarlar kuruş, hesaplar logic.js'te)
     ===================================================================== */
  function book() { return S.book(); }
  function setBook(b) { return S.setBook(b); }
  function cashNow() { return L.cashK(book(), debts(), rate()); }
  /* Kasa/gelir/harcama TL kuruş tutulur; ekranda seçili birime çevrilir (dolar görünümde kuruş = sent) */
  function vk(k) { return viewCur() === 'USD' ? Math.round(L.convert(k, 'TRY', 'USD', rate())) : k; }
  function kmoney(k, cls) {
    var c = viewCur(), sym = L.curSym(c);
    var s = L.fmtK(vk(k), false, c).replace(' ' + sym, '').replace('-', '−');
    var i = s.lastIndexOf(',');
    return '<span class="num ' + (cls || '') + '">' + s.slice(0, i) + '<span class="dec">' + s.slice(i) + '</span><span class="cur">' + sym + '</span></span>';
  }
  /* Kendi biriminde büyük yazı (gelir ayrıntısı) */
  function ownMoney(k, cur, cls) {
    var sym = L.curSym(cur), s = L.fmtK(k, false, cur).replace(' ' + sym, '').replace('-', '−'), i = s.lastIndexOf(',');
    return '<span class="num ' + (cls || '') + '">' + s.slice(0, i) + '<span class="dec">' + s.slice(i) + '</span><span class="cur">' + sym + '</span></span>';
  }
  function kshort(k) { return L.fmtK(vk(k), true, viewCur()).replace('-', '−'); }  // "12.400 ₺" · "245,30 $"
  function kshortTL(k) { return L.fmtK(k, true).replace('-', '−'); }              // giriş TL olduğunda hep TL
  function kplain(k) { return L.fmtK(k, true).replace(' ₺', ''); }       // giriş kutusu için
  function signed(k) { return (k > 0 ? '+' : k < 0 ? '−' : '') + kshort(Math.abs(k)); }
  /* Kendi biriminde saklanan tutar (gelir, plan): "1.000 $" / "25.000 ₺" */
  function kOwn(k, cur) { return L.fmtK(k, true, cur).replace('-', '−'); }
  /* Kendi birimindeki tutarı görüntü biriminde yaz; çevrildiyse başına "≈" gelir */
  function kIn(k, cur) {
    cur = L.curCode(cur);
    if (cur === viewCur() || !rate()) return kOwn(k, cur);
    return '≈ ' + kshort(L.kToTL(k, cur, rate()));
  }
  /* Dolar hareketin (tx) görüntüsü: dolar görünümde asıl dolar tutarı, TL görünümde kasaya giren TL */
  function signedTx(x) {
    if (x.origCur === 'USD' && viewCur() === 'USD' && x.origK) return (x.origK > 0 ? '+' : '−') + kOwn(Math.abs(x.origK), 'USD');
    return signed(x.amount);
  }
  /* Giriş formlarında para birimi: sade iki düğme (borç formundaki gibi) */
  function curSeg(attr, cur, test) {
    return '<div class="field"><label>Para birimi</label><div class="seg wide cur-seg" data-test="' + test + '">' +
      '<button ' + attr + '="cur" data-v="TRY" class="' + (cur !== 'USD' ? 'on' : '') + '">₺ TL</button>' +
      '<button ' + attr + '="cur" data-v="USD" class="' + (cur === 'USD' ? 'on' : '') + '">$ Dolar</button></div></div>';
  }
  /* Dolar girilen tutarın TL karşılığı: "≈ 5.079,38 ₺ · 1 $ = 50,79 ₺ · 29.11.2026" */
  function convLine(amountStr, cur, fixedRate) {
    if (cur !== 'USD') return '';
    var r = fixedRate || rate();
    if (!r) return '<div class="hint conv">Kur henüz yok. Kaydederken kuru alacağız; internet yoksa elle yazarsın.</div>';
    var x = L.readMoney(amountStr || '');
    var rt = fixedRate ? '1 $ = ' + L.fmtMoney(fixedRate) + ' · o günkü kur' : rateText();
    return '<div class="hint conv" data-test="cevrim">' + (x.k ? '≈ ' + esc(L.fmtK(L.kToTL(x.k, 'USD', r), false)) + ' · ' : '') + esc(rt) + '</div>';
  }
  function dayLabel(day) { return +day === 31 ? 'Her ay sonu' : 'Her ayın ' + day + "'" + suffix(+day); }
  function incWhen(days) { return days < 0 ? (-days) + ' gün geçti' : L.relLabel(days); }
  function catAvatar(c, icon) { return '<div class="avatar cat-' + c + '">' + (icon || CI[c] || CI.diger) + '</div>'; }
  function findIn(arr, id) { for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i]; return null; }
  function copy(o) { return JSON.parse(JSON.stringify(o)); }

  // Çift dokunma koruması: aynı para işlemi 0,8 sn içinde ikinci kez çalışmaz
  var lastAct = { k: '', t: 0 };
  function tooFast(k) {
    var now = Date.now();
    if (lastAct.k === k && now - lastAct.t < 800) return true;
    lastAct = { k: k, t: now };
    return false;
  }

  /* ---------- Ana ekran: Ne kadar harcayabilirim? ---------- */
  function spendCard(b) {
    var neg = b.free < 0;
    var out = '<section class="card spend" data-test="harca-kart">';
    // Varlıklar: kasadaki güncel para ve sonraki maaş, ilk bakışta görünsün
    out += '<div class="assets" data-test="varliklar">';
    if (b.nextPay) {
      out += '<button class="asset" data-action="go-para" data-seg="beklenen" data-test="sonraki-maas"><span class="a-k">' + I.cal + 'Sonraki ' + esc(b.nextPay.name.toLocaleLowerCase('tr')) + '</span>' +
        '<b class="a-v" data-test="maas-tarih" data-v="' + b.nextPay.date + '">' + esc(L.fmtDayMonth(b.nextPay.date)) + '</b><span class="a-s"><span class="pos">+' + esc(kshort(b.nextPay.amount)) + '</span> · <span data-test="gun" data-k="' + b.days + '">' + esc(L.relLabel(b.nextPay.days)) + '</span></span></button>';
    } else {
      out += '<button class="asset" data-action="add-income" data-test="sonraki-maas"><span class="a-k">' + I.cal + 'Sonraki maaş</span>' +
        '<b class="a-v muted">Eklenmedi</b><span class="a-s link">Maaş ekle ›</span><span class="hidden" data-test="gun" data-k="' + b.days + '"></span></button>';
    }
    out += '</div>';
    out += '<div class="btn-row spend-btns"><button class="btn primary" data-action="add-expense" data-test="harcama-ekle">' + I.minus + 'Harcama</button>' +
      '<button class="btn soft" data-action="add-income" data-test="gelir-ekle">' + I.plus + 'Gelir</button></div>';
    return out + '</section>';
  }
  function howText(b) {
    var until = b.nextPay ? 'maaşına kadar' : 'ay sonuna kadar';
    return 'Kasandaki <b>' + kshort(b.cash) + '</b>, ' + until + ' gelecek <b>+' + kshort(b.incomeK) + '</b>, ' + until + ' ödeyeceğin borçlar <b>−' + kshort(b.debtK) +
      '</b> ve yapacağın harcamalar <b>−' + kshort(b.planK) + '</b> toplanınca <b>' + kshort(b.free) + '</b> kalıyor' +
      (b.free > 0 ? '; bunu kalan <b>' + b.days + ' güne</b> bölünce günde <b>' + kshort(b.daily) + '</b> ediyor.' : '.');
  }
  function setupCard() {
    return '<section class="card spend setup" data-test="para-kur"><div class="setup-ic">' + I.wallet + '</div>' +
      '<h3>Ne kadar harcayabileceğini öğren</h3><p>Elindeki parayı ve maaşını gir. Borçlarını da hesaba katıp günde ne kadar harcayabileceğini söyleyelim.</p>' +
      '<div class="btn-row"><button class="btn primary" data-action="cash-edit">Kasamı gir</button><button class="btn soft" data-action="add-income">Maaşımı ekle</button></div></section>';
  }
  function monthMini(t) {
    var s = L.monthSummary(book(), debts(), t.slice(0, 7), rate());
    return '<div class="section-title"><h2>' + esc(L.AYLAR[L.parse(t).m - 1]) + ' ayı</h2><button class="link-btn" data-action="go-para" data-seg="hareket">Hareketler ' + '›</button></div>' +
      '<button class="card month-mini" data-action="go-para" data-seg="ay" data-test="ay-mini"><div class="stats">' +
      stat('Gelen', '<span class="pos">+' + esc(kshort(s.inK)) + '</span>') + stat('Harcanan', esc(kshort(s.outK))) + stat('Borç ödenen', esc(kshort(s.debtK))) +
      '</div><div class="mm-foot"><span>Ayrıntılar ve kategoriler</span>' + I.chev + '</div></button>';
  }

  /* ---------- Param ekranı ---------- */
  function viewPara(t) {
    var cash = cashNow();
    var out = '<header class="topbar"><div class="tb-left"><button class="icon-btn bg back-btn" data-action="go-home" aria-label="Ana ekrana dön">' + I.back + '</button>' +
      '<div><div class="eyebrow">Kasa · gelir · harcama</div><h1>Param</h1></div></div></header>';
    out += '<div class="seg wide para-seg" role="tablist">' + [['ay', 'Bu ay'], ['hareket', 'Hareketler'], ['beklenen', 'Beklenen']].map(function (x) {
      return '<button data-action="para-seg" data-v="' + x[0] + '" class="' + (ui.paraSeg === x[0] ? 'on' : '') + '">' + x[1] + '</button>';
    }).join('') + '</div>';
    if (ui.paraSeg === 'hareket') out += paraMoves(t);
    else if (ui.paraSeg === 'beklenen') out += paraUpcoming(t);
    else out += paraMonth(t);
    return out;
  }
  function emptyCard(title, text, btn) {
    return '<section class="card empty small"><h2>' + title + '</h2><p>' + text + '</p>' + (btn || '') + '</section>';
  }
  function paraMonth(t) {
    var p = L.parse(t), idx = p.y * 12 + (p.m - 1) + ui.monthOff;
    var y = Math.floor(idx / 12), m = (idx % 12) + 1, ym = y + '-' + (m < 10 ? '0' : '') + m;
    var s = L.monthSummary(book(), debts(), ym, rate());
    function cell(k, v, cls, test) { return '<div class="cell"><div class="k">' + k + '</div><div class="v num ' + (cls || '') + '"' + (test ? ' data-test="' + test + '"' : '') + '>' + v + '</div></div>'; }
    var out = '<div class="month-nav"><button class="icon-btn bg" data-action="month" data-v="-1" aria-label="Önceki ay">' + I.back + '</button>' +
      '<b data-test="ay-adi">' + L.AYLAR[m - 1] + ' ' + y + '</b>' +
      '<button class="icon-btn bg" data-action="month" data-v="1" aria-label="Sonraki ay"' + (ui.monthOff >= 0 ? ' disabled' : '') + '>' + I.fwd + '</button></div>';
    out += '<section class="card mgrid" data-test="ay-ozet">' +
      cell('Gelen', '+' + esc(kshort(s.inK)), 'pos', 'ay-gelen') + cell('Harcanan', '−' + esc(kshort(s.outK)), '', 'ay-harcanan') +
      cell('Borç ödenen', '−' + esc(kshort(s.debtK)), '', 'ay-borc') + cell('Kalan', esc(signed(s.netK)), s.netK < 0 ? 'neg' : '', 'ay-kalan') + '</section>';
    out += '<p class="set-desc">Kalan = gelen − harcanan − borç ödenen.</p>';
    out += '<div class="section-title"><h2>Nereye harcadım?</h2><span class="num">' + esc(kshort(s.outK)) + '</span></div>';
    if (!s.cats.length) return out + emptyCard('Bu ay harcama yok', 'Harcama ekledikçe burada çubuklarla görürsün.', '<button class="btn soft" data-action="add-expense">Harcama ekle</button>');
    out += '<section class="card cats-card" data-test="kategoriler">' + s.cats.map(function (c) {
      var pc = Math.round(c.share * 100);
      return '<div class="catrow">' + catAvatar(c.cat) + '<div class="mid"><div class="cr1"><span class="t">' + esc(c.label) + '</span><span class="amt num">' + esc(kshort(c.k)) + '</span></div>' +
        '<div class="bar thin"><i class="b-' + c.cat + '" style="width:' + Math.max(2, pc) + '%"></i></div><div class="s">%' + pc + '</div></div></div>';
    }).join('') + '</section>';
    return out;
  }
  function mvRow(x) {
    var icon, sub, action = 'tx-open', id = x.id;
    if (x.type === 'harcama') { icon = catAvatar(x.cat); sub = L.catLabel(x.cat) + (x.fromPlan ? ' · planlamıştın' : ''); }
    else if (x.type === 'gelir') { icon = catAvatar('gelir', I.gelir); sub = 'Gelir · kasaya eklendi'; }
    else if (x.type === 'borc') { icon = '<div class="avatar">' + I.lira + '</div>'; sub = (x.partial ? 'Kısmi borç ödemesi' : 'Borç ödemesi') + (x.origCur === 'USD' ? ' · ' + L.fmtMoney(x.origAmount, false, 'USD') : '') + (x.cash ? ' · kasadan' : ' · kasadan düşmedi'); action = 'detail'; id = x.debtId; }
    else { icon = catAvatar('kasa', I.wallet); sub = 'Kasa ' + kshort(x.target) + ' yapıldı'; }
    // Dolar gelir/harcama: diğer birimdeki karşılığı alt satırda (TL görünümde asıl dolar, dolar görünümde kasaya giren TL)
    if (x.origCur === 'USD' && x.origK && (x.type === 'gelir' || x.type === 'harcama')) sub += ' · ' + (viewCur() === 'USD' ? kshortTL(Math.abs(x.amount)) : kOwn(Math.abs(x.origK), 'USD'));
    return '<button class="row" data-action="' + action + '" data-id="' + esc(id) + '" data-test="hareket" data-type="' + x.type + '">' + icon +
      '<div class="mid"><div class="t">' + esc(x.title) + '</div><div class="s">' + esc(sub) + '</div></div>' +
      '<div class="end"><div class="amt num ' + (x.amount > 0 ? 'pos' : '') + '">' + esc(signedTx(x)) + '</div></div></button>';
  }
  function paraMoves(t) {
    var f = ui.mvFilter || 'hepsi';
    var items = L.movements(book(), debts(), f, rate());
    var out = '<div class="chips" role="tablist">' + [['hepsi', 'Hepsi'], ['gelir', 'Gelir'], ['harcama', 'Harcama'], ['borc', 'Borç']].map(function (x) {
      return '<button class="chip-f' + (f === x[0] ? ' on' : '') + '" data-action="mv-filter" data-v="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div>';
    if (!items.length) {
      return out + emptyCard(f === 'hepsi' ? 'Henüz hareket yok' : 'Bu türde hareket yok', 'Harcama ya da gelir ekleyince burada tarih sırasıyla görünür.', '<button class="btn soft" data-action="add-expense">Harcama ekle</button>');
    }
    var shown = items.slice(0, ui.mvLimit), groups = [], cur = null;
    shown.forEach(function (x) {
      if (!cur || cur.date !== x.date) { cur = { date: x.date, items: [], tot: 0 }; groups.push(cur); }
      cur.items.push(x); cur.tot += x.type === 'duzeltme' ? 0 : x.amount;
    });
    groups.forEach(function (g) {
      var dd = L.daysBetween(g.date, t);
      var title = (dd === 0 ? 'Bugün · ' : dd === 1 ? 'Dün · ' : '') + L.fmtLong(g.date);
      out += '<div class="month-head day-head"><h2>' + esc(title) + '</h2><span class="tot num">' + esc(signed(g.tot)) + '</span></div>';
      out += '<section class="card list">' + g.items.map(mvRow).join('') + '</section>';
    });
    if (items.length > shown.length) out += '<button class="btn plain" data-action="mv-more" style="margin-top:14px">Daha eskileri göster</button>';
    return out;
  }
  function incomeRow(i, t) {
    var days = L.daysBetween(t, i.nextDate), due = days <= 0;
    var sub = (i.kind === 'aylik' ? dayLabel(i.day) : 'Bir kez') + ' · ' + L.fmtDayMonth(i.nextDate);
    // "Geldi" düğmesi varsa tutar alt satıra iner (dar ekranda ad kesilmesin)
    var mid = due
      ? '<div class="mid"><div class="t">' + esc(i.name) + '</div><div class="s"><b class="pos num">+' + esc(kIn(i.amount, i.cur)) + '</b> · <span class="soon-text">' + esc(incWhen(days)) + '</span></div></div>'
      : '<div class="mid"><div class="t">' + esc(i.name) + '</div><div class="s">' + esc(sub) + '</div></div>' +
        '<div class="end"><div class="amt num pos">+' + esc(kIn(i.amount, i.cur)) + '</div><div class="when">' + esc(incWhen(days)) + '</div></div>';
    return '<div class="row has-btn" data-test="gelir-satir">' +
      '<button class="row-main" data-action="income-detail" data-id="' + esc(i.id) + '">' + catAvatar('gelir', I.gelir) + mid + '</button>' +
      (due ? '<button class="mini-btn" data-action="income-got" data-id="' + esc(i.id) + '">' + I.check + 'Geldi</button>' : '') + '</div>';
  }
  function planRow(p, t) {
    var late = p.date && p.date < t;
    var sub = '<b class="num">' + esc(kIn(p.amount, p.cur)) + '</b> · ' + esc(p.date ? L.fmtDayMonth(p.date) : L.catLabel(p.cat));
    return '<div class="row has-btn" data-test="plan-satir">' +
      '<button class="row-main" data-action="plan-open" data-id="' + esc(p.id) + '">' + catAvatar(L.catOf(p.cat)) +
      '<div class="mid"><div class="t">' + esc(p.note || L.catLabel(p.cat)) + '</div><div class="s' + (late ? ' danger' : '') + '">' + sub + '</div></div></button>' +
      '<button class="mini-btn soft" data-action="plan-done" data-id="' + esc(p.id) + '">' + I.check + 'Yapıldı</button></div>';
  }
  function paraUpcoming(t) {
    var bk = book();
    var incs = bk.incomes.filter(function (i) { return !i.done; }).sort(function (a, b) { return a.nextDate < b.nextDate ? -1 : a.nextDate > b.nextDate ? 1 : 0; });
    var out = '<div class="section-title"><h2>Gelirlerim</h2><button class="link-btn" data-action="add-income">+ Gelir ekle</button></div>';
    out += incs.length ? '<section class="card list" data-test="gelirler">' + incs.map(function (i) { return incomeRow(i, t); }).join('') + '</section>'
      : emptyCard('Henüz gelir yok', 'Maaşını ekle; ne zaman geleceğini biz takip edelim.', '<button class="btn soft" data-action="add-income">Gelir ekle</button>');
    var plans = bk.plans.slice().sort(function (a, b) { return (a.date || '9999') < (b.date || '9999') ? -1 : 1; });
    out += '<div class="section-title"><h2>Yapacağım harcamalar</h2><button class="link-btn" data-action="add-plan">+ Planla</button></div>';
    out += plans.length ? '<section class="card list" data-test="planlar">' + plans.map(function (p) { return planRow(p, t); }).join('') + '</section>'
      : emptyCard('Plan yok', 'Yakında yapacağın bir harcama varsa not al; harcayabileceğin paradan şimdiden ayıralım.', '<button class="btn soft" data-action="add-plan">Harcama planla</button>');
    var rr = S.recurring();
    out += '<div class="section-title"><h2>Düzenli borçlar</h2><button class="link-btn" data-action="recur-add">+ Ekle</button></div>';
    out += rr.length ? '<section class="card list" data-test="beklenen-duzenli">' + rr.map(function (x) { return recurRow(x, t); }).join('') + '</section>'
      : emptyCard('Düzenli borç yok', 'Her ay ödediğin fatura, kira ya da abonelik varsa ekle; her ay kendiliğinden borç olarak düşsün.', '<button class="btn soft" data-action="recur-add">Düzenli borç ekle</button>');
    out += '<p class="set-desc">Bunlar "Harcayabileceğin para" hesabına katılır. Sonraki maaştan sonraki tarihler o güne kadar katılmaz.</p>';
    return out;
  }

  /* ---------- "+" menüsü ---------- */
  function openAddMenu() {
    function pick(action, icon, cls, title, sub, test) {
      return '<button class="pick" data-action="' + action + '" data-test="' + test + '"><div class="avatar ' + cls + '">' + icon + '</div><div class="mid"><b>' + title + '</b><small>' + sub + '</small></div>' + I.chev + '</button>';
    }
    openSheet('<div class="grab"></div><div class="sheet-head"><h3>Ne eklemek istiyorsun?</h3><button class="icon-btn" data-action="close" aria-label="Kapat">' + I.close + '</button></div>' +
      '<div class="sheet-body"><section class="card list picks">' +
      pick('add-expense', I.minus, 'cat-yemek', 'Harcama', 'Para harcadım ya da harcayacağım', 'ekle-harcama') +
      pick('add-income', I.gelir, 'cat-gelir', 'Gelir', 'Maaş, ek gelir, gelecek para', 'ekle-gelir') +
      pick('add', I.kart, '', 'Borç', 'Kart, kredi, kişiye borç, fatura', 'ekle-borc') +
      pick('recur-add', I.cal, '', 'Düzenli borç', 'Her ay gelen fatura, kira, abonelik', 'ekle-duzenli') +
      '</section><div style="height:calc(var(--sab) + 6px)"></div></div>');
  }

  /* ---------- Kasa ---------- */
  function editCash() {
    var cur = cashNow();
    closeSheet(true);
    dialog({
      title: 'Kasanda ne kadar var?',
      text: 'Cüzdanındaki ve bankandaki paranın toplamını TL olarak yaz.<br>Şu an kayıtlı: <b>' + esc(kshortTL(cur)) + '</b>' + (viewCur() === 'USD' ? ' (≈ ' + esc(kshort(cur)) + ')' : ''),
      input: { ph: kplain(cur), kmoney: true }, ok: 'Kaydet', test: 'kasa-dlg',
      onOk: function (val) {
        var r = L.readMoney(val, { allowZero: true });
        if (r.err) return r.err;
        var id = S.uid('c'), before = book(), nb = L.setCash(before, debts(), r.k, today(), id, Date.now(), rate());
        if (nb.tx.length === before.tx.length) { toast('Kasa zaten <b>' + esc(kshortTL(r.k)) + '</b>.'); return true; }
        setBook(nb); render();
        toast('Kasa <b>' + esc(kshortTL(r.k)) + '</b> oldu.', 'Geri al', function () { setBook(L.removeTx(book(), id)); render(); toast('Kasa düzeltmesi geri alındı.'); });
        return true;
      }
    });
  }

  /* ---------- Harcama formu (harcadım / yapacağım) ---------- */
  var X = null;
  function openExpense(opts) {
    opts = opts || {};
    var t = today(), src = opts.tx || opts.plan || null;
    var plan = !!opts.plan || opts.mode === 'plan';
    var scur = src ? L.curOf(src) : 'TRY';
    // Dolar harcamada kutuya asıl dolar tutarı gelir (tx.amount kasaya giren TL'dir)
    var samt = src ? (scur === 'USD' && opts.tx ? src.usd : src.amount) : 0;
    X = {
      id: src ? src.id : S.uid(plan ? 'pl' : 'h'), src: src ? copy(src) : null, srcKind: opts.tx ? 'tx' : opts.plan ? 'plan' : null,
      mode: plan ? 'plan' : 'harcama', amount: src ? kplain(samt) : '', cat: src ? L.catOf(src.cat) : '', note: src ? (src.note || '') : '',
      date: src ? (src.date || '') : (plan ? '' : t), errors: {}, cur: scur
    };
    var w = openSheet('<div id="xform" class="xform"></div>', { full: true, noBackdropClose: true });
    w.querySelector('.sheet').setAttribute('data-test', 'harcama-form');
    drawExpense();
    if (!src) setTimeout(function () { var a = $('#x-amount'); if (a) a.focus(); }, 320);
  }
  function fld(form, pre, key, label, o) {
    o = o || {};
    var e = form.errors[key], id = pre + '-' + key;
    var attrs = 'class="input' + (e ? ' bad' : '') + '" id="' + id + '" data-fk="' + key + '" autocomplete="off" placeholder="' + esc(o.ph || '') + '"';
    var inp;
    if (o.money) inp = '<div class="money-in' + (o.big ? ' big' : '') + (o.usd ? ' usd' : '') + '"><input ' + attrs + ' data-kmoney="1" inputmode="decimal" value="' + esc(form[key]) + '"></div>';
    else if (o.options) inp = '<select ' + attrs + '>' + o.options.map(function (x) { return '<option value="' + x[0] + '"' + (String(form[key]) === String(x[0]) ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>';
    else inp = '<input ' + attrs + ' type="' + (o.type || 'text') + '"' + (o.max ? ' max="' + o.max + '"' : '') + (o.maxlength ? ' maxlength="' + o.maxlength + '"' : '') + ' value="' + esc(form[key]) + '">';
    return '<div class="field"><label for="' + id + '">' + label + '</label>' + inp + (e ? '<div class="err">' + e + '</div>' : o.hint ? '<div class="hint">' + o.hint + '</div>' : '') + '</div>';
  }
  function drawExpense() {
    var el = $('#xform');
    if (!el || !X) return;
    var editing = !!X.src, plan = X.mode === 'plan';
    var title = editing ? (X.srcKind === 'plan' ? 'Planı düzenle' : 'Harcamayı düzenle') : (plan ? 'Harcama planla' : 'Harcama ekle');
    var body = '<div class="seg wide"><button data-x="mode" data-v="harcama" class="' + (!plan ? 'on' : '') + '">Harcadım</button><button data-x="mode" data-v="plan" class="' + (plan ? 'on' : '') + '">Yapacağım</button></div>' +
      curSeg('data-x', X.cur, 'harcama-birim') +
      fld(X, 'x', 'amount', plan ? 'Ne kadar tutacak?' : 'Ne kadar harcadın?', { money: true, big: true, ph: '0', usd: X.cur === 'USD' }) +
      '<div id="x-conv">' + expConv() + '</div>' +
      '<div class="field"><span class="lbl">Ne için?</span><div class="cats">' + L.CATS.map(function (c) {
        return '<button class="cat-btn' + (X.cat === c.id ? ' on' : '') + '" data-x="cat" data-v="' + c.id + '" aria-pressed="' + (X.cat === c.id) + '">' + catAvatar(c.id) + '<span>' + c.label + '</span></button>';
      }).join('') + '</div>' + (X.cat ? '' : '<div class="hint">Seçmezsen "Diğer" sayılır.</div>') + '</div>' +
      fld(X, 'x', 'note', 'Not', { ph: plan ? 'Örn. Doğum günü hediyesi' : 'Örn. Akşam yemeği', maxlength: 60, hint: 'İstersen yaz, boş da bırakabilirsin.' }) +
      fld(X, 'x', 'date', plan ? 'Ne zaman? (istersen)' : 'Ne zaman?', { type: 'date', max: plan ? '' : today(), hint: plan ? 'Boş bırakırsan bu dönemin hesabına katılır.' : '' }) +
      (editing ? '<button class="btn danger" data-x="delete" style="margin-top:4px">' + I.trash + 'Sil</button>' : '');
    var foot = '<button class="btn primary" data-x="save" data-test="harcama-kaydet">' + I.check + (editing ? 'Kaydet' : plan ? 'Planı ekle' : 'Harcamayı ekle') + '</button>';
    el.innerHTML = '<div class="grab"></div><div class="sheet-head"><h3>' + title + '</h3><button class="icon-btn" data-x="close" aria-label="Kapat">' + I.close + '</button></div>' +
      '<div class="sheet-body">' + body + '</div><div class="sheet-foot">' + foot + '</div>';
  }
  /* Düzenlenen dolar harcamada kasaya giren TL o günkü kurla sabit kalır */
  function expRate() { var s = X && X.src; return s && X.srcKind === 'tx' && X.mode === 'harcama' && s.cur === 'USD' && L.validRate(s.rate) ? s.rate : null; }
  function expConv() { return X ? convLine(X.amount, X.cur, expRate()) : ''; }
  function incConv() { return G ? convLine(G.amount, G.cur) : ''; }
  function readForm(form, sel) { $$(sel + ' [data-fk]').forEach(function (inp) { form[inp.getAttribute('data-fk')] = inp.value; }); }
  function focusBad(sel) { var b = $(sel + ' .input.bad'); if (b) b.focus(); }
  function onExpenseClick(btn) {
    var a = btn.getAttribute('data-x');
    if (!X) return;
    if (a === 'close') { closeSheet(); X = null; return; }
    readForm(X, '#xform');
    if (a === 'cat') {
      X.cat = btn.getAttribute('data-v');
      $$('#xform .cat-btn').forEach(function (b) { var on = b === btn; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
      var h = btn.closest('.field').querySelector('.hint'); if (h) h.parentNode.removeChild(h);
      return;
    }
    if (a === 'mode') {
      var m = btn.getAttribute('data-v');
      if (m === X.mode) return;
      X.mode = m; X.errors = {};
      if (m === 'plan' && X.date === today() && !X.src) X.date = '';
      if (m === 'harcama' && !X.date) X.date = today();
      drawExpense();
      return;
    }
    if (a === 'cur') {
      var c = btn.getAttribute('data-v') === 'USD' ? 'USD' : 'TRY';
      if (c === X.cur) return;
      X.cur = c; drawExpense();
      if (c === 'USD' && !rate()) fetchRate(true).then(function () { var cv = $('#x-conv'); if (cv && X) cv.innerHTML = expConv(); });
      return;
    }
    if (a === 'delete') { deleteExpense(); return; }
    if (a === 'save') {
      if (X.cur === 'USD' && !rate() && !expRate()) { var keep = X; needRate(function () { if (X === keep) saveExpense(); }); return; }
      saveExpense();
    }
  }
  function saveExpense() {
    var e = {}, t = today(), plan = X.mode === 'plan', usd = X.cur === 'USD';
    var r = L.readMoney(X.amount);
    if (r.err) e.amount = r.err;
    var date = String(X.date || '').trim();
    if (!plan) {
      if (!L.isDate(date)) e.date = 'Tarih seç.';
      else if (date > t) e.date = 'İleri bir tarih seçtin. Sonra yapacaksan üstten "Yapacağım"ı seç.';
    } else if (date && !L.isDate(date)) e.date = 'Tarih seç.';
    X.errors = e;
    if (Object.keys(e).length) { drawExpense(); focusBad('#xform'); return; }
    var bk = book(), src = X.src, note = String(X.note || '').trim().slice(0, 60), cat = X.cat || 'diger';
    if (src && X.srcKind === 'tx' && plan) bk = L.removeTx(bk, src.id);
    if (src && X.srcKind === 'plan' && !plan) bk = L.removePlan(bk, src.id);
    var rec = plan ? { id: X.id, note: note, amount: r.k, cat: cat, date: date || null, t: (src && src.t) || Date.now() }
      : { id: X.id, kind: 'harcama', amount: r.k, cat: cat, note: note, date: date, t: (src && src.t) || Date.now() };
    if (!plan && src && src.fromPlan) rec.fromPlan = src.fromPlan;
    if (src && src.sample) rec.sample = true;
    // Dolar: plan kendi biriminde saklanır; harcama o günkü kurla TL olarak kasadan düşer (düzenlemede ilk kur korunur)
    if (usd && plan) rec.cur = 'USD';
    if (usd && !plan) L.usdTx(rec, r.k, expRate() || rate());
    bk = plan ? L.upsertPlan(bk, rec) : L.upsertTx(bk, rec);
    setBook(bk);
    var isNew = !src, id = X.id, cur = X.cur;
    closeSheet(); X = null;
    render();
    if (!isNew) { toast('Değişiklikler kaydedildi.'); return; }
    var shown = kOwn(r.k, cur) + (usd && !plan ? ' (' + kshortTL(rec.amount) + ')' : '');
    if (plan) toast('<b>' + esc(note || L.catLabel(cat)) + '</b> planlandı · ' + esc(shown) + ' ayrıldı', 'Geri al', function () { setBook(L.removePlan(book(), id)); render(); });
    else toast('<b>' + esc(shown) + '</b> harcandı', 'Geri al', function () { setBook(L.removeTx(book(), id)); render(); toast('Harcama geri alındı.'); });
  }
  function deleteExpense() {
    var src = X && X.src, isPlan = X && X.srcKind === 'plan';
    if (!src) return;
    dialog({
      title: isPlan ? 'Plan silinsin mi?' : 'Harcama silinsin mi?',
      text: isPlan ? '<b>' + esc(src.note || L.catLabel(src.cat)) + '</b> planı silinecek.' : '<b>' + esc(kshort(src.amount)) + '</b> kasana geri eklenecek.',
      ok: 'Sil', danger: true,
      onOk: function () {
        setBook(isPlan ? L.removePlan(book(), src.id) : L.removeTx(book(), src.id));
        closeSheet(); X = null; render();
        toast(isPlan ? 'Plan silindi.' : 'Harcama silindi.', 'Geri al', function () { setBook(isPlan ? L.upsertPlan(book(), src) : L.upsertTx(book(), src)); render(); });
        return true;
      }
    });
  }
  function planDone(id) {
    var bk = book(), p = findIn(bk.plans, id);
    if (!p) return;
    if (L.curOf(p) === 'USD' && !rate()) { needRate(function () { planDone(id); }); return; }
    var txId = S.uid('h'), nb = L.completePlan(bk, id, today(), txId, null, Date.now(), rate());
    if (nb.tx.length === bk.tx.length) return;
    setBook(nb); closeSheet(true); render();
    var ntx = findIn(nb.tx, txId);
    toast('<b>' + esc(L.curOf(p) === 'USD' ? kOwn(p.amount, 'USD') + ' (' + kshortTL(ntx.amount) + ')' : kshort(p.amount)) + '</b> harcandı · ' + esc(p.note || L.catLabel(p.cat)), 'Geri al', function () { setBook(L.uncompletePlan(book(), txId)); render(); });
  }

  /* ---------- Gelir formu ---------- */
  var G = null;
  function openIncome(existing) {
    var t = today();
    G = existing ? {
      id: existing.id, src: copy(existing), kind: existing.kind, name: existing.name, amount: kplain(existing.amount),
      day: existing.kind === 'aylik' ? String(existing.day) : '', date: existing.nextDate, got: false, errors: {}, cur: L.curOf(existing)
    } : { id: S.uid('i'), src: null, kind: 'aylik', name: '', amount: '', day: '', date: t, got: false, errors: {}, cur: 'TRY' };
    var w = openSheet('<div id="gform" class="xform"></div>', { full: true, noBackdropClose: true });
    w.querySelector('.sheet').setAttribute('data-test', 'gelir-form');
    drawIncome();
  }
  function drawIncome() {
    var el = $('#gform');
    if (!el || !G) return;
    var editing = !!G.src, monthly = G.kind === 'aylik';
    var days = [['', 'Gün seç']];
    for (var i = 1; i <= 30; i++) days.push([i, 'Her ayın ' + i + "'" + suffix(i)]);
    days.push([31, 'Ay sonu (ayın son günü)']);
    var body = '<div class="seg wide"><button data-g="kind" data-v="aylik" class="' + (monthly ? 'on' : '') + '">Her ay</button><button data-g="kind" data-v="tek" class="' + (!monthly ? 'on' : '') + '">Bir kez</button></div>' +
      '<p class="step-sub">' + (monthly ? 'Maaş, kira geliri, burs gibi her ay gelen para.' : 'Prim, satış, harçlık gibi bir kez gelecek para.') + '</p>' +
      fld(G, 'g', 'name', 'Gelirin adı', { ph: monthly ? 'Örn. Maaş' : 'Örn. Prim', maxlength: 60 }) +
      curSeg('data-g', G.cur, 'gelir-birim') +
      fld(G, 'g', 'amount', 'Ne kadar?', { money: true, big: true, ph: '0', usd: G.cur === 'USD' }) +
      '<div id="g-conv">' + incConv() + '</div>' +
      (G.cur === 'USD' ? '<p class="set-desc" style="margin:-6px 2px 14px">"Geldi" dediğin gün o günkü kurla TL olarak kasana girer.</p>' : '');
    if (monthly) {
      body += fld(G, 'g', 'day', 'Hangi gün geliyor?', { options: days, hint: 'Ay 30 ya da 28 gün çekerse "Ay sonu" ayın son gününe kayar.' });
      if (G.day) body += '<div class="calc" id="g-calc">Sıradaki: <b>' + esc(L.fmtLong(incomeNextDate())) + '</b>, sonra her ay.</div>';
    } else {
      body += fld(G, 'g', 'date', 'Ne zaman gelecek?', { type: 'date' });
      if (!editing) body += '<button class="check-row' + (G.got ? ' on' : '') + '" data-g="got" aria-pressed="' + G.got + '"><span class="box">' + I.check + '</span><span class="mid">Bu para bugün elime geçti<small>İşaretlersen tutar hemen kasana eklenir.</small></span></button>';
    }
    var foot = '<button class="btn primary" data-g="save" data-test="gelir-kaydet">' + I.check + (editing ? 'Kaydet' : 'Geliri ekle') + '</button>';
    el.innerHTML = '<div class="grab"></div><div class="sheet-head"><h3>' + (editing ? 'Geliri düzenle' : 'Gelir ekle') + '</h3><button class="icon-btn" data-g="close" aria-label="Kapat">' + I.close + '</button></div>' +
      '<div class="sheet-body">' + body + '</div><div class="sheet-foot">' + foot + '</div>';
  }
  function incomeNextDate() {
    var day = +G.day, src = G.src;
    // Gün değişmediyse sıradaki tarih aynı kalır (geçmişte kalmış, işaretlenmemiş maaş da kaybolmaz)
    if (src && src.kind === 'aylik' && +src.day === day) return src.nextDate;
    // Yeni gün: bugünden itibaren ilk maaş günü (bugün dahil). Eskiden tarih eski ayın üstüne kurulduğu için
    // "ay sonu" seçince maaş bir ay ileri (ör. 30 Kasım yerine 31 Aralık) atlayabiliyordu.
    return L.nextIncomeDate(book(), src || { id: G.id }, day, today());
  }
  function onIncomeClick(btn) {
    var a = btn.getAttribute('data-g');
    if (!G) return;
    if (a === 'close') { closeSheet(); G = null; return; }
    readForm(G, '#gform');
    if (a === 'kind') { var k = btn.getAttribute('data-v'); if (k !== G.kind) { G.kind = k; G.errors = {}; drawIncome(); } return; }
    if (a === 'got') { G.got = !G.got; drawIncome(); return; }
    if (a === 'cur') {
      var c = btn.getAttribute('data-v') === 'USD' ? 'USD' : 'TRY';
      if (c === G.cur) return;
      G.cur = c; drawIncome();
      if (c === 'USD' && !rate()) fetchRate(true).then(function () { var cv = $('#g-conv'); if (cv && G) cv.innerHTML = incConv(); });
      return;
    }
    if (a === 'save') {
      if (G.cur === 'USD' && !rate()) { var keep = G; needRate(function () { if (G === keep) saveIncome(); }); return; }
      saveIncome();
    }
  }
  function saveIncome() {
    var e = {}, t = today();
    var name = String(G.name || '').trim();
    if (!name) e.name = 'Bir ad yaz.';
    var r = L.readMoney(G.amount);
    if (r.err) e.amount = r.err;
    var day = parseInt(G.day, 10);
    if (G.kind === 'aylik' && !(day >= 1 && day <= 31)) e.day = 'Gün seç.';
    if (G.kind === 'tek' && !L.isDate(G.date)) e.date = 'Tarih seç.';
    G.errors = e;
    if (Object.keys(e).length) { drawIncome(); focusBad('#gform'); return; }
    var src = G.src;
    var inc = L.makeIncome({
      id: G.id, name: name, amount: r.k, kind: G.kind, day: day, cur: G.cur,
      nextDate: G.kind === 'aylik' ? incomeNextDate() : G.date,
      done: !!(src && src.kind === 'tek' && G.kind === 'tek' && src.done),
      skipped: src && src.kind === 'aylik' && G.kind === 'aylik' && +src.day === day ? src.skipped : null,
      createdAt: src ? src.createdAt : new Date().toISOString(), sample: src && src.sample
    }, t);
    var bk = L.upsertIncome(book(), inc), got = null;
    if (G.kind === 'tek' && G.got && !src) {
      var gid = S.uid('g');
      bk = L.receiveIncome(bk, inc.id, t, gid, null, Date.now(), rate());
      got = findIn(bk.tx, gid);
    }
    setBook(bk);
    closeSheet(); G = null;
    render();
    if (src) toast('Değişiklikler kaydedildi.');
    else if (got) toast('<b>' + esc(gotText(got)) + '</b> kasana eklendi · ' + esc(inc.name));
    else toast('<b>' + esc(inc.name) + '</b> eklendi · ' + esc(inc.kind === 'aylik' ? dayLabel(inc.day).toLocaleLowerCase('tr') : L.fmtDayMonth(inc.nextDate)));
  }

  /* Kasaya giren gelirin metni: dolar ise "1.000 $ → 50.790 ₺", TL ise görüntü biriminde */
  function gotText(tx) { return tx.cur === 'USD' ? kOwn(tx.usd, 'USD') + ' → ' + kshortTL(tx.amount) : kshort(tx.amount); }
  /* ---------- Gelir ayrıntısı, geldi, geri al ---------- */
  function openIncomeDetail(id) {
    var bk = book(), inc = findIn(bk.incomes, id);
    if (!inc) return;
    var t = today(), days = L.daysBetween(t, inc.nextDate), last = L.lastReceipt(bk, id);
    var rec = bk.tx.filter(function (x) { return x.kind === 'gelir' && x.incomeId === id; }).sort(function (a, b) { return a.forDate < b.forDate ? 1 : -1; });
    var rows = [['Ne zaman', esc(inc.kind === 'aylik' ? dayLabel(inc.day) : 'Bir kez')]];
    if (!inc.done) rows.push(['Sıradaki', esc(L.fmtDate(inc.nextDate)) + ' · <span class="' + (days <= 0 ? 'soon-text' : '') + '">' + esc(incWhen(days)) + '</span>']);
    else rows.push(['Durum', 'Geldi']);
    var hist = rec.length ? '<div class="group-title" style="margin-left:4px">Gelenler</div><section class="card kv">' + rec.slice(0, 24).map(function (x) {
      var usd = x.cur === 'USD';
      return '<div class="r"><span>' + esc(L.fmtDate(x.date)) + '</span><span class="hist-amt"><b class="pos">+' + esc(usd ? kOwn(x.usd, 'USD') : kshort(x.amount)) + '</b><small>' +
        (usd ? 'Kasaya ' + esc(kshortTL(x.amount)) + ' · 1 $ = ' + esc(L.fmtMoney(x.rate)) : 'Kasaya eklendi') + '</small></span>' +
        (last && x.id === last.id ? '<button class="undo" data-action="income-undo" data-id="' + esc(x.id) + '">Geri al</button>' : '') + '</div>';
    }).join('') + '</section>' : '';
    var html = '<div class="grab"></div><div class="sheet-head"><h3>' + esc(inc.name) + '</h3><button class="icon-btn" data-action="close" aria-label="Kapat">' + I.close + '</button></div>' +
      '<div class="sheet-body" data-test="gelir-detay"><div class="detail-top">' + catAvatar('gelir', I.gelir) +
      '<div class="k">' + (inc.kind === 'aylik' ? 'Her ay gelen' : 'Bir kez gelecek') + '</div><div class="big pos">' + ownMoney(inc.amount, L.curOf(inc)) + '</div>' +
      (L.curOf(inc) === 'USD' ? '<div class="conv-note" data-test="gelir-cevrim">' + (rate() ? '≈ ' + esc(kshortTL(L.kToTL(inc.amount, 'USD', rate()))) + ' · bugünkü kurla' : 'Kur henüz yok') + '</div>' : '') + '</div>' +
      (!inc.done ? '<div class="btn-row" style="margin-bottom:10px"><button class="btn primary" data-action="income-got" data-id="' + esc(id) + '">' + I.check + 'Geldi</button>' +
        '<button class="btn soft" data-action="income-other" data-id="' + esc(id) + '" style="flex:0 0 40%">Başka tutar</button></div>' : '') +
      (!inc.done && inc.kind === 'aylik' ? '<button class="link-btn skip-btn" data-action="income-skip" data-id="' + esc(id) + '">Bu sefer gelmedi, sonraki aya geç</button>' : '') +
      '<section class="card kv">' + rows.map(function (r) { return '<div class="r"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>'; }).join('') + '</section>' + hist +
      '<div class="btn-row" style="margin-top:6px"><button class="btn plain" data-action="income-edit" data-id="' + esc(id) + '">' + I.edit + 'Düzenle</button><button class="btn danger" data-action="income-delete" data-id="' + esc(id) + '">' + I.trash + 'Sil</button></div>' +
      '<div style="height:calc(var(--sab) + 6px)"></div></div>';
    openSheet(html);
  }
  function incomeGot(id, amountK) {
    var bk = book(), inc = findIn(bk.incomes, id);
    if (!inc || inc.done) return;
    // Dolar gelir o günkü kurla TL olarak kasaya girer; kur yoksa önce kur alınır (olmazsa elle sorulur)
    if (L.curOf(inc) === 'USD' && !rate()) { needRate(function () { incomeGot(id, amountK); }); return; }
    var txId = S.uid('g'), nb = L.receiveIncome(bk, id, today(), txId, amountK, Date.now(), rate());
    if (nb.tx.length === bk.tx.length) return;
    setBook(nb); closeSheet(true); render();
    toast('<b>' + esc(gotText(findIn(nb.tx, txId))) + '</b> kasaya eklendi · ' + esc(inc.name), 'Geri al', function () { incomeUndo(txId); });
  }
  function incomeOther(id) {
    var inc = findIn(book().incomes, id);
    if (!inc) return;
    dialog({
      title: 'Ne kadar geldi?', text: esc(inc.name) + ' · beklenen ' + esc(kOwn(inc.amount, inc.cur)) + (L.curOf(inc) === 'USD' ? '<br>Dolar olarak yaz; o günkü kurla TL\'ye çevrilip kasana girer.' : ''),
      input: { ph: kplain(inc.amount), kmoney: true, cur: L.curOf(inc) }, ok: 'Kaydet',
      onOk: function (val) { var r = L.readMoney(val); if (r.err) return r.err; incomeGot(id, r.k); return true; }
    });
  }
  function incomeUndo(txId) {
    var bk = book();
    if (!L.canUndoIncome(bk, txId)) { toast('Önce daha sonra gelenleri geri al.'); return; }
    var tx = findIn(bk.tx, txId), wasOpen = !!sheetOpen;
    setBook(L.undoIncome(bk, txId));
    closeSheet(true); render();
    if (wasOpen && tx.incomeId && findIn(book().incomes, tx.incomeId)) openIncomeDetail(tx.incomeId);
    toast('Gelir geri alındı · <b>' + esc(kshortTL(tx.amount)) + '</b> kasadan düştü.');
  }
  function incomeSkip(id) {
    var inc = findIn(book().incomes, id);
    if (!inc) return;
    dialog({
      title: 'Bu sefer gelmedi mi?', text: esc(L.fmtDayMonth(inc.nextDate)) + ' tarihindeki <b>' + esc(inc.name) + '</b> atlanacak. Kasan değişmez; sıradaki tarih ' + esc(L.fmtDayMonth(L.addMonths(inc.nextDate, 1, inc.day))) + ' olur.',
      ok: 'Atla', onOk: function () { setBook(L.skipIncome(book(), id, inc.nextDate)); closeSheet(true); render(); toast('Atlandı.'); return true; }
    });
  }
  function incomeDelete(id) {
    var inc = findIn(book().incomes, id);
    if (!inc) return;
    dialog({
      title: 'Gelir silinsin mi?', text: '<b>' + esc(inc.name) + '</b> artık beklenmeyecek. Daha önce gelen paralar kasanda kalır.', ok: 'Sil', danger: true,
      onOk: function () {
        var c = copy(inc);
        setBook(L.removeIncome(book(), id)); closeSheet(); render();
        toast('<b>' + esc(c.name) + '</b> silindi.', 'Geri al', function () { setBook(L.upsertIncome(book(), c)); render(); });
        return true;
      }
    });
  }

  /* ---------- Hareket satırına dokununca ---------- */
  function openTx(id) {
    var tx = findIn(book().tx, id);
    if (!tx) return;
    if (tx.kind === 'harcama') { openExpense({ tx: tx }); return; }
    if (tx.kind === 'gelir') {
      var can = L.canUndoIncome(book(), id);
      dialog({
        title: esc(tx.note || 'Gelir'),
        text: esc(L.fmtLong(tx.date)) + ' · <b>' + esc(gotText(tx)) + '</b> kasaya eklendi.' + (tx.cur === 'USD' ? ' (1 $ = ' + esc(L.fmtMoney(tx.rate)) + ')' : '') +
          (can ? ' Geri alırsan bu para kasadan düşer' + (tx.incomeId ? ' ve gelir yeniden beklenir.' : '.') : '<br>Bunu geri almak için önce daha sonra gelenleri geri al.'),
        ok: can ? 'Geri al' : 'Tamam', danger: can, cancel: 'Kapat',
        onOk: function () { if (can) incomeUndo(id); return true; }
      });
      return;
    }
    dialog({
      title: 'Kasa düzeltmesi',
      text: esc(L.fmtLong(tx.date)) + ' · kasa <b>' + esc(kshort(tx.target)) + '</b> yapıldı (' + esc(signed(tx.amount)) + ').<br>Silersen kasa <b>' + esc(kshort(cashNow() - tx.amount)) + '</b> olur.',
      ok: 'Düzeltmeyi sil', danger: true, cancel: 'Kapat',
      onOk: function () {
        var c = copy(tx);
        setBook(L.removeTx(book(), id)); render();
        toast('Düzeltme silindi.', 'Geri al', function () { setBook(L.upsertTx(book(), c)); render(); });
        return true;
      }
    });
  }

  /* ---------- Yaklaşanlar ---------- */
  function viewUpcoming(t) {
    var groups = L.upcoming(vdebts(), t, 60);
    var total = 0, n = 0;
    groups.forEach(function (g) { total += g.total; n += g.items.length; });
    var out = '<header class="topbar"><div><div class="eyebrow">Önümüzdeki 60 gün</div><h1>Yaklaşanlar</h1></div>' + (debts().length ? curToggle() : '') + '</header>';
    if (!n) {
      return out + '<section class="card empty small">' + emptyArt() + '<h2>Yaklaşan ödeme yok</h2><p>Önümüzdeki 60 günde ödenecek bir şey görünmüyor.</p>' +
        (debts().length ? '' : '<button class="btn soft" data-action="add">Borç ekle</button>') + '</section>';
    }
    out += '<section class="card summary"><div class="label">60 gün içinde ödenecek</div><div class="big">' + money(total) + '</div>' +
      '<div class="free" style="color:var(--ink2)">' + I.info + '<span>' + n + ' ödeme · ' + groups.filter(function (g) { return g.key !== 'gecikmis'; }).length + ' ay</span></div></section>';
    groups.forEach(function (g) {
      var late = g.key === 'gecikmis';
      out += '<div class="month-head' + (late ? ' danger' : '') + '"><h2>' + esc(g.title) + '</h2><span class="tot num">' + esc(fmtV(g.total)) + '</span></div>';
      out += '<section class="card list">' + g.items.map(function (e) {
        var p = L.parse(e.date), d = e.debt, days = L.daysBetween(t, e.date);
        var sub = e.no && d.plan === 'taksit' ? 'Taksit ' + e.no + '/' + d.count : e.no ? 'Aylık ödeme' : d.recurId ? planText(d) : 'Tamamı';
        var stc = days < 0 ? 'danger' : days <= 1 ? 'soon' : '';
        return '<button class="row" data-action="detail" data-id="' + d.id + '">' +
          '<div class="datebox' + (late ? ' danger' : '') + '"><b>' + p.d + '</b><span>' + L.AYLAR_KISA[p.m - 1] + '</span></div>' +
          '<div class="mid"><div class="t">' + esc(d.name) + '</div><div class="s">' + esc(sub) + '</div></div>' +
          '<div class="end"><div class="amt' + (d.amtPending ? ' pend' : '') + '">' + (d.amtPending ? 'Tutar bekleniyor' : esc(fmtV(e.amount))) + '</div>' + (d.converted ? '<div class="orig-s">' + esc(L.fmtMoney(L.convert(e.amount, d.cur, d.origCur, rate()), false, d.origCur)) + '</div>' : '') + '<div class="when ' + stc + '">' + esc(L.relLabel(days)) + '</div></div></button>';
      }).join('') + '</section>';
    });
    return out;
  }

  /* ---------- Borçlar ---------- */
  function viewDebts(t) {
    var all = vdebts();
    var act = L.onerilenSira(all, t, rate());
    var done = all.filter(function (d) { return d.done; }).sort(function (a, b) { return (b.doneAt || '') < (a.doneAt || '') ? -1 : 1; });
    var out = '<header class="topbar"><div><div class="eyebrow">' + all.length + ' kayıt</div><h1>Borçlar</h1></div>' + (all.length ? curToggle() : '') + '</header>';
    if (!all.length) {
      return out + '<section class="card empty small">' + emptyArt() + '<h2>Henüz borç yok</h2><p>Ortadaki + düğmesiyle ilk borcunu ekle.</p><button class="btn primary" data-action="add">Borç ekle</button></section>' + recurSection(t);
    }
    out += '<div class="seg wide" role="tablist">' +
      '<button data-action="filter" data-f="aktif" class="' + (ui.filter === 'aktif' ? 'on' : '') + '">Aktif (' + act.length + ')</button>' +
      '<button data-action="filter" data-f="biten" class="' + (ui.filter === 'biten' ? 'on' : '') + '">Biten (' + done.length + ')</button></div>';
    var list = ui.filter === 'aktif' ? act : done;
    if (ui.filter === 'aktif' && act.length) out += '<div class="sira-not" data-test="onerilen">' + I.flag + '<span><b>Önerilen sıralama.</b> ' + SIRA_NOT + '</span></div>';
    var rs = ui.filter === 'aktif' ? recurSection(t) : '';
    if (!list.length) {
      return out + '<section class="card empty small"><h2>' + (ui.filter === 'aktif' ? 'Aktif borç yok' : 'Henüz biten borç yok') + '</h2><p>' +
        (ui.filter === 'aktif' ? 'Bütün borçlarını kapattın. Harika!' : 'Bir borcu tamamen ödediğinde burada görünür.') + '</p></section>' + rs;
    }
    return out + list.map(function (d) { return debtCard(d, t); }).join('') + rs;
  }

  /* ---------- Düzenli borç (her ay gelen fatura, kira, abonelik) ---------- */
  function recurSection(t) {
    var r = S.recurring();
    if (!r.length) {
      return '<button class="recur-cta" data-action="recur-add" data-test="duzenli-ekle-cta">' + I.cal + '<span><b>Her ay ödediğin bir fatura mı var?</b><small>Düzenli borç ekle, her ay kendiliğinden listene düşsün.</small></span>' + I.chev + '</button>';
    }
    return '<div class="section-title"><h2>Düzenli borçların</h2><button class="link-btn" data-action="recur-add" data-test="duzenli-ekle">+ Ekle</button></div>' +
      '<section class="card list" data-test="duzenli-liste">' + r.map(function (x) { return recurRow(x, t); }).join('') + '</section>' +
      '<p class="set-desc">Her ayın borcu ödeme gününden bir hafta önce, en geç o ayın 1\'inde listene kendiliğinden eklenir.</p>';
  }
  function recurAmountText(x) { return x.varies ? 'Tutar ay ay değişir' : L.fmtMoney(x.amount, false, L.curOf(x)); }
  function recurRow(x, t) {
    var sub = dayLabel(x.day) + ' · ' + (x.varies ? 'tutar değişken' : recurAmountText(x));
    var end = x.paused ? '<span class="rstate off">Durduruldu</span>' : '<div class="when">Sıradaki ' + esc(L.fmtDayMonth(x.next)) + '</div>';
    return '<button class="row" data-action="recur-open" data-id="' + esc(x.id) + '" data-test="duzenli-satir">' + avatar(x) +
      '<div class="mid"><div class="t">' + esc(x.name) + '</div><div class="s">' + esc(sub) + '</div></div><div class="end">' + end + '</div></button>';
  }
  function recurStatus(d, t) {
    if (d.done) return { txt: 'Ödendi', cls: 'ok' };
    if (d.amtPending) return { txt: 'Tutar bekleniyor', cls: 'soon' };
    var st = L.status(d, t);
    return { txt: st.overdue ? st.label : 'Ödenecek · ' + st.label, cls: whenCls(st) };
  }
  function openRecurDetail(id) {
    var x = findIn(S.recurring(), id);
    if (!x) return;
    var t = today(), made = L.recurDebtsOf(debts(), id);
    var gen = L.recurGenDate(x.next), genTxt = gen <= t ? 'Listene bugün eklenir' : 'Listene eklenme günü: ' + L.fmtDayMonth(gen);
    var rows = [['Tutar', esc(recurAmountText(x))], ['Ödeme günü', esc(dayLabel(x.day)) + (x.day >= 29 ? '<small class="kv-sub">Kısa aylarda ayın son günü</small>' : '')],
      ['Başlangıç', esc(L.fmtFull(x.start))],
      ['Durum', x.paused ? '<span class="danger-text">Durduruldu</span>' : 'Açık'],
      x.paused ? null : ['Sıradaki borç', esc(L.fmtFull(x.next)) + '<small class="kv-sub">' + esc(genTxt) + '</small>']].filter(Boolean);
    var hist = made.length ? '<div class="group-title" style="margin-left:4px">Bu faturadan eklenen borçlar</div><section class="card list" data-test="duzenli-gecmis">' + made.slice(0, 24).map(function (d) {
      var s = recurStatus(d, t), p = L.parse(d.nextDue);
      return '<button class="row" data-action="detail" data-id="' + esc(d.id) + '"><div class="datebox"><b>' + p.d + '</b><span>' + L.AYLAR_KISA[p.m - 1] + '</span></div>' +
        '<div class="mid"><div class="t">' + esc(L.AYLAR[p.m - 1] + ' ' + p.y) + '</div><div class="s">' + (d.amtPending ? 'Tutar girilmedi' : esc(L.fmtMoney(d.total, false, L.curOf(d)))) + '</div></div>' +
        '<div class="end"><div class="when ' + s.cls + '">' + esc(s.txt) + '</div></div></button>';
    }).join('') + '</section>' : '<p class="set-desc">Henüz bu faturadan borç eklenmedi.</p>';
    openSheet('<div class="grab"></div><div class="sheet-head"><h3>' + esc(x.name) + '</h3><button class="icon-btn" data-action="close" aria-label="Kapat">' + I.close + '</button></div>' +
      '<div class="sheet-body" data-test="duzenli-detay"><div class="rtag-line"><span class="rtag">Düzenli borç</span></div>' +
      '<section class="card kv">' + rows.map(function (r) { return '<div class="r"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>'; }).join('') + '</section>' +
      hist +
      '<div class="btn-row" style="margin-top:12px">' + (x.paused
        ? '<button class="btn primary" data-action="recur-resume" data-id="' + esc(x.id) + '" data-test="duzenli-devam">' + I.check + 'Devam et</button>'
        : '<button class="btn soft" data-action="recur-pause" data-id="' + esc(x.id) + '" data-test="duzenli-durdur">Durdur</button>') +
      '<button class="btn plain" data-action="recur-edit" data-id="' + esc(x.id) + '" data-test="duzenli-duzenle">' + I.edit + 'Düzenle</button></div>' +
      '<button class="btn danger" data-action="recur-delete" data-id="' + esc(x.id) + '" style="margin-top:10px" data-test="duzenli-sil">' + I.trash + 'Sil</button>' +
      '<div style="height:calc(var(--sab) + 6px)"></div></div>');
  }
  /* Zamanı gelen ayların borçlarını ekler. Eklenen borç sayısını döner. */
  var recurDay = null;
  function runRecur(silent) {
    var r = L.runRecurring(S.recurring(), debts(), today(), new Date().toISOString());
    if (!r.changed) return 0;
    S.setRecurring(r.recurring, r.debts);
    if (r.made.length && !silent) {
      var names = r.made.map(function (id) { var d = S.find(id); return d ? d.name : ''; });
      setTimeout(function () {
        toast(r.made.length === 1 ? '<b>' + esc(names[0]) + '</b> bu ay için listene eklendi.' : '<b>' + r.made.length + ' düzenli borç</b> listene eklendi.');
      }, 50);
    }
    return r.made.length;
  }
  function recurSetPaused(id, paused) {
    var arr = S.recurring().slice(), i = -1;
    arr.forEach(function (x, k) { if (x.id === id) i = k; });
    if (i < 0) return;
    var before = arr[i];
    arr[i] = L.setRecurPaused(before, paused, today());
    S.setRecurring(arr);
    if (!paused) runRecur(true);
    recurDay = today();
    closeSheet(true); render(); openRecurDetail(id);
    toast(paused ? '<b>' + esc(before.name) + '</b> durduruldu. Yeni borç eklenmez; eski kayıtlar duruyor.' : '<b>' + esc(before.name) + '</b> yeniden açık. Sıradaki: ' + esc(L.fmtDayMonth(arr[i].next)));
  }
  function recurDelete(id) {
    var x = findIn(S.recurring(), id);
    if (!x) return;
    var n = L.recurDebtsOf(debts(), id).length;
    dialog({
      title: 'Düzenli borç silinsin mi?', test: 'duzenli-sil-onay',
      text: '<b>' + esc(x.name) + '</b> için artık her ay borç eklenmez.' + (n ? ' Daha önce eklenen ' + n + ' borç listende kalır.' : ''),
      ok: 'Sil', danger: true,
      onOk: function () {
        var keep = copy(x);
        S.setRecurring(S.recurring().filter(function (y) { return y.id !== id; }));
        closeSheet(); render();
        toast('<b>' + esc(keep.name) + '</b> silindi.', 'Geri al', function () { S.setRecurring(S.recurring().concat([keep])); runRecur(true); recurDay = today(); render(); });
        return true;
      }
    });
  }
  function recurAmount(id) {
    var d = S.find(id);
    if (!d || !d.amtPending) return;
    var cur = L.curOf(d), p = L.parse(d.nextDue);
    dialog({
      title: 'Bu ayki tutar ne kadar?', test: 'duzenli-tutar',
      text: esc(d.name) + ' · ' + esc(L.AYLAR[p.m - 1]) + ' · son gün ' + esc(L.fmtDayMonth(d.nextDue)) + (cur === 'USD' ? '<br><small>Dolar olarak yaz.</small>' : ''),
      input: { ph: 'Örn. 850', cur: cur }, ok: 'Kaydet',
      onOk: function (val) {
        var r = L.readMoney(val);
        if (r.err) return r.err;
        S.upsert(L.normalize(L.setPendingAmount(d, r.k / 100), today()));
        closeSheet(true); render();
        toast('<b>' + esc(d.name) + '</b>: ' + esc(L.fmtMoney(r.k / 100, false, cur)) + ' yazıldı.');
        return true;
      }
    });
  }

  /* Düzenli borç formu (tek sayfa) */
  var RF = null;
  function openRecurForm(existing) {
    var t = today();
    RF = existing
      ? { editId: existing.id, name: existing.name, cur: L.curOf(existing), varies: !!existing.varies, amount: existing.varies ? '' : plainMoney(existing.amount), day: String(existing.day), start: existing.start, errors: {} }
      : { name: '', cur: 'TRY', varies: false, amount: '', day: '', start: t, errors: {} };
    var w = openSheet('<div id="rform"></div>', { full: true, noBackdropClose: true });
    w.querySelector('.sheet').setAttribute('data-test', 'duzenli-form');
    drawRecurForm();
  }
  function rfPreview() {
    if (!RF || !RF.day || !L.isDate(RF.start)) return '';
    var t = today(), old = RF.editId ? findIn(S.recurring(), RF.editId) : null;
    var x = L.makeRecur({ id: 'on', name: 'x', day: +RF.day, start: RF.start, varies: true }, t, old ? { last: old.last, createdAt: old.createdAt } : null);
    var gen = L.recurGenDate(x.next);
    var when = gen <= t ? 'Kaydedince hemen listene eklenir.' : 'Listene eklenme günü: ' + L.fmtFull(gen) + '.';
    return 'İlk borç: <b>' + esc(L.fmtFull(x.next)) + '</b><br>' + esc(when) +
      (RF.start < t && !old ? '<br><small>Başlangıçtan bugüne geçen aylar eklenmez, ödendi sayılır.</small>' : '') +
      (old ? '<br><small>Değişiklik bundan sonraki aylara uygulanır; listedeki borçlar olduğu gibi kalır.</small>' : '');
  }
  function drawRecurForm() {
    var el = $('#rform');
    if (!el || !RF) return;
    var e = RF.errors, o = '<option value="">Gün seç</option>';
    for (var i = 1; i <= 31; i++) o += '<option value="' + i + '"' + (+RF.day === i ? ' selected' : '') + '>Her ayın ' + i + "'" + suffix(i) + '</option>';
    function err(k) { return e[k] ? '<div class="err">' + e[k] + '</div>' : ''; }
    var body = '<p class="step-sub" style="margin-top:4px">Her ay ödediğin fatura, kira ya da abonelik. Zamanı gelince her ay kendiliğinden borç olarak eklenir.</p>' +
      '<div class="field"><label for="r-name">Adı</label><input class="input' + (e.name ? ' bad' : '') + '" id="r-name" data-rk="name" maxlength="60" autocomplete="off" placeholder="Örn. Elektrik faturası" value="' + esc(RF.name) + '">' + err('name') + '</div>' +
      '<div class="field"><label>Para birimi</label><div class="seg wide cur-seg" data-test="duzenli-birim">' +
      '<button data-r="cur" data-v="TRY" class="' + (RF.cur !== 'USD' ? 'on' : '') + '">₺ TL</button><button data-r="cur" data-v="USD" class="' + (RF.cur === 'USD' ? 'on' : '') + '">$ Dolar</button></div></div>' +
      '<div class="field"><label>Tutar</label><div class="seg wide" data-test="duzenli-tutar-tur">' +
      '<button data-r="varies" data-v="0" class="' + (!RF.varies ? 'on' : '') + '">Her ay aynı</button><button data-r="varies" data-v="1" class="' + (RF.varies ? 'on' : '') + '">Ay ay değişir</button></div></div>' +
      (RF.varies
        ? '<div class="hint" style="margin:-6px 2px 14px">Fatura gelince tutarını girersin. O zamana kadar listede “Tutar bekleniyor” yazar.</div>'
        : '<div class="field"><label for="r-amount">Her ay ne kadar?</label><div class="money-in big' + (RF.cur === 'USD' ? ' usd' : '') + '"><input class="input' + (e.amount ? ' bad' : '') + '" id="r-amount" data-rk="amount" data-money="1" inputmode="decimal" autocomplete="off" placeholder="0" value="' + esc(RF.amount) + '"></div>' + err('amount') + '</div>') +
      '<div class="field"><label for="r-day">Ödeme günü</label><select class="input' + (e.day ? ' bad' : '') + '" id="r-day" data-rk="day">' + o + '</select>' + (e.day ? err('day') : +RF.day >= 29 ? '<div class="hint">Kısa aylarda ayın son günü ödenir (şubatta 28 ya da 29).</div>' : '') + '</div>' +
      '<div class="field"><label for="r-start">Başlangıç tarihi</label><input class="input' + (e.start ? ' bad' : '') + '" id="r-start" data-rk="start" type="date" value="' + esc(RF.start) + '">' + (e.start ? err('start') : '<div class="hint">Bu tarihten sonraki ilk ödeme gününden itibaren her ay eklenir.</div>') + '</div>';
    var pv = rfPreview();
    if (pv) body += '<div class="calc" id="r-calc" data-test="duzenli-onizleme">' + pv + '</div>';
    el.innerHTML = '<div class="grab"></div><div class="sheet-head"><span style="width:44px"></span><h3 style="text-align:center">' + (RF.editId ? 'Düzenli borcu düzenle' : 'Düzenli borç') + '</h3>' +
      '<button class="icon-btn" data-r="close" aria-label="Kapat">' + I.close + '</button></div>' +
      '<div class="sheet-body">' + body + '</div><div class="sheet-foot"><button class="btn primary" data-r="save" data-test="duzenli-kaydet">' + I.check + (RF.editId ? 'Kaydet' : 'Ekle') + '</button></div>';
    el.style.display = 'flex'; el.style.flexDirection = 'column'; el.style.height = '100%'; el.style.minHeight = '0';
  }
  function readRecurForm() { $$('#rform [data-rk]').forEach(function (inp) { RF[inp.getAttribute('data-rk')] = inp.value; }); }
  function onRecurClick(btn) {
    var a = btn.getAttribute('data-r');
    if (!RF) return;
    if (a === 'close') { closeSheet(); RF = null; return; }
    readRecurForm();
    if (a === 'cur') RF.cur = btn.getAttribute('data-v') === 'USD' ? 'USD' : 'TRY';
    else if (a === 'varies') RF.varies = btn.getAttribute('data-v') === '1';
    else if (a === 'save') { if (saveRecur()) return; }
    drawRecurForm();
    var bad = $('#rform .input.bad'); if (bad) bad.focus();
  }
  function saveRecur() {
    var e = {}, amt = L.parseAmount(RF.amount);
    if (!String(RF.name).trim()) e.name = 'Bir ad yaz.';
    if (!RF.varies && !(amt > 0)) e.amount = 'Her ay ödediğin tutarı yaz.';
    if (!RF.varies && amt > 100000000) e.amount = 'Bu tutar çok büyük.';
    if (!(+RF.day >= 1 && +RF.day <= 31)) e.day = 'Gün seç.';
    if (!L.isDate(RF.start) || RF.start < '1950-01-01' || RF.start > '2100-12-31') e.start = 'Bir tarih seç.';
    RF.errors = e;
    if (Object.keys(e).length) return false;
    var t = today(), arr = S.recurring().slice(), old = RF.editId ? findIn(arr, RF.editId) : null;
    var x = L.makeRecur({ id: old ? old.id : S.uid('f'), name: RF.name, type: 'fatura', amount: amt, varies: RF.varies, cur: RF.cur, day: +RF.day, start: RF.start,
      paused: old ? old.paused : false, createdAt: old ? old.createdAt : new Date().toISOString(), note: old && old.note }, t, old);
    if (old) arr = arr.map(function (y) { return y.id === old.id ? x : y; }); else arr.push(x);
    S.setRecurring(arr);
    RF = null;
    closeSheet();
    var added = runRecur(true);
    recurDay = today();
    render();
    toast(old ? 'Değişiklikler kaydedildi.' : '<b>' + esc(x.name) + '</b> eklendi.' + (added ? ' Bu ayın borcu listende.' : ' İlk borç ' + esc(L.fmtDayMonth(x.next)) + ' için eklenecek.'));
    return true;
  }

  function debtCard(d, t) {
    var p = L.progressOf(d), st = L.status(d, t);
    var right = d.done
      ? '<span class="done-badge">' + 'Bitti' + '</span>'
      : '<div class="when ' + whenCls(st) + '" style="font-size:13px;font-weight:700;' + (st.overdue ? 'color:var(--danger)' : '') + '">' + esc(st.label) + '</div>';
    var foot = d.plan === 'taksit' ? d.paidCount + '/' + d.count + ' taksit ödendi' : pct(p) + ' ödendi';
    var bas = L.startOf(d);
    return '<button class="card debt-card" data-action="detail" data-id="' + d.id + '">' +
      '<div class="head">' + avatar(d, !d.done && st.overdue) + '<div class="mid"><div class="t">' + esc(d.name) + '</div><div class="s">' + (d.recurId ? '<span class="rtag first" data-test="duzenli-etiket">Düzenli</span> ' + esc(L.AYLAR[+d.recurMonth.slice(5, 7) - 1] + ' ' + d.recurMonth.slice(0, 4)) : esc(TYPES[typeOf(d)].label) + ' · ' + esc(PLANS[d.plan])) + '</div>' +
      (bas ? '<div class="s since" data-test="kart-baslangic">Başlangıç: ' + esc(L.fmtFull(bas)) + '</div>' : '') + '</div>' + right + '</div>' +
      '<div class="figs"><div><div class="k">Kalan</div><div class="v">' + (d.amtPending ? '<span class="pend">Tutar bekleniyor</span>' : money(d.balance)) + '</div>' + origNote(d) + '</div>' +
      '<div class="r"><div class="k">Toplam</div><div class="v num">' + (d.amtPending ? '—' : esc(fmtV(d.total))) + '</div></div></div>' +
      '<div class="bar"><i style="width:' + Math.round(p * 100) + '%"></i></div>' +
      '<div class="foot"><span>' + esc(foot) + '</span><span>' + (d.done ? (d.doneAt ? esc(L.fmtDate(d.doneAt)) : '') : 'Sıradaki: ' + esc(L.fmtDayMonth(d.nextDue))) + '</span></div>' +
      '</button>';
  }

  /* ---------- Ayarlar ---------- */
  function viewSettings() {
    var s = S.settings();
    var th = s.theme || 'sistem';
    var out = '<header class="topbar"><div><div class="eyebrow">Tercihlerin</div><h1>Ayarlar</h1></div></header>';
    out += '<div class="group-title">Görünüm</div><section class="card set" style="padding-top:12px;padding-bottom:2px"><div class="seg" data-test="tema">' +
      ['acik', 'koyu', 'sistem'].map(function (k) { return '<button data-action="theme" data-v="' + k + '" class="' + (th === k ? 'on' : '') + '">' + { acik: 'Açık', koyu: 'Koyu', sistem: 'Telefona göre' }[k] + '</button>'; }).join('') +
      '</div></section>';

    var cashPay = s.cashPay !== false;
    out += '<div class="group-title">Para</div><section class="card set" data-test="ayar-para">' +
      '<button class="r" data-action="toggle-cashpay" role="switch" aria-checked="' + cashPay + '" data-test="kasadan-dus"><span class="ic">' + I.lira + '</span><span class="mid">Borç ödeyince kasadan düş<small>' +
      (cashPay ? 'Açık: "Ödendi" deyince tutar kasandan düşer.' : 'Kapalı: borç ödemeleri kasanı değiştirmez.') + '</small></span><span class="switch' + (cashPay ? ' on' : '') + '"></span></button>' +
      '<button class="r" data-action="go-para" data-seg="beklenen"><span class="ic">' + I.gelir + '</span><span class="mid">Gelirlerim ve planlarım<small>Maaş, gelecek paralar, yapacağın harcamalar</small></span>' + I.chev + '</button>' +
      '<button class="r" data-action="go-para" data-seg="hareket"><span class="ic">' + I.cal + '</span><span class="mid">Hareketler<small>Bütün gelir, harcama ve ödemeler</small></span>' + I.chev + '</button>' +
      '</section>';

    var f = fxNow(), vc = viewCur();
    out += '<div class="group-title">Para birimi</div><section class="card set" data-test="ayar-birim">' +
      '<div class="r"><span class="ic">' + I.lira + '</span><span class="mid">Tutarları göster<small>' + (vc === 'USD' ? 'Dolar: TL borçlar, gelirler ve kasa dolara çevrilir.' : 'TL: dolar borçlar ve gelirler TL\'ye çevrilir.') + '</small></span>' +
      '<div class="seg mini">' + [['TRY', '₺ TL'], ['USD', '$ Dolar']].map(function (x) { return '<button data-action="view-cur" data-v="' + x[0] + '" class="' + (vc === x[0] ? 'on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div></div>' +
      '<button class="r" data-action="fx-open" data-test="kur-ayar"><span class="ic">' + I.cal + '</span><span class="mid">Dolar kuru<small>' + esc(f ? rateText(f) : 'Henüz alınmadı') + '</small></span>' + I.chev + '</button>' +
      '</section>';

    out += '<div class="group-title">Borç sırası</div><section class="card set" data-test="sira-ayar">' +
      '<div class="r"><span class="ic">' + I.flag + '</span><span class="mid">Önerilen sıralama<small>' + SIRA_NOT + '</small></span></div></section>';

    var ys = yedekStatus();
    out += '<div class="group-title">Yedek</div><section class="card set" data-test="ayar-yedek">' +
      '<button class="r" data-action="yedek-open" data-test="oto-yedek"><span class="ic' + (ys.kind === 'err' ? ' danger' : '') + '">' + I.shield + '</span><span class="mid">Otomatik yedek<small class="ys-' + ys.kind + '" data-test="yedek-durum">' + esc(ys.text) + '</small></span>' + I.chev + '</button>' +
      '<button class="r" data-action="yedek-restore" data-test="yedekten-yukle"><span class="ic">' + I.restore + '</span><span class="mid">Yedekten geri yükle<small>Tarih seç, o günkü verilerin geri gelsin</small></span>' + I.chev + '</button>' +
      '<button class="r" data-action="backup"><span class="ic">' + I.save + '</span><span class="mid">Dosyaya kaydet<small>İstersen verilerini dosya olarak da sakla</small></span>' + I.chev + '</button>' +
      '<button class="r" data-action="restore"><span class="ic">' + I.restore + '</span><span class="mid">Dosyadan geri yükle</span>' + I.chev + '</button>' +
      '</section><p class="set-desc">Verilerin değiştikçe şifrelenip kendiliğinden yedeklenir, senin bir şey yapman gerekmez. Yedeği yalnız kurtarma kodun açar; kodu Otomatik yedek bölümünden görüp bir yere kaydet.</p>';

    out += '<div class="group-title">Genel</div><section class="card set">' +
      '<div class="r"><span class="ic">' + I.bell + '</span><span class="mid">Hatırlatma<small>Uygulamayı açınca üstte uyarı görürsün; destekleniyorsa simgede kırmızı sayı çıkar.</small></span></div>' +
      '</section>';

    out += '<div class="group-title">Veriler</div><section class="card set">' +
      (hasSample()
        ? '<button class="r" data-action="clear-sample"><span class="ic">' + I.spark + '</span><span class="mid">Örnek verileri temizle</span>' + I.chev + '</button>'
        : '<button class="r" data-action="sample"><span class="ic">' + I.spark + '</span><span class="mid">Örnek verilerle dene<small>Hazır borç, maaş ve harcamalar ekler. "Temizle" ile hepsi gider, senin verilerin kalır.</small></span>' + I.chev + '</button>') +
      '<button class="r danger" data-action="wipe"><span class="ic danger">' + I.trash + '</span><span class="mid">Tüm veriyi sil</span></button>' +
      '</section>';
    out += '<p class="foot-note"><span data-action="version-tap" data-test="surum" style="display:inline-block;padding:12px 10px;margin:-12px -10px">Borç Takip · sürüm ' + VERSION + '</span><br>Hesap yok. Verilerin telefonunda durur; yedeği şifreli gider, kimse okuyamaz.</p>';
    return out;
  }

  /* ---------- Alt sayfa ---------- */
  var sheetOpen = null;
  function openSheet(html, opts) {
    closeSheet(true);
    opts = opts || {};
    var root = $('#sheet-root');
    var wrap = document.createElement('div');
    wrap.className = 'sheet-wrap';
    wrap.innerHTML = '<div class="sheet-back"></div><div class="sheet' + (opts.full ? ' full' : '') + '" role="dialog" aria-modal="true">' + html + '</div>';
    root.appendChild(wrap);
    if (!opts.noBackdropClose) $('.sheet-back', wrap).addEventListener('click', function () { closeSheet(); });
    sheetOpen = wrap;
    document.body.style.overflow = 'hidden';
    return wrap;
  }
  function closeSheet(instant) {
    var w = sheetOpen;
    if (!w) return;
    sheetOpen = null;
    document.body.style.overflow = '';
    // Sayfa açıkken gece yarısı geçtiyse arkadaki ekran yeni güne göre yenilensin
    if (drawnDay && drawnDay !== today()) setTimeout(function () { if (!sheetOpen && drawnDay !== today()) render(); }, 0);
    if (instant) { w.parentNode && w.parentNode.removeChild(w); return; }
    $('.sheet', w).classList.add('closing');
    $('.sheet-back', w).classList.add('closing');
    setTimeout(function () { w.parentNode && w.parentNode.removeChild(w); }, 200);
  }

  /* ---------- Detay ---------- */
  function openDetail(id) {
    var d = vdebt(id);   // görüntü biriminde kopya; ödeme ve düzenleme asıl kayıt üzerinden yapılır
    if (!d) return;
    var t = today(), st = L.status(d, t), p = L.progressOf(d);
    var rows = [];
    if (!d.done) {
      rows.push(['Sıradaki ödeme', esc(L.fmtDate(d.nextDue)) + ' · <span class="' + (st.overdue ? 'danger-text' : '') + '">' + esc(st.label) + '</span>']);
      if (!d.amtPending) rows.push([d.plan === 'tek' ? 'Ödenecek tutar' : 'Bu dönem ödenecek', esc(fmtV(st.due))]);
    }
    if (!d.amtPending) rows.push(['Toplam borç', esc(fmtV(d.total))]);
    var bas = L.startOf(d);
    if (bas) rows.push(['Başlangıç', '<time data-test="baslangic" datetime="' + esc(bas) + '">' + esc(L.fmtFull(bas)) + '</time>']);
    if (d.recurId && /^\d{4}-\d{2}$/.test(d.recurMonth)) { var rt = findIn(S.recurring(), d.recurId); rows.push(['Düzenli borç', rt ? '<button class="link-btn kv-link" data-action="recur-open" data-id="' + esc(rt.id) + '" data-test="detay-duzenli">' + esc(L.AYLAR[+d.recurMonth.slice(5, 7) - 1] + ' ' + d.recurMonth.slice(0, 4)) + ' · aç ›</button>' : esc(L.AYLAR[+d.recurMonth.slice(5, 7) - 1] + ' ' + d.recurMonth.slice(0, 4))]); }
    if (d.converted || d.origCur === 'USD') rows.push(['Para birimi', d.origCur === 'USD' ? 'Dolar ($)' : 'TL (₺)']);
    if (d.converted) rows.push(['Asıl tutar', esc(L.fmtMoney(d.orig.balance, false, d.origCur)) + ' kalan · ' + esc(L.fmtMoney(d.orig.total, false, d.origCur)) + ' toplam']);
    if (d.converted) rows.push(['Kur', esc(rateText())]);
    if (d.plan === 'taksit') rows.push(['Taksit', esc(fmtV(d.amount)) + ' × ' + d.count]);
    if (d.plan === 'aylik') rows.push(['Aylık ödeme', esc(fmtV(d.amount))]);
    if (d.plan !== 'tek') rows.push(['Ödeme günü', 'Her ayın ' + d.day + "'" + suffix(d.day)]);
    if (d.rate != null) rows.push(['Faiz oranı', '%' + String(d.rate).replace('.', ',')]);
    if (!d.done && !d.recurId) { var pd = L.payoffDate(d); if (pd) rows.push(['Tahmini bitiş', esc(L.fmtMonthYear(pd))]); }
    if (d.done && d.doneAt) rows.push(['Bittiği gün', esc(L.fmtDate(d.doneAt))]);

    var pays = (d.payments || []).slice().reverse();
    var hist = pays.length ? '<div class="group-title" style="margin-left:4px">Ödemeler</div><section class="card kv">' + pays.slice(0, 30).map(function (x, i) {
      return '<div class="r"><span>' + esc(L.fmtDate(x.date)) + '</span><span class="hist-amt"><b>' + esc(fmtV(x.amount)) + '</b><small>' + (x.kind === 'kismi' ? 'Kısmi ödeme' : 'Ödendi') + (x.cash ? ' · kasadan' : '') + '</small></span>' +
        (i === 0 ? '<button class="undo" data-action="undo" data-id="' + d.id + '">Geri al</button>' : '') + '</div>';
    }).join('') + '</section>' : '';

    var html = '<div class="grab"></div><div class="sheet-head"><h3>' + esc(d.name) + '</h3><button class="icon-btn" data-action="close" aria-label="Kapat">' + I.close + '</button></div>' +
      '<div class="sheet-body" data-test="detay">' +
      '<div class="detail-top">' + avatar(d, !d.done && st.overdue) +
      (d.recurId ? '<div class="rtag-line"><span class="rtag">Düzenli</span></div>' : '') +
      '<div class="k">' + (d.done ? 'Bu borç bitti' : d.amtPending ? 'Bu ayın tutarı' : 'Kalan borç') + '</div><div class="big">' + (d.amtPending ? '<span class="pend-big">Bekleniyor</span>' : money(d.balance)) + '</div>' + origNote(d) +
      (d.amtPending ? '<div class="pct">Fatura gelince tutarını gir; o zaman ödenecek borca döner.</div></div>' :
      '<div class="bar"><i style="width:' + Math.round(p * 100) + '%"></i></div>' +
      '<div class="pct">' + (d.plan === 'taksit' ? d.count + ' taksitten ' + d.paidCount + "'" + suffix(d.paidCount) + ' ödendi · ' : '') + pct(p) + '</div></div>') +
      (d.amtPending ? '<div class="btn-row" style="margin-bottom:16px"><button class="btn primary" data-action="recur-amount" data-id="' + d.id + '" data-test="tutar-gir">' + I.edit + 'Bu ayın tutarını gir</button></div>' : '') +
      (!d.done && !d.amtPending ? '<div class="btn-row" style="margin-bottom:16px"><button class="btn primary" data-action="pay" data-id="' + d.id + '">' + I.check + 'Ödendi</button><button class="btn soft" data-action="partial" data-id="' + d.id + '" style="flex:0 0 40%">Başka tutar</button></div>' : '') +
      '<section class="card kv">' + rows.map(function (r) { return '<div class="r"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>'; }).join('') + '</section>' +
      (!d.done ? '<button class="btn soft resched-btn" data-action="resched" data-id="' + d.id + '" data-test="tarih-degistir">' + I.cal + 'Ek süre / yeni tarih</button>' : '') +
      (d.note ? '<section class="card note-box">' + esc(d.note) + '</section>' : '') +
      dateHist(d) +
      hist +
      '<div class="btn-row" style="margin-top:6px"><button class="btn plain" data-action="edit" data-id="' + d.id + '">' + I.edit + 'Düzenle</button><button class="btn danger" data-action="delete" data-id="' + d.id + '">' + I.trash + 'Sil</button></div>' +
      '<div style="height:calc(var(--sab) + 6px)"></div></div>';
    openSheet(html);
  }

  /* ---------- Ek süre / yeni ödeme tarihi ---------- */
  function dateHist(d) {
    var ch = (d.dateChanges || []).slice().reverse();
    if (!ch.length) return '';
    var canUndo = L.canUndoReschedule(d);
    return '<div class="group-title" style="margin-left:4px">Tarih değişiklikleri</div><section class="card kv" data-test="tarih-gecmisi">' + ch.slice(0, 20).map(function (x, i) {
      return '<div class="r"><span class="dc-txt"><span class="dc-main">Eski tarih: <b>' + esc(L.fmtDayMonth(x.from)) + '</b>, yeni: <b>' + esc(L.fmtDayMonth(x.to)) + '</b></span>' +
        '<small>' + esc(L.fmtDate(x.at)) + (x.note ? ' · ' + esc(x.note) : '') + '</small></span>' +
        (i === 0 && canUndo ? '<button class="undo" data-action="resched-undo" data-id="' + d.id + '">Geri al</button>' : '') + '</div>';
    }).join('') + '</section>';
  }
  function rescheduleDialog(id) {
    var d = S.find(id);
    if (!d || d.done) return;
    var w = document.createElement('div');
    w.className = 'dialog-wrap';
    w.innerHTML = '<div class="sheet-back"></div><div class="dialog" role="alertdialog" data-test="ek-sure"><h3>Yeni ödeme tarihi</h3>' +
      '<p>' + esc(d.name) + ' · şu an <b>' + esc(L.fmtDayMonth(d.nextDue)) + '</b></p>' +
      '<label class="dlg-lbl" for="dlg-date">Yeni tarih</label><input class="input" type="date" id="dlg-date" value="' + esc(d.nextDue) + '">' +
      '<label class="dlg-lbl" for="dlg-note">Neden? <small>(isteğe bağlı)</small></label><input class="input" id="dlg-note" maxlength="80" autocomplete="off" placeholder="Örn. Ali ek süre verdi">' +
      '<div class="err hidden" id="dlg-err" style="margin:8px 0 0;color:var(--danger);font-size:13px;font-weight:600"></div>' +
      '<button class="btn primary" data-k="ok" style="margin-top:14px">Kaydet</button><button class="btn plain" data-k="cancel">Vazgeç</button></div>';
    document.body.appendChild(w);
    function close() { w.parentNode && w.parentNode.removeChild(w); }
    $('.sheet-back', w).addEventListener('click', close);
    $('[data-k="cancel"]', w).addEventListener('click', close);
    $('[data-k="ok"]', w).addEventListener('click', function () {
      var v = $('#dlg-date', w).value, note = $('#dlg-note', w).value;
      var err = !L.isDate(v) ? 'Bir tarih seç.' : v === d.nextDue ? 'Bu zaten şu anki tarih. Başka bir gün seç.' : '';
      if (err) { var e = $('#dlg-err', w); e.textContent = err; e.classList.remove('hidden'); return; }
      close();
      var nd = L.reschedule(d, v, note, today(), S.uid('e'));
      S.upsert(nd);
      closeSheet(true); render(); openDetail(id);
      toast('Yeni tarih: <b>' + esc(L.fmtDayMonth(v)) + '</b> · ' + esc(nd.name), 'Geri al', function () { rescheduleUndo(id); });
    });
    setTimeout(function () { var i = $('#dlg-date', w); if (i) i.focus(); }, 60);
    return w;
  }
  function rescheduleUndo(id) {
    var d = S.find(id);
    if (!d || !L.canUndoReschedule(d)) return;
    S.upsert(L.undoReschedule(d));
    var wasOpen = !!sheetOpen;
    closeSheet(true); render();
    if (wasOpen) openDetail(id);
    toast('Tarih değişikliği geri alındı.');
  }

  /* ---------- Ödeme ---------- */
  function pay(id, amount, cashOpt) {
    var d = S.find(id);
    if (!d || d.done) return;
    // Kasadan düş: varsayılan Ayarlar'daki seçim (başta açık); "Başka tutar" penceresinde ayrıca seçilebilir
    var cash = cashOpt == null ? S.settings().cashPay !== false : !!cashOpt;
    var extra = { cash: cash, t: Date.now() };
    if (L.curOf(d) === 'USD') {
      // Dolar ödemede o anki kur ve TL karşılığı saklanır: kasa sonradan kur değişse de doğru kalır
      var r = rate(), amt = amount == null ? L.dueAmount(d) : L.round2(+amount);
      if (!r) { needRate(function () { pay(id, amount, cashOpt); }); return; }
      extra.rate = r; extra.tlK = L.toK(L.convert(amt, 'USD', 'TRY', r));
    }
    var nd = L.applyPayment(d, amount, today(), S.uid('p'), extra);
    var paid = nd.payments[nd.payments.length - 1];
    if (!paid || nd.payments.length === (d.payments || []).length) return;
    var saved = S.upsert(nd);
    var wasOpen = !!sheetOpen;
    closeSheet(true);
    render();
    if (!saved) return;   // kaydedilemedi: bildirimi S.onFail gösterir, "ödendi" denmez
    if (nd.done && nd.recurId) {
      // Düzenli fatura her ay gelir: kutlama ve final yok, sade bildirim
      toast('<b>' + esc(nd.name) + '</b> · ' + esc(planText(nd).replace('Düzenli · ', '')) + ' ödendi' + (paid.cash ? ', kasadan düştü' : '') + '.', 'Geri al', function () { undo(id); });
    } else if (nd.done) {
      celebrate();
      toast('Tebrikler! <b>' + esc(nd.name) + '</b> bitti.', 'Geri al', function () { undo(id); });
      if (L.isDebtFree(debts())) setTimeout(function () { Final.show(); }, 900);
    } else {
      toast('<b>' + esc(fmtO(paid.amount, nd)) + '</b> ödendi · ' + esc(nd.name) + (paid.cash ? ' · kasadan ' + (paid.tlK != null ? esc(kshortTL(paid.tlK)) + ' ' : '') + 'düştü' : ''), 'Geri al', function () { undo(id); });
    }
    if (wasOpen && !nd.done) { /* detay kapandı; liste güncel */ }
  }
  function undo(id) {
    var d = S.find(id);
    if (!d || !d.payments || !d.payments.length) return;
    S.upsert(L.undoLast(d));
    var wasOpen = !!sheetOpen;
    closeSheet(true);
    render();
    if (wasOpen) openDetail(id);
    toast('Son ödeme geri alındı.');
  }
  function partial(id) {
    var d = S.find(id);
    if (!d) return;
    var due = L.dueAmount(d);
    dialog({
      title: 'Ne kadar ödedin?',
      text: esc(d.name) + ' · bu dönem ' + esc(fmtO(due, d)) + (L.curOf(d) === 'USD' ? '<br><small>Dolar olarak yaz.</small>' : ''),
      input: { ph: plainMoney(due), cur: L.curOf(d) },
      check: { label: 'Kasadan düş', on: S.settings().cashPay !== false },
      ok: 'Kaydet', cancel: 'Vazgeç',
      onOk: function (val, cash) {
        var r = L.readMoney(val);
        if (r.err) return r.err;
        var n = r.k / 100;
        if (r.k > L.toK(d.balance)) return 'Kalan borçtan (' + fmtO(d.balance, d) + ') fazla olamaz.';
        pay(id, n, cash);
        return true;
      }
    });
  }

  /* ---------- Diyalog ve bildirim ---------- */
  function dialog(o) {
    var w = document.createElement('div');
    w.className = 'dialog-wrap';
    w.innerHTML = '<div class="sheet-back"></div><div class="dialog" role="alertdialog"' + (o.test ? ' data-test="' + o.test + '"' : '') + '><h3>' + o.title + '</h3>' + (o.text ? '<p>' + o.text + '</p>' : '') +
      (o.input ? '<div class="money-in' + (o.input.cur === 'USD' ? ' usd' : '') + '"><input class="input" id="dlg-in" inputmode="decimal" autocomplete="off"' + (o.input.kmoney ? ' data-kmoney="1"' : '') + ' placeholder="' + esc(o.input.ph || '') + '"></div><div class="err hidden" id="dlg-err" style="margin:-6px 0 12px;color:var(--danger);font-size:13px;font-weight:600"></div>' : '') +
      (o.check ? '<label class="dlg-check"><input type="checkbox" id="dlg-chk"' + (o.check.on ? ' checked' : '') + '><span>' + o.check.label + '</span></label>' : '') +
      '<button class="btn ' + (o.danger ? 'solid-danger' : 'primary') + '" data-k="ok">' + o.ok + '</button>' +
      (o.info ? '' : '<button class="btn plain" data-k="cancel">' + (o.cancel || 'Vazgeç') + '</button>') + '</div>';
    document.body.appendChild(w);
    function close() { w.parentNode && w.parentNode.removeChild(w); }
    $('.sheet-back', w).addEventListener('click', close);
    if (!o.info) $('[data-k="cancel"]', w).addEventListener('click', close);
    $('[data-k="ok"]', w).addEventListener('click', function () {
      var inp = $('#dlg-in', w);
      var chk = $('#dlg-chk', w);
      var r = o.onOk ? o.onOk(inp ? inp.value : null, chk ? chk.checked : null) : true;
      if (typeof r === 'string') { var e = $('#dlg-err', w); e.textContent = r; e.classList.remove('hidden'); if (inp) inp.classList.add('bad'); return; }
      close();
    });
    var inp = $('#dlg-in', w);
    if (inp) {
      setTimeout(function () { inp.focus(); }, 60);
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') $('[data-k="ok"]', w).click(); });
    }
    return w;
  }

  S.onFail = function () {
    setTimeout(function () { toast('<b>Kaydedilemedi.</b> Telefonunda yer aç, sonra tekrar dene.', '', null, 6000); }, 0);
  };
  var toastTimer = null;
  function toast(html, act, fn, ms) {
    var root = $('#toast-root');
    root.innerHTML = '';
    clearTimeout(toastTimer);
    var el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = '<div class="txt">' + html + '</div>' + (act ? '<button>' + act + '</button>' : '');
    root.appendChild(el);
    if (act) $('button', el).addEventListener('click', function () { root.innerHTML = ''; fn(); });
    toastTimer = setTimeout(function () { el.classList.add('out'); setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220); }, ms || (act ? 6000 : 2600));
  }

  function celebrate() {
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var c = document.createElement('div');
    c.className = 'celebrate';
    var colors = ['#0FA391', '#2BC4AE', '#F2C46B', '#7FD8C9', '#0B7D85'];
    var h = '';
    for (var i = 0; i < 36; i++) {
      h += '<i style="left:' + Math.round(Math.random() * 100) + '%;background:' + colors[i % colors.length] + ';-webkit-animation-delay:' + (Math.random() * .5).toFixed(2) + 's;animation-delay:' + (Math.random() * .5).toFixed(2) + 's"></i>';
    }
    c.innerHTML = h;
    document.body.appendChild(c);
    setTimeout(function () { c.parentNode && c.parentNode.removeChild(c); }, 2400);
  }

  /* ---------- Ekleme / düzenleme formu ---------- */
  var F = null;
  function openForm(existing) {
    var t = today();
    if (existing) {
      F = {
        editId: existing.id, step: 2, type: typeOf(existing), name: existing.name, total: plainMoney(existing.total),
        balance: plainMoney(existing.balance), rate: existing.rate == null ? '' : String(existing.rate).replace('.', ','), note: existing.note || '',
        plan: existing.plan, amount: existing.amount ? plainMoney(existing.amount) : '', count: existing.count || '', paidCount: existing.paidCount || 0,
        day: existing.day || '', dueDate: existing.plan === 'tek' ? existing.nextDue : '', nextDue: existing.plan !== 'tek' ? existing.nextDue : '',
        more2: !!(existing.rate != null || existing.note), more3: false, errors: {},
        cur: L.curOf(existing), curLocked: !!(existing.payments && existing.payments.length)
      };
      F.start = L.startOf(existing) || t; F.start0 = F.start; F.nextDue0 = F.nextDue; F.balance0 = F.balance;
      F.pend = !!existing.amtPending; F.wasDone = !!existing.done;
      if (F.pend && !(existing.total > 0)) { F.total = ''; F.balance = F.balance0 = ''; }
      F.autoPaid = false; F.hasPays = !!(existing.payments && existing.payments.length); F.startTouched = true;
    } else {
      F = { step: 1, type: '', name: '', total: '', balance: '', rate: '', note: '', plan: '', amount: '', count: '', paidCount: '', day: '', dueDate: '', nextDue: '', more2: false, more3: false, errors: {}, cur: 'TRY', curLocked: false };
      F.start = t; F.start0 = ''; F.nextDue0 = ''; F.autoPaid = true; F.hasPays = false; F.startTouched = false;
    }
    var w = openSheet('<div id="form"></div>', { full: true, noBackdropClose: true });
    w.querySelector('.sheet').setAttribute('data-test', 'form');
    drawForm();
    void t;
  }

  function fieldMoney(key, label, opts) {
    opts = opts || {};
    var e = F.errors[key];
    return '<div class="field"><label for="f-' + key + '">' + label + '</label><div class="money-in' + (opts.big ? ' big' : '') + (F.cur === 'USD' ? ' usd' : '') + '">' +
      '<input class="input' + (e ? ' bad' : '') + '" id="f-' + key + '" data-k="' + key + '" data-money="1" inputmode="decimal" autocomplete="off" placeholder="' + esc(opts.ph || '0') + '" value="' + esc(F[key]) + '"></div>' +
      (e ? '<div class="err">' + e + '</div>' : opts.hint ? '<div class="hint">' + opts.hint + '</div>' : '') + '</div>';
  }
  function fieldText(key, label, opts) {
    opts = opts || {};
    var e = F.errors[key];
    var attrs = 'class="input' + (e ? ' bad' : '') + '" id="f-' + key + '" data-k="' + key + '" placeholder="' + esc(opts.ph || '') + '"';
    var inp = opts.area ? '<textarea ' + attrs + '>' + esc(F[key]) + '</textarea>'
      : '<input ' + attrs + ' type="' + (opts.type || 'text') + '"' + (opts.mode ? ' inputmode="' + opts.mode + '"' : '') + (opts.mode === 'numeric' ? ' pattern="[0-9]*"' : '') + ' autocomplete="off" value="' + esc(F[key]) + '">';
    return '<div class="field"><label for="f-' + key + '">' + label + '</label>' + inp + (e ? '<div class="err">' + e + '</div>' : opts.hint ? '<div class="hint">' + opts.hint + '</div>' : '') + '</div>';
  }
  function fieldDay() {
    var e = F.errors.day, o = '<option value="">Gün seç</option>';
    for (var i = 1; i <= 31; i++) o += '<option value="' + i + '"' + (+F.day === i ? ' selected' : '') + '>Her ayın ' + i + "'" + suffix(i) + '</option>';
    return '<div class="field"><label for="f-day">Ödeme günü</label><select class="input' + (e ? ' bad' : '') + '" id="f-day" data-k="day">' + o + '</select>' + (e ? '<div class="err">' + e + '</div>' : '') + '</div>';
  }

  function drawForm() {
    var el = $('#form');
    if (!el) return;
    var editing = !!F.editId;
    var steps = '<div class="steps">' + [1, 2, 3].map(function (i) { return '<i class="' + (i <= F.step ? 'on' : '') + '"></i>'; }).join('') + '</div>';
    var head = '<div class="sheet-head">' +
      (F.step > 1 ? '<button class="icon-btn" data-f="back" aria-label="Geri">' + I.back + '</button>' : '<span style="width:44px"></span>') +
      '<h3 style="text-align:center">' + (editing ? 'Borcu düzenle' : 'Yeni borç') + '</h3>' +
      '<button class="icon-btn" data-f="close" aria-label="Kapat">' + I.close + '</button></div>';
    var body = '', foot = '';
    if (F.step === 1) {
      body = '<div class="step-title">Ne tür bir borç?</div><p class="step-sub">Birini seç, gerisini birlikte dolduralım.</p><div class="tiles">' +
        Object.keys(TYPES).map(function (k) {
          return '<div class="tile-w"><button class="tile' + (F.type === k ? ' on' : '') + '" data-f="type" data-v="' + k + '"><div class="avatar">' + I[k] + '</div><div><b>' + TYPES[k].label + '</b><small>' + TYPES[k].hint + '</small></div></button></div>';
        }).join('') + '</div>';
    } else if (F.step === 2) {
      body = '<div class="step-title">Borcun adı ve tutarı</div><p class="step-sub">' + esc(TYPES[F.type].label) + '</p>' +
        fieldText('name', 'Borcun adı', { ph: TYPES[F.type].ph }) +
        curField() +
        fieldMoney('total', 'Toplam borç', { big: true, ph: '0', hint: F.type === 'kart' ? 'Kartın güncel toplam borcu' : 'Başta aldığın / borçlandığın toplam tutar' }) +
        '<div id="f-conv">' + convHint() + '</div>' +
        fieldText('start', 'Başlangıç tarihi', { type: 'date', hint: 'Borcun başladığı gün. Geçmiş bir gün de seçebilirsin.' }) +
        '<button class="more-btn' + (F.more2 ? ' open' : '') + '" data-f="more2">' + I.down + (F.more2 ? 'Daha az' : 'Daha fazla') + '</button>' +
        (F.more2 ? fieldMoney('balance', 'Şu an kalan borç', { ph: 'Boş bırakabilirsin', hint: 'Bir kısmını ödediysen kalanı yaz. Boş kalırsa hesaplanır.' }) +
          fieldText('rate', 'Faiz oranı (%)', { mode: 'decimal', ph: 'Örn. 3,5' }) +
          fieldText('note', 'Not', { area: true, ph: 'İstersen kısa bir not' }) : '');
      foot = '<button class="btn primary" data-f="next">Devam</button>';
    } else {
      var planSeg = '<div class="seg wide">' + Object.keys(PLANS).map(function (k) { return '<button data-f="plan" data-v="' + k + '" class="' + (F.plan === k ? 'on' : '') + '">' + PLANS[k] + '</button>'; }).join('') + '</div>';
      body = '<div class="step-title">Nasıl ödüyorsun?</div><p class="step-sub">' + esc(F.name) + ' · ' + esc(L.fmtMoney(L.parseAmount(F.total) || 0, false, F.cur)) + '</p>' + planSeg;
      if (F.plan === 'taksit') {
        body += '<div class="two">' + fieldMoney('amount', 'Taksit tutarı', { ph: suggestAmount() }) + fieldText('count', 'Taksit sayısı', { mode: 'numeric', ph: 'Örn. 12' }) + '</div>' +
          '<div class="two">' + fieldText('paidCount', 'Kaçı ödendi?', { mode: 'numeric', ph: '0' }) + fieldDay() + '</div>';
      } else if (F.plan === 'aylik') {
        body += fieldMoney('amount', 'Her ay ne kadar ödüyorsun?', { ph: 'Örn. 2.000', hint: 'Kart için ödemeyi düşündüğün tutar (asgari ya da daha fazlası)' }) + fieldDay();
      } else {
        body += fieldText('dueDate', 'Son ödeme tarihi', { type: 'date' });
      }
      var calc = planCalc();
      if (calc) body += '<div class="calc" id="calc">' + calc + '</div>';
      if (F.plan !== 'tek') {
        body += '<button class="more-btn' + (F.more3 ? ' open' : '') + '" data-f="more3">' + I.down + (F.more3 ? 'Daha az' : 'Daha fazla') + '</button>' +
          (F.more3 ? fieldText('nextDue', 'Sıradaki ödeme tarihi', { type: 'date', hint: 'Bu ayki ödemeyi kaçırdıysan geçmiş tarihi seç; gecikmiş olarak görünür.' }) : '');
      }
      foot = '<button class="btn primary" data-f="save">' + I.check + (editing ? 'Kaydet' : 'Borcu ekle') + '</button>';
    }
    el.innerHTML = '<div class="grab"></div>' + head + steps + '<div class="sheet-body">' + body + '</div>' + (foot ? '<div class="sheet-foot">' + foot + '</div>' : '<div style="height:calc(var(--sab) + 10px)"></div>');
    el.style.display = 'flex'; el.style.flexDirection = 'column'; el.style.height = '100%'; el.style.minHeight = '0';
  }

  /* Girişte para birimi: sade iki düğme. Ödemesi olan borçta değiştirilemez (geçmiş ödemeler o birimde). */
  function curField() {
    if (F.curLocked) return '<div class="cur-fixed" data-test="birim-sabit">Para birimi: <b>' + (F.cur === 'USD' ? 'Dolar ($)' : 'TL (₺)') + '</b></div>';
    return '<div class="field"><label>Para birimi</label><div class="seg wide cur-seg" data-test="borc-birim">' +
      '<button data-f="cur" data-v="TRY" class="' + (F.cur !== 'USD' ? 'on' : '') + '">₺ TL</button>' +
      '<button data-f="cur" data-v="USD" class="' + (F.cur === 'USD' ? 'on' : '') + '">$ Dolar</button></div></div>';
  }
  function convHint() {
    if (F.cur !== 'USD') return '';
    var r = rate(), tot = L.parseAmount(F.total);
    if (!r) return '<div class="hint conv">Kur henüz yok. Kaydederken kuru alacağız; internet yoksa elle yazarsın.</div>';
    return '<div class="hint conv" data-test="cevrim">' + (tot > 0 ? '≈ ' + esc(L.fmtMoney(L.convert(tot, 'USD', 'TRY', r))) + ' · ' : '') + esc(rateText()) + '</div>';
  }
  function suggestAmount() {
    var tot = L.parseAmount(F.total), c = parseInt(F.count, 10);
    return tot > 0 && c > 0 ? plainMoney(L.round2(tot / c)) : 'Örn. 1.000';
  }
  function planCalc() {
    var tot = L.parseAmount(F.total);
    var amt = L.parseAmount(F.amount);
    var c = parseInt(F.count, 10), pc = parseInt(F.paidCount, 10) || 0;
    if (F.plan === 'taksit') {
      if (!(c > 0)) return '';
      if (!(amt > 0) && tot > 0) amt = L.round2(tot / c);
      if (!(amt > 0)) return '';
      var left = Math.max(0, c - pc);
      var txt = c + ' × ' + L.fmtMoney(amt, false, F.cur) + ' = <b>' + L.fmtMoney(amt * c, false, F.cur) + '</b>';
      if (left > 0 && F.day) {
        var first = formNextDue();
        txt += '<br>Kalan ' + left + ' taksit · sıradaki ' + L.fmtFull(first) + ' · son ödeme ' + L.fmtMonthYear(L.addMonths(first, left - 1, +F.day));
        if (F.autoPaid && pc > 0) txt += '<br><span data-test="gecmis-taksit">Başlangıçtan bu yana ' + pc + ' taksitin günü geçti, ödendi saydım. Ödemediysen "Kaçı ödendi?" kutusunu değiştir.</span>';
      }
      return txt;
    }
    if (F.plan === 'aylik') {
      var bal = L.parseAmount(F.balance); if (!(bal > 0)) bal = tot;
      if (!(amt > 0) || !(bal > 0)) return '';
      var n = Math.ceil(bal / amt - 1e-9);
      return 'Bu hızla yaklaşık <b>' + n + ' ayda</b> biter' + (F.day ? ' · ' + L.fmtMonthYear(L.addMonths(formNextDue(), n - 1, +F.day)) : '') + '.';
    }
    return '';
  }

  /* Başlangıç tarihi ile "Kaçı ödendi?" uyumu: başlangıç seçilince vadesi geçmiş taksitler kutuya yazılır
     (kullanıcı kutuya kendisi yazana kadar). Ödemesi kayıtlı borçta ödenen sayısı elle değişir, otomatik değil. */
  function syncPaid() {
    if (!F || !F.autoPaid || F.plan !== 'taksit' || !L.isDate(F.start)) return;
    var c = parseInt(F.count, 10), n = L.passedInstallments(F.start, +F.day, today(), c > 0 ? c : 0);
    if (c > 0) n = Math.min(n, c - 1);
    F.paidCount = n > 0 ? String(n) : (F.editId ? '0' : '');
    var inp = $('#f-paidCount'); if (inp && inp.value !== F.paidCount) inp.value = F.paidCount;
  }
  /* Formdaki bilgilere göre sıradaki ödeme günü (kaydetme ve özet aynı hesabı kullanır) */
  function formStart() {
    var day = +F.day, pc = parseInt(F.paidCount, 10) || 0;
    // Başlangıca hiç dokunulmadan "Kaçı ödendi?" yazıldıysa başlangıç geriye çekilir (eski davranış: sıradaki ödeme bu ay)
    if (!F.editId && !F.startTouched && F.plan === 'taksit' && pc > 0 && day) return L.addMonths(L.firstDueFrom(today(), day), -pc, day);
    return L.isDate(F.start) ? F.start : today();
  }
  function formNextDue() {
    if (F.plan === 'tek') return F.dueDate;
    var day = +F.day, t = today();
    if (!day) return '';
    if (L.isDate(F.nextDue) && F.nextDue !== F.nextDue0) return F.nextDue;   // elle seçilmiş sıradaki ödeme
    var old = F.editId ? S.find(F.editId) : null, pc = parseInt(F.paidCount, 10) || 0;
    var same = old && old.plan === F.plan && +old.day === day && F.start === F.start0 && (F.plan !== 'taksit' || (old.paidCount || 0) === pc);
    if (same && L.isDate(old.nextDue)) return old.nextDue;
    return L.nextDueFromStart({ plan: F.plan, start: formStart(), day: day, paidCount: pc }, t);
  }

  function readInputs() {
    $$('#form [data-k]').forEach(function (inp) { F[inp.getAttribute('data-k')] = inp.value; });
  }
  function validate(step) {
    var e = {};
    if (step === 2) {
      if (!String(F.name).trim()) e.name = 'Bir ad yaz.';
      if (!(L.parseAmount(F.total) > 0) && !(F.pend && String(F.total).trim() === '')) e.total = 'Toplam tutarı yaz.';
      if (String(F.balance).trim() !== '') {
        var b = L.parseAmount(F.balance);
        if (isNaN(b) || b < 0) e.balance = 'Geçerli bir tutar yaz.';
        else if (b > L.parseAmount(F.total) + 0.005) e.balance = 'Kalan borç toplamdan büyük olamaz.';
      }
      if (!L.isDate(F.start) || F.start < '1950-01-01' || F.start > '2100-12-31') e.start = 'Bir tarih seç.';
      if (String(F.rate).trim() !== '' && (isNaN(L.parseAmount(F.rate)) || L.parseAmount(F.rate) < 0)) e.rate = 'Sadece sayı yaz, örn. 3,5';
    }
    if (step === 3) {
      var c = parseInt(F.count, 10), pc = String(F.paidCount).trim() === '' ? 0 : parseInt(F.paidCount, 10);
      if (F.plan === 'taksit') {
        if (!(c > 0) || c > 600) e.count = 'Taksit sayısını yaz.';
        if (String(F.amount).trim() !== '' && !(L.parseAmount(F.amount) > 0)) e.amount = 'Geçerli bir tutar yaz.';
        if (isNaN(pc) || pc < 0) e.paidCount = 'Sayı yaz.';
        else if (c > 0 && (pc > c || (pc === c && !(F.wasDone && !(L.parseAmount(F.balance) > 0))))) e.paidCount = 'Taksit sayısından az olmalı.';
        if (!F.day) e.day = 'Gün seç.';
      } else if (F.plan === 'aylik') {
        if (!(L.parseAmount(F.amount) > 0)) e.amount = 'Aylık tutarı yaz.';
        if (!F.day) e.day = 'Gün seç.';
      } else if (!L.isDate(F.dueDate)) e.dueDate = 'Tarih seç.';
      // Başlangıca hiç dokunulmadıysa (bugün kalmıştır) günü geçmiş borç da yazılabilir
      else if (L.isDate(F.start) && F.dueDate < F.start && (F.editId || F.startTouched)) e.dueDate = 'Başlangıç tarihinden önce olamaz.';
      if (F.nextDue && !L.isDate(F.nextDue)) e.nextDue = 'Tarih seç.';
    }
    F.errors = e;
    return !Object.keys(e).length;
  }

  function saveForm() {
    var t = today();
    var old = F.editId ? S.find(F.editId) : null;
    var tot = L.parseAmount(F.total);
    if (F.pend && !(tot > 0)) tot = 0;   // düzenli faturanın tutarı henüz belli değil: beklemede kalır
    var d = {
      id: old ? old.id : S.uid('d'), createdAt: old ? old.createdAt : new Date().toISOString(),
      name: String(F.name).trim().slice(0, 60), type: F.type, plan: F.plan, total: tot,
      balance: String(F.balance).trim() === '' ? null : L.parseAmount(F.balance),
      rate: String(F.rate).trim() === '' ? null : L.parseAmount(F.rate),
      note: String(F.note || '').trim().slice(0, 500),
      payments: old ? old.payments : [], periodPaid: old && old.plan === F.plan ? old.periodPaid : 0
    };
    if ((old && old.payments && old.payments.length ? L.curOf(old) : F.cur) === 'USD') d.cur = 'USD';
    if (F.plan === 'taksit') {
      d.count = parseInt(F.count, 10);
      d.paidCount = parseInt(F.paidCount, 10) || 0;
      d.amount = L.parseAmount(F.amount) > 0 ? L.parseAmount(F.amount) : L.round2(tot / d.count);
      d.day = +F.day;
      d.nextDue = formNextDue();
      d.start = formStart();
      // Düzenlemede ödenen taksit sayısı değiştiyse (ör. başlangıç değişti) ve kalan borca elle dokunulmadıysa kalan da o kadar değişir
      if (old && old.plan === 'taksit' && old.paidCount !== d.paidCount && F.balance === F.balance0 && old.amount === d.amount && old.count === d.count) {
        d.balance = L.round2(Math.max(0, Math.min(d.total, old.balance - (d.paidCount - old.paidCount) * d.amount)));
      }
      if (d.balance == null && old && old.paidCount === d.paidCount && old.count === d.count && old.amount === d.amount) d.balance = old.balance;
    } else if (F.plan === 'aylik') {
      d.amount = L.parseAmount(F.amount); d.day = +F.day; d.count = 0; d.paidCount = old ? old.paidCount : 0;
      d.nextDue = formNextDue();
      d.start = formStart();
      if (d.balance == null && old) d.balance = old.balance;
    } else {
      d.amount = 0; d.count = 0; d.paidCount = 0; d.nextDue = F.dueDate; d.dueDate = F.dueDate;
      d.start = formStart();
      if (d.dueDate < d.start) d.start = d.dueDate;
      if (d.balance == null && old) d.balance = old.balance;
    }
    if (old && old.amtPending) { d.amtPending = true; if (tot > 0 && F.balance === F.balance0) d.balance = tot; }
    if (old && old.dateChanges && old.plan === d.plan) d.dateChanges = old.dateChanges;
    d.done = false;
    var n = L.normalize(d, t);
    if (n.done) { if (!old || !old.done) n.doneAt = t; else if (old.doneAt) n.doneAt = old.doneAt; }
    if (old && old.sample) n.sample = true;
    if (old && old.recurId) { n.recurId = old.recurId; n.recurMonth = old.recurMonth; }
    if (!S.upsert(n)) return;   // form açık kalır, yazılanlar kaybolmaz
    closeSheet();
    if (!old) { ui.tab = ui.tab === 'ayarlar' ? 'ana' : ui.tab; }
    render();
    toast(old ? 'Değişiklikler kaydedildi.' : '<b>' + esc(n.name) + '</b> eklendi.');
  }

  function onFormClick(btn) {
    var a = btn.getAttribute('data-f');
    if (!F) return;
    if (a !== 'close') readInputs();
    if (a === 'close') { closeSheet(); F = null; return; }
    if (a === 'type') {
      var nt = btn.getAttribute('data-v');
      if (!F.editId || !F.plan) F.plan = TYPES[nt].plan;
      F.type = nt; F.step = 2;
    } else if (a === 'back') { F.step -= 1; F.errors = {}; }
    else if (a === 'next') { if (validate(2)) {
      F.step = 3;
      if (!F.plan) F.plan = TYPES[F.type].plan; syncPaid(); } }
    else if (a === 'more2') F.more2 = !F.more2;
    else if (a === 'more3') F.more3 = !F.more3;
    else if (a === 'plan') { F.plan = btn.getAttribute('data-v'); F.errors = {}; syncPaid(); }
    else if (a === 'cur') {
      if (F.curLocked) return;
      F.cur = btn.getAttribute('data-v') === 'USD' ? 'USD' : 'TRY';
      if (F.cur === 'USD' && !rate()) fetchRate(true).then(function () { var c = $('#f-conv'); if (c && F) c.innerHTML = convHint(); });
    }
    else if (a === 'save') {
      if (validate(3)) {
        if (F.cur === 'USD' && !rate()) { var keep = F, page = sheetOpen; needRate(function () { if (sheetOpen !== page) return; F = keep; saveForm(); }); return; }
        saveForm(); return;
      }
    }
    drawForm();
    var firstBad = $('#form .input.bad');
    if (firstBad) firstBad.focus();
  }

  /* ---------- Yedek ---------- */
  function backup() {
    var data = S.exportData();
    var json = JSON.stringify(data, null, 1);
    var name = 'borc-takip-yedek-' + today() + '.json';
    function done() {
      S.setMeta('lastBackup', new Date().toISOString());
      render();
      toast('Yedek hazır: <b>' + esc(name) + '</b>');
    }
    try {
      var file = typeof File === 'function' ? new File([json], name, { type: 'application/json' }) : null;
      if (file && navigator.standalone && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: 'Borç Takip yedeği' }).then(done).catch(function (e) { if (e && e.name !== 'AbortError') downloadBlob(json, name, done); });
        return;
      }
    } catch (e) { /* indirmeye düş */ }
    downloadBlob(json, name, done);
  }
  function downloadBlob(json, name, cb) {
    var blob = new Blob([json], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name; a.rel = 'noopener';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.parentNode && a.parentNode.removeChild(a); }, 1500);
    cb();
  }
  function restore() {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'application/json,.json';
    inp.id = 'restore-input'; inp.style.display = 'none';
    document.body.appendChild(inp);
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0];
      inp.parentNode.removeChild(inp);
      if (!f) return;
      var r = new FileReader();
      r.onload = function () { restoreText(String(r.result)); };
      r.onerror = function () { toast('Dosya okunamadı.'); };
      r.readAsText(f);
    });
    inp.click();
  }
  function restoreText(text, title) {
    var obj = null;
    try { obj = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { obj = null; }
    var rb = L.readBackup(obj);
    if (rb.err) { dialog({ title: 'Geri yüklenemedi', text: esc(rb.err), info: true, ok: 'Tamam', onOk: function () { return true; } }); return; }
    // Eski yedek (sürüm 1) yalnız borç içerir: kasa ve gelirlere dokunulmaz. Yeni yedek her şeyi geri getirir.
    var st = rb.st, withMoney = (+obj.version || 1) >= 2;
    // 1.8.0 öncesi yedekte düzenli borç yok: şimdiki düzenli borçlar olduğu gibi kalır
    var withRecur = Array.isArray(obj.recurring), recurTxt = withRecur && st.recurring.length ? ' ' + st.recurring.length + ' düzenli borç da var.' : '';
    var cur = debts().length;
    var moneyTxt = withMoney ? ' ' + st.incomes.length + ' gelir ve ' + st.tx.length + ' hareket de var.' : ' (Eski yedek: içinde yalnız borçlar var; kasan ve gelirlerin olduğu gibi kalır.)';
    var had = cur || L.hasMoney(book());
    dialog({
      title: title || 'Yedek geri yüklensin mi?', test: 'geri-yukle-onay',
      text: 'Yedekte ' + st.debts.length + ' borç var.' + moneyTxt + recurTxt + (had ? ' Şu anki ' + (withMoney ? 'bütün verilerin' : 'borçların') + ' yedektekilerle değiştirilecek. Şimdiki hâli ayrı bir yere kopyalanır, istersen geri dönersin.' : ''),
      ok: 'Geri yükle',
      onOk: function () {
        var t = today();
        if (had) snapshotNow();
        closeSheet(true);
        var ok = S.replaceAll(st.debts.map(function (d) { return L.normalize(d, t); }), obj.settings && typeof obj.settings === 'object' ? obj.settings : null, { okunamadi: null },
          withMoney ? { tx: st.tx, incomes: st.incomes, plans: st.plans } : null, withRecur ? st.recurring : null, st.ayrilan);
        recurDay = null;
        applyTheme();
        ui.tab = 'ana';
        render(true);
        if (ok) toast(st.debts.length + ' borç' + (withMoney ? ', ' + st.incomes.length + ' gelir, ' + st.tx.length + ' hareket' : '') + ' geri yüklendi.');
        return true;
      }
    });
  }

  /* ---------- Otomatik yedek (js/yedek.js) ---------- */
  var SNAP_KEY = S.KEY + '-geri-yukleme-oncesi';   // geri yüklemeden önceki hâller (en çok 3)
  function snapshots() { try { var a = JSON.parse(localStorage.getItem(SNAP_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function snapshotNow() {
    var raw = localStorage.getItem(S.KEY);
    if (!raw) return;
    var a = snapshots();
    a.unshift({ at: new Date().toISOString(), raw: raw });
    try { localStorage.setItem(SNAP_KEY, JSON.stringify(a.slice(0, 3))); } catch (e) { try { localStorage.setItem(SNAP_KEY, JSON.stringify(a.slice(0, 1))); } catch (e2) { /* yer yok */ } }
  }
  /* Testte (otomasyon tarayıcısı) sunucuya kendiliğinden yedek gitmez; ?yedek=<adres> verilirse o sunucu kullanılır */
  function yedekOn() {
    var q = /[?&]yedek=([^&]*)/.exec(location.search);
    if (q) return q[1] !== 'kapali';
    return !navigator.webdriver && !!(window.crypto && window.crypto.subtle) && typeof fetch === 'function';
  }
  function yedekStatus() {
    if (!yedekOn()) return { kind: 'off', text: window.crypto && window.crypto.subtle ? 'Bu açılışta kapalı (deneme)' : 'Bu tarayıcı desteklemiyor' };
    return Y.statusOf(Y.cfg());
  }
  function yedekRefresh() {
    var mine = sheetOpen && sheetOpen.querySelector('[data-test="yedek-sayfa"]');
    if (mine) openYedek();
    else if (sheetOpen) return;   // başka bir form açıkken arkadaki ekrana dokunma
    var w = Y.needsWarn(Y.cfg());
    if (ui.tab === 'ayarlar' || (ui.tab === 'ana' && w !== lastWarn)) render();
  }
  var lastWarn = false;
  function openYedek() {
    var c = Y.cfg(), ys = yedekStatus();
    var rows = [['Durum', '<span class="ys-' + ys.kind + '">' + esc(ys.text) + '</span>'],
      ['Sunucudaki kopya', c.count ? c.count + ' tarih' : '—'],
      ['Ne zaman', 'Her değişiklikte ve her gün']];
    var html = '<div class="grab"></div><div class="sheet-head"><h3>Otomatik yedek</h3><button class="icon-btn" data-action="close" aria-label="Kapat">' + I.close + '</button></div>' +
      '<div class="sheet-body" data-test="yedek-sayfa"><section class="card kv">' + rows.map(function (r) { return '<div class="r"><span>' + r[0] + '</span><b>' + r[1] + '</b></div>'; }).join('') + '</section>' +
      '<div class="btn-row" style="margin-top:4px"><button class="btn primary" data-action="yedek-now" data-test="simdi-yedekle"' + (yedekOn() ? '' : ' disabled') + '>Şimdi yedekle</button><button class="btn soft" data-action="yedek-restore">Geri yükle</button></div>' +
      '<div class="group-title" style="margin-top:18px">Kurtarma kodu</div>' +
      '<section class="card code-card"><div class="code" data-test="kurtarma-kodu">' + (ui.showCode ? esc(c.code.slice(0, 19)) + '-<br>' + esc(c.code.slice(20)) : '••••-••••-••••-••••') + '</div>' +
      '<div class="btn-row"><button class="btn plain" data-action="code-toggle">' + (ui.showCode ? 'Gizle' : 'Göster') + '</button><button class="btn plain" data-action="code-copy">Kopyala</button></div></section>' +
      '<p class="set-desc">Yedek bu kodla şifrelenir; sunucu bile açamaz. Telefon silinirse yedeği yalnız bu kodla geri getirirsin, kod kaybolursa yedek açılamaz. Kodu Notlar\'a ya da şifre uygulamana kaydet.</p>' +
      '<div style="height:calc(var(--sab) + 6px)"></div></div>';
    if (sheetOpen && sheetOpen.querySelector('[data-test="yedek-sayfa"]')) { $('.sheet', sheetOpen).innerHTML = html; return; }
    openSheet(html);
  }
  function yedekNow() {
    toast('Yedekleniyor…', '', null, 1500);
    Y.sync(true).then(function (ok) {
      yedekRefresh();
      var c = Y.cfg();
      toast(ok ? 'Yedeklendi · <b>' + esc(Y.when(c.ok)) + '</b>' : esc(Y.statusOf(c).text));
    });
  }
  function codeCopy() {
    var code = Y.cfg().code;
    function ok() { toast('Kurtarma kodu kopyalandı.'); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(ok, function () { ui.showCode = true; openYedek(); toast('Kopyalanamadı; kodu ekrandan yaz.'); });
    else { ui.showCode = true; openYedek(); }
  }
  var AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  function longWhen(iso) { var d = new Date(iso); return d.getDate() + ' ' + AYLAR[d.getMonth()] + ' ' + d.getFullYear() + ' · ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function restoreSheet(inner) {
    var html = '<div class="grab"></div><div class="sheet-head"><h3>Yedekten geri yükle</h3><button class="icon-btn" data-action="close" aria-label="Kapat">' + I.close + '</button></div>' +
      '<div class="sheet-body" data-test="geri-yukle-sayfa">' + inner + '<div style="height:calc(var(--sab) + 6px)"></div></div>';
    if (sheetOpen && sheetOpen.querySelector('[data-test="geri-yukle-sayfa"]')) $('.sheet', sheetOpen).innerHTML = html;
    else openSheet(html, { full: true });
  }
  var lastList = [];
  function openYedekRestore(code) {
    if (!yedekOn()) { toast('Otomatik yedek bu açılışta kapalı.'); return; }
    restoreSheet('<p class="set-desc" data-test="yukleniyor">Yedekler getiriliyor…</p>');
    var snaps = snapshots();
    var foot = (snaps.length ? '<div class="group-title" style="margin-top:18px">Geri yüklemeden önceki hâli</div><section class="card set">' +
        snaps.map(function (s, i) { return '<button class="r" data-action="snap-restore" data-id="' + i + '"><span class="ic">' + I.restore + '</span><span class="mid">' + esc(longWhen(s.at)) + '<small>Geri yüklemeden hemen önceki verilerin</small></span>' + I.chev + '</button>'; }).join('') + '</section>' : '') +
      '<button class="btn plain" data-action="code-enter" style="margin-top:16px" data-test="kod-gir">Kurtarma koduyla yükle</button><p class="set-desc" style="text-align:center">Yeni telefona geçtiysen eski telefondaki kodu gir.</p>';
    var page = sheetOpen;
    Y.list(code).then(function (l) {
      if (sheetOpen !== page) return;   // kullanıcı bu arada başka yere geçti
      lastList = l;
      if (!l.length) { restoreSheet('<p class="set-desc">Henüz sunucuda yedek yok.</p>' + foot); return; }
      restoreSheet('<p class="set-desc" style="margin:0 8px 10px">Hangi tarihteki verilerin geri gelsin? Seçince önce onay istenir.</p><section class="card set" data-test="yedek-liste">' +
        l.map(function (x, i) { return '<button class="r" data-action="yedek-pick" data-id="' + i + '"><span class="ic">' + I.cal + '</span><span class="mid">' + esc(Y.when(x.at).replace(/^./, function (c) { return c.toLocaleUpperCase('tr'); })) + '<small>' + esc(longWhen(x.at).split(' · ')[0]) + '</small></span>' + I.chev + '</button>'; }).join('') +
        '</section>' + foot);
    }, function (e) {
      if (sheetOpen !== page) return;
      var k = e && e.kind;
      restoreSheet('<p class="set-desc">' + (k === 'yok' ? 'Bu kodla sunucuda yedek bulunamadı.' : k === 'internet' ? 'İnternet yok. Bağlanınca tekrar dene.' : 'Yedek sunucusuna ulaşılamadı. Biraz sonra tekrar dene.') + '</p>' + foot);
    });
  }
  function yedekPick(i) {
    var x = lastList[i];
    if (!x) return;
    var page = sheetOpen;
    toast('Yedek açılıyor…', '', null, 1500);
    Y.fetchOne(x.ad).then(function (obj) {
      if (sheetOpen !== page || document.querySelector('.dialog-wrap')) return;
      restoreText(obj, longWhen(x.at) + ' yedeği geri yüklensin mi?');
    }, function () { toast('Bu yedek açılamadı.'); });
  }
  function snapRestore(i) {
    var s = snapshots()[i];
    if (!s) return;
    var obj = null;
    try { obj = JSON.parse(s.raw); } catch (e) { obj = null; }
    if (obj) obj.app = 'borc-takip';
    restoreText(obj, 'Geri yüklemeden önceki hâline dönülsün mü?');
  }
  function codeEnter() {
    var html = '<div class="grab"></div><div class="sheet-head"><h3>Kurtarma kodunu gir</h3><button class="icon-btn" data-action="close" aria-label="Kapat">' + I.close + '</button></div>' +
      '<div class="sheet-body" data-test="kod-sayfa"><div class="field"><label for="kod-in">Eski telefonundaki 32 haneli kod</label>' +
      '<input class="input code-in" id="kod-in" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-…"><div class="err hidden" id="kod-err"></div>' +
      '<div class="hint">Bundan sonra bu telefonun yedekleri de bu koda gider.</div></div>' +
      '<button class="btn primary" data-action="code-use" data-test="kod-kullan">Yedekleri göster</button><div style="height:calc(var(--sab) + 6px)"></div></div>';
    openSheet(html);
    setTimeout(function () { var i = $('#kod-in'); if (i) i.focus(); }, 60);
  }
  function codeUse() {
    var v = $('#kod-in') ? $('#kod-in').value : '';
    var c = Y.normCode(v), e = $('#kod-err');
    if (!c) { e.textContent = 'Kod 32 harf ve rakamdan oluşur; tekrar bak.'; e.classList.remove('hidden'); return; }
    var page = sheetOpen;
    Y.list(c).then(function () {
      if (sheetOpen !== page) return;
      Y.useCode(c);
      ui.showCode = false;
      closeSheet(true);
      openYedekRestore();
    }, function (er) {
      e.textContent = er && er.kind === 'yok' ? 'Bu kodla yedek bulunamadı.' : 'Sunucuya ulaşılamadı, internetini kontrol et.';
      e.classList.remove('hidden');
    });
  }

  /* ---------- Örnek veri ---------- */
  function sampleDebts(t) {
    var p = L.parse(t);
    var monthStart = L.make(p.y, p.m, 1);
    function dayOf(s) { return L.parse(s).d; }
    function build(base, payments) {
      var d = L.normalize(base, t);
      (payments || []).forEach(function (x, i) { d = L.applyPayment(d, x[1], x[0], 'ps' + i + base.id, { cash: true, t: i + 1 }); });
      d.sample = true;
      return d;
    }
    var k1 = L.addDays(t, 3), k2 = L.addDays(t, 9), k3 = L.addDays(t, 1);
    return [
      build({ id: 'ornek-kart', name: 'Garanti kredi kartı', type: 'kart', plan: 'aylik', total: 18450, balance: 17880, amount: 3500, day: dayOf(k1), nextDue: L.addMonths(k1, -1, dayOf(k1)), rate: 4.25, note: 'Asgari ödeme 3.200 ₺, ben 3.500 ödüyorum.' }, [[monthStart, null]]),
      build({ id: 'ornek-kredi', name: 'İhtiyaç kredisi', type: 'kredi', plan: 'taksit', total: 51600, amount: 2150, count: 24, paidCount: 9, day: dayOf(k2), nextDue: L.addMonths(k2, -1, dayOf(k2)), rate: 3.89 }, [[monthStart, null]]),
      build({ id: 'ornek-fatura', name: 'Elektrik faturası', type: 'fatura', plan: 'tek', total: 846.3, nextDue: L.addDays(t, -2) }),
      build({ id: 'ornek-kisi', name: "Ahmet'e borç", type: 'kisi', plan: 'tek', total: 5000, nextDue: L.addDays(t, 18), note: 'Araba tamiri için aldım.' }, [[monthStart, 2000]]),
      build({ id: 'ornek-telefon', name: 'Telefon taksiti', type: 'kredi', plan: 'taksit', total: 14998.8, amount: 1249.9, count: 12, paidCount: 7, day: dayOf(k3), nextDue: k3 }),
      build({ id: 'ornek-buzdolabi', name: 'Buzdolabı taksiti', type: 'kredi', plan: 'taksit', total: 6600, amount: 1100, count: 6, paidCount: 5, day: dayOf(monthStart), nextDue: monthStart }, [[monthStart, null]])
    ];
  }
  /* Örnek para verisi: maaş, ek gelir, başlangıç kasası, birkaç harcama ve plan. Hepsi "sample" işaretli. */
  function sampleBook(t) {
    var next = L.addDays(t, 12), day = L.parse(next).d, prev = L.addMonths(next, -1, day);
    var bk = L.emptyBook();
    function tx(o) { o.sample = true; bk = L.upsertTx(bk, o); }
    tx({ id: 'ornek-kasa', kind: 'duzeltme', amount: 412050, target: 412050, date: L.addDays(prev, -1), t: 1 });
    bk = L.upsertIncome(bk, L.makeIncome({ id: 'ornek-maas', name: 'Maaş', amount: 4250000, kind: 'aylik', day: day, nextDate: prev, sample: true }, t));
    bk = L.receiveIncome(bk, 'ornek-maas', prev, 'ornek-maas-gelen', null, 2);
    bk = L.upsertIncome(bk, L.makeIncome({ id: 'ornek-ek', name: 'Fotoğraf çekimi', amount: 350000, kind: 'tek', nextDate: L.addDays(t, 6), sample: true }, t));
    [[0, 'market', 48675, 'Haftalık market'], [-1, 'yemek', 22000, 'Arkadaşlarla yemek'], [-2, 'ulasim', 15000, 'Akbil dolumu'],
      [-4, 'fatura', 39990, 'İnternet'], [-6, 'eglence', 28000, 'Sinema'], [-8, 'market', 112430, 'Market'], [-9, 'yemek', 8550, 'Kahve']].forEach(function (x, i) {
      var d = L.addDays(t, x[0]);
      if (d < prev) d = prev;
      tx({ id: 'ornek-h' + i, kind: 'harcama', amount: x[2], cat: x[1], note: x[3], date: d, t: 10 + i });
    });
    bk = L.upsertPlan(bk, { id: 'ornek-plan1', note: 'Doğum günü hediyesi', amount: 75000, cat: 'diger', date: L.addDays(t, 5), t: 30, sample: true });
    bk = L.upsertPlan(bk, { id: 'ornek-plan2', note: 'Kışlık mont', amount: 180000, cat: 'diger', date: null, t: 31, sample: true });
    return bk;
  }
  function realBook() {
    var b = book();
    function keep(x) { return !x.sample; }
    return { tx: b.tx.filter(keep), incomes: b.incomes.filter(keep), plans: b.plans.filter(keep) };
  }
  function loadSample() {
    var real = debts().filter(function (d) { return !d.sample; }), rb = realBook(), sb = sampleBook(today());
    S.replaceAll(real.concat(sampleDebts(today())), null, { sampleOffered: true },
      { tx: rb.tx.concat(sb.tx), incomes: rb.incomes.concat(sb.incomes), plans: rb.plans.concat(sb.plans) });
    ui.tab = 'ana';
    render(true);
  }
  function clearSample() {
    S.replaceAll(debts().filter(function (d) { return !d.sample; }), null, {}, realBook());
    render(true);
    toast('Örnek veriler temizlendi.');
  }
  function wipe() {
    dialog({
      title: 'Tüm veriler silinsin mi?', text: 'Bütün borçların, gelirlerin, harcamaların ve kasa kayıtların bu telefondan silinir.', ok: 'Evet, sil', danger: true,
      onOk: function () {
        setTimeout(function () {
          dialog({
            title: 'Emin misin?', text: 'Bu işlem geri alınamaz. Yedeğin yoksa veriler kaybolur.', ok: 'Kalıcı olarak sil', danger: true,
            onOk: function () { S.wipe(); applyTheme(); ui.tab = 'ana'; render(true); toast('Tüm veriler silindi.'); return true; }
          });
        }, 60);
        return true;
      }
    });
  }
  function confirmDelete(id) {
    var d = S.find(id);
    if (!d) return;
    dialog({
      title: 'Borç silinsin mi?', text: '<b>' + esc(d.name) + '</b> ve ödeme geçmişi silinecek.', ok: 'Sil', danger: true,
      onOk: function () {
        var copy = JSON.parse(JSON.stringify(d)), at = debts().indexOf(d);
        S.remove(id); closeSheet(); render();
        toast('<b>' + esc(copy.name) + '</b> silindi.', 'Geri al', function () { S.upsert(copy, at); render(); });
        return true;
      }
    });
  }

  /* ---------- Tema, rozet ---------- */
  var mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
  function applyTheme() {
    var t = S.settings().theme || 'sistem';
    var dark = t === 'koyu' || (t === 'sistem' && mq && mq.matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var m = $('#theme-color'); if (m) m.setAttribute('content', dark ? '#0A100F' : '#F3F5F4');
  }
  if (mq) { var h = function () { applyTheme(); }; if (mq.addEventListener) mq.addEventListener('change', h); else if (mq.addListener) mq.addListener(h); }
  function setTheme(v) { S.setSetting('theme', v); applyTheme(); render(); }

  function updateBadge() {
    var n = L.badgeCount(debts(), today());
    try {
      if (n > 0 && navigator.setAppBadge) navigator.setAppBadge(n).catch(function () { });
      else if (navigator.clearAppBadge) navigator.clearAppBadge().catch(function () { });
    } catch (e) { /* desteklenmiyor */ }
  }

  var tapState = { n: 0, t: 0 };

  /* ---------- Olaylar ---------- */
  document.addEventListener('click', function (ev) {
    var f = ev.target.closest ? ev.target.closest('[data-f]') : null;
    if (f && $('#form') && $('#form').contains(f)) { ev.preventDefault(); onFormClick(f); return; }
    var xb = ev.target.closest ? ev.target.closest('[data-x]') : null;
    if (xb && $('#xform') && $('#xform').contains(xb)) {
      ev.preventDefault();
      onExpenseClick(xb); return; // kaydedince form kapanır (X = null); ikinci dokunuş hiçbir şey yapmaz
    }
    var gb = ev.target.closest ? ev.target.closest('[data-g]') : null;
    if (gb && $('#gform') && $('#gform').contains(gb)) {
      ev.preventDefault();
      onIncomeClick(gb); return;
    }
    var rb = ev.target.closest ? ev.target.closest('[data-r]') : null;
    if (rb && $('#rform') && $('#rform').contains(rb)) { ev.preventDefault(); onRecurClick(rb); return; }
    var b = ev.target.closest ? ev.target.closest('[data-action]') : null;
    var tab = ev.target.closest ? ev.target.closest('[data-tab]') : null;
    if (tab) { closeSheet(true); go(tab.getAttribute('data-tab')); return; }
    if (!b) return;
    var a = b.getAttribute('data-action'), id = b.getAttribute('data-id');
    // Para değiştiren düğmeler: hızlı çift dokunuşta ikinci basış yok sayılır
    var moneyAct = a === 'pay' || a === 'income-got' || a === 'plan-done' || a === 'income-undo';
    if (moneyAct && tooFast(a)) return;
    // Para işleminden hemen sonra (0,4 sn) aynı yere gelen ikinci dokunuş, yeniden çizilen satırı açmasın
    if (/^(detail|income-detail|plan-open|tx-open)$/.test(a) && Date.now() - lastAct.t < 400 && /^(pay|income-got|plan-done|income-undo)$/.test(lastAct.k)) return;
    switch (a) {
      case 'pay': pay(id); break;
      case 'add-menu': openAddMenu(); break;
      case 'add-expense': closeSheet(true); openExpense(); break;
      case 'add-plan': closeSheet(true); openExpense({ mode: 'plan' }); break;
      case 'add-income': closeSheet(true); openIncome(); break;
      case 'cash-edit': editCash(); break;
      case 'how': ui.how = !ui.how; render(); break;
      case 'go-para': closeSheet(true); if (b.getAttribute('data-seg')) ui.paraSeg = b.getAttribute('data-seg'); ui.monthOff = 0; ui.mvLimit = 60; go('para'); break;
      case 'go-home': go('ana'); break;
      case 'para-seg': ui.paraSeg = b.getAttribute('data-v'); render(); break;
      case 'mv-filter': ui.mvFilter = b.getAttribute('data-v'); ui.mvLimit = 60; render(); break;
      case 'mv-more': ui.mvLimit += 60; render(); break;
      case 'month': ui.monthOff = Math.min(0, ui.monthOff + (+b.getAttribute('data-v'))); render(); break;
      case 'tx-open': openTx(id); break;
      case 'income-detail': openIncomeDetail(id); break;
      case 'income-got': incomeGot(id); break;
      case 'income-other': incomeOther(id); break;
      case 'income-skip': incomeSkip(id); break;
      case 'income-undo': incomeUndo(id); break;
      case 'income-edit': var inc = findIn(book().incomes, id); closeSheet(true); if (inc) openIncome(inc); break;
      case 'income-delete': incomeDelete(id); break;
      case 'plan-open': var pl = findIn(book().plans, id); if (pl) openExpense({ plan: pl }); break;
      case 'plan-done': planDone(id); break;
      case 'toggle-cashpay': S.setSetting('cashPay', S.settings().cashPay === false); render(); break;
      case 'partial': partial(id); break;
      case 'detail': openDetail(id); break;
      case 'close': closeSheet(); break;
      case 'undo': undo(id); break;
      case 'resched': rescheduleDialog(id); break;
      case 'resched-undo': rescheduleUndo(id); break;
      case 'edit': var d = S.find(id); closeSheet(true); openForm(d); break;
      case 'delete': confirmDelete(id); break;
      case 'add': openForm(); break;
      case 'recur-add': closeSheet(true); openRecurForm(); break;
      case 'recur-open': closeSheet(true); openRecurDetail(id); break;
      case 'recur-edit': var rx = findIn(S.recurring(), id); closeSheet(true); if (rx) openRecurForm(rx); break;
      case 'recur-pause': recurSetPaused(id, true); break;
      case 'recur-resume': recurSetPaused(id, false); break;
      case 'recur-delete': recurDelete(id); break;
      case 'recur-amount': recurAmount(id); break;
      case 'sample': loadSample(); break;
      case 'clear-sample': clearSample(); break;
      case 'backup': backup(); break;
      case 'restore': restore(); break;
      case 'yedek-open': closeSheet(true); openYedek(); break;
      case 'yedek-now': yedekNow(); break;
      case 'lost-ok': S.setMeta('okunamadi', null); render(); break;
      case 'yedek-restore': closeSheet(true); openYedekRestore(); break;
      case 'yedek-pick': yedekPick(+b.getAttribute('data-id')); break;
      case 'snap-restore': snapRestore(+b.getAttribute('data-id')); break;
      case 'code-toggle': ui.showCode = !ui.showCode; openYedek(); break;
      case 'code-copy': codeCopy(); break;
      case 'code-enter': closeSheet(true); codeEnter(); break;
      case 'code-use': codeUse(); break;
      case 'wipe': wipe(); break;
      case 'theme': setTheme(b.getAttribute('data-v')); break;
      case 'filter': ui.filter = b.getAttribute('data-f'); render(); break;
      case 'version-tap':
        var now = Date.now();
        tapState.n = now - tapState.t < 1500 ? tapState.n + 1 : 1; tapState.t = now;
        if (tapState.n >= 5) { tapState.n = 0; Final.show({ preview: true }); }
        else if (tapState.n >= 3) toast('Finale ' + (5 - tapState.n) + ' dokunuş kaldı…', '', null, 900);
        break;
      case 'view-cur': setView(b.getAttribute('data-v')); break;
      case 'fx-open': closeSheet(true); openFx(); break;
      case 'fx-refresh': fxRefresh(); break;
      case 'fx-manual': closeSheet(true); manualRate(null); break;
      case 'fx-auto': S.setSetting('fxManual', null); closeSheet(true); render(); toast('Otomatik kur kullanılıyor.'); fetchRate(true).then(function (ok) { if (ok) render(); }); break;
      case 'show-overdue': var q = $('[data-test="hero"]'); if (q) q.scrollIntoView({ behavior: 'smooth', block: 'center' }); break;
    }
  });
  $('#fab').addEventListener('click', function () { openAddMenu(); });

  // Form: anlık hesap ve tutar biçimleme
  document.addEventListener('input', function (ev) {
    var el = ev.target;
    // Harcama / gelir formu: dolar tutarın ≈ TL karşılığı yazarken güncellensin
    if (el && el.id === 'x-amount' && X) { X.amount = el.value; var xc = $('#x-conv'); if (xc) xc.innerHTML = expConv(); return; }
    if (el && el.id === 'g-amount' && G) { G.amount = el.value; var gc = $('#g-conv'); if (gc) gc.innerHTML = incConv(); return; }
    if (!F || !el.getAttribute || !el.getAttribute('data-k') || !$('#form') || !$('#form').contains(el)) return;
    F[el.getAttribute('data-k')] = el.value;
    if (el.id === 'f-paidCount') F.autoPaid = false;
    if (el.id === 'f-start') { F.startTouched = true; if (!F.hasPays && (!F.editId || F.start !== F.start0)) F.autoPaid = true; }
    if (el.id === 'f-count') syncPaid();
    if (el.id === 'f-total') { var cv = $('#f-conv'); if (cv) cv.innerHTML = convHint(); }
    if (el.classList.contains('bad')) { el.classList.remove('bad'); var er = el.closest('.field') && el.closest('.field').querySelector('.err'); if (er) er.parentNode.removeChild(er); delete F.errors[el.getAttribute('data-k')]; }
    if (F.step === 3) {
      var c = $('#calc'), txt = planCalc();
      if (txt && !c) { var div = document.createElement('div'); div.className = 'calc'; div.id = 'calc'; div.innerHTML = txt; var anchor = $('#form .sheet-body .more-btn'); if (anchor) anchor.parentNode.insertBefore(div, anchor); else $('#form .sheet-body').appendChild(div); }
      else if (c) { if (txt) c.innerHTML = txt; else c.parentNode.removeChild(c); }
      var a = $('#f-amount'); if (a && F.plan === 'taksit') a.setAttribute('placeholder', suggestAmount());
    }
  });
  document.addEventListener('change', function (ev) {
    var el = ev.target;
    if (el && el.id === 'g-day' && G) { readForm(G, '#gform'); drawIncome(); return; }
    if (el && (el.id === 'r-day' || el.id === 'r-start') && RF) { readRecurForm(); drawRecurForm(); return; }
    if (el && el.id === 'f-start' && F) { F.start = el.value; F.startTouched = true; if (!F.hasPays && (!F.editId || F.start !== F.start0)) F.autoPaid = true; }
    if (el && el.id === 'f-day') { F.day = el.value; syncPaid(); var c = $('#calc'); var txt = planCalc(); if (c && txt) c.innerHTML = txt; else if (txt) drawFormKeep(); }
  });
  function drawFormKeep() { readInputs(); drawForm(); }
  document.addEventListener('focusout', function (ev) {
    var el = ev.target;
    if (el && el.getAttribute && el.getAttribute('data-money') && el.value.trim()) {
      var n = L.parseAmount(el.value);
      if (n >= 0) { el.value = plainMoney(n); if (F) F[el.getAttribute('data-k')] = el.value; }
    }
    // Kuruşlu para kutuları: geçerliyse "1.250,50" biçimine getir (geçersizse dokunma, kaydederken uyarı çıkar)
    if (el && el.getAttribute && el.getAttribute('data-kmoney') && el.value.trim()) {
      var r = L.readMoney(el.value, { allowZero: true });
      if (!r.err) el.value = kplain(r.k);
    }
  });
  // Uygulama tekrar öne gelince (gün değişmiş olabilir) yenile
  document.addEventListener('visibilitychange', function () { if (!document.hidden && !sheetOpen) { render(); refreshRateIfNeeded(); } });

  /* ---------- Başlat ---------- */
  applyTheme();
  if (/[?&]ornek=1/.test(location.search) && !debts().length && !L.hasMoney(book()) && !S.meta().sampleOffered) {
    S.replaceAll(sampleDebts(today()), null, { sampleOffered: true }, sampleBook(today()));
  }
  // Eski sürümde bir ay ileri atlamış maaş tarihini düzelt (yalnız arada "Geldi" ya da "atla" kaydı yoksa)
  (function () {
    var h = L.healIncomes(book(), today());
    if (h.fixed.length) { setBook(h.book); S.setMeta('incomeHealed', { at: new Date().toISOString(), ids: h.fixed }); }
  })();
  render(true);
  refreshRateIfNeeded();
  window.addEventListener('online', refreshRateIfNeeded);
  // Otomatik yedek: veri değişince ~20 sn sonra, açılışta, öne gelişte, internet gelince ve günde en az bir kez
  if (yedekOn()) {
    var dq = /[?&]yedekbekle=(\d+)/.exec(location.search);   // testte bekleme süresi kısaltılabilir
    Y.start({ getData: function () { return S.meta().okunamadi && !debts().length && !L.hasMoney(book()) ? null : S.exportData(); }, onStatus: yedekRefresh, debounce: dq ? +dq[1] : null });
  }
  if (/[?&]final=1/.test(location.search)) setTimeout(function () { Final.show({ preview: true }); }, 300);
  if (navigator.storage && navigator.storage.persist) { try { navigator.storage.persist().catch(function () { }); } catch (e) { /* yok say */ } }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    /* Güncelleme: sw.js tarayıcı önbelleğine takılmadan (updateViaCache: 'none') her açılışta, öne gelişte ve yarım saatte bir
       kontrol edilir. Yeni sürüm kurulunca hemen devreye girer (skipWaiting + claim). Açılıştan hemen sonraysa ve açık
       form yoksa sayfa kendiliğinden yenilenir; kullanırken geldiyse üstte "Yeni sürüm hazır · Yenile" bandı çıkar. */
    var startedAt = Date.now(), hadController = !!navigator.serviceWorker.controller, reloading = false, swReg = null;
    function busy() { return !!sheetOpen || !!document.querySelector('.dialog-wrap'); }
    function updateBand() {
      if (document.getElementById('update-band')) return;
      var d = document.createElement('div');
      d.id = 'update-band'; d.className = 'update-band'; d.setAttribute('data-test', 'yeni-surum');
      d.innerHTML = '<span>Yeni sürüm hazır</span><button type="button">Yenile</button>';
      d.querySelector('button').addEventListener('click', function () { reloading = true; location.reload(); });
      document.body.appendChild(d);
    }
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController) { hadController = true; return; }   // ilk kurulum: yenilemeye gerek yok
      if (reloading) return;
      if (Date.now() - startedAt < 15000 && !busy()) { reloading = true; location.reload(); return; }
      updateBand();
    });
    function checkUpdate() { if (swReg) swReg.update().catch(function () { }); }
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (r) { swReg = r; checkUpdate(); }).catch(function () { });
    });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) checkUpdate(); });
    window.addEventListener('online', checkUpdate);
    setInterval(checkUpdate, 30 * 60 * 1000);
  }

  // Önizleme sayfası ve testler için
  window.BorcApp = {
    loadSample: loadSample, clearSample: clearSample, go: go, openAdd: function () { openForm(); }, setTheme: setTheme,
    reset: function () { S.wipe(); applyTheme(); ui.tab = 'ana'; closeSheet(true); render(true); },
    restoreText: restoreText, showFinal: function () { Final.show({ preview: true }); }, theme: function () { return S.settings().theme; },
    openExpense: function () { openExpense(); }, openIncome: function () { openIncome(); }, openAddMenu: openAddMenu,
    budget: function () { return L.budget(book(), debts(), today(), rate(), S.recurring()); }, runRecur: function () { recurDay = null; return runRecur(true); }, cash: cashNow, today: today,
    rate: rate, viewCur: viewCur, fetchRate: fetchRate, yedekOn: yedekOn, yedekStatus: yedekStatus
  };
})();
