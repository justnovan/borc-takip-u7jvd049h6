/* Borç Takip — hesaplama mantığı (arayüzden bağımsız, birim testli) */
(function (root) {
  'use strict';

  var AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  var AYLAR_KISA = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  var GUNLER = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
  var EPS = 0.005;

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function round2(x) { return Math.round((x + (x >= 0 ? 1e-9 : -1e-9)) * 100) / 100; }

  /* ---------- Tarih (yerel, saat dilimi bağımsız 'YYYY-AA-GG') ---------- */
  function parse(s) {
    var p = String(s).split('-');
    return { y: +p[0], m: +p[1], d: +p[2] };
  }
  function make(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  function isDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function todayStr(now) {
    var t = now || new Date();
    return make(t.getFullYear(), t.getMonth() + 1, t.getDate());
  }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function toUTC(s) { var p = parse(s); return Date.UTC(p.y, p.m - 1, p.d); }
  function daysBetween(a, b) { return Math.round((toUTC(b) - toUTC(a)) / 86400000); }
  function addDays(s, n) {
    var t = new Date(toUTC(s) + n * 86400000);
    return make(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  /* Ay ekle; gün ayın son gününe kırpılır (31 → 28/29 Şubat), "day" verilirse o güne göre */
  function addMonths(s, n, day) {
    var p = parse(s);
    var idx = p.y * 12 + (p.m - 1) + n;
    var y = Math.floor(idx / 12), m = (idx % 12) + 1;
    var d = Math.min(day || p.d, daysInMonth(y, m));
    return make(y, m, d);
  }
  /* Bugünden itibaren ilk "ayın X'i" (bugün dahil) */
  function firstDueFrom(today, day) {
    var p = parse(today);
    var cand = make(p.y, p.m, Math.min(day, daysInMonth(p.y, p.m)));
    return cand >= today ? cand : addMonths(make(p.y, p.m, 1), 1, day);
  }
  function monthKey(s) { return s.slice(0, 7); }
  function monthsDiff(a, b) { var x = parse(a), y = parse(b); return (y.y - x.y) * 12 + (y.m - x.m); }

  function fmtDate(s) { var p = parse(s); return pad(p.d) + '.' + pad(p.m) + '.' + p.y; }
  function fmtDayMonth(s) { var p = parse(s); return p.d + ' ' + AYLAR[p.m - 1]; }
  function fmtMonthYear(s) { var p = parse(s); return AYLAR[p.m - 1] + ' ' + p.y; }
  function fmtFull(s) { var p = parse(s); return p.d + ' ' + AYLAR[p.m - 1] + ' ' + p.y; }
  function fmtLong(s) {
    var p = parse(s);
    var w = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
    return p.d + ' ' + AYLAR[p.m - 1] + ' ' + GUNLER[w];
  }
  function relLabel(days) {
    if (days < 0) return (-days) + ' gün gecikti';
    if (days === 0) return 'Bugün';
    if (days === 1) return 'Yarın';
    return days + ' gün kaldı';
  }

  /* ---------- Para ---------- */
  function fmtMoney(n, noDec, cur) {
    n = round2(+n || 0);
    var neg = n < 0; n = Math.abs(n);
    var whole = Math.floor(n + 1e-9);
    var dec = Math.round((n - whole) * 100);
    if (dec === 100) { whole += 1; dec = 0; }
    var s = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    var out = (neg ? '-' : '') + s + (noDec ? '' : ',' + pad(dec));
    return out + ' ' + curSym(cur);
  }

  /* ---------- Para birimi (TL / Dolar) ----------
     Her borç kendi para biriminde saklanır: d.cur === 'USD' ise dolar, yoksa (eski kayıtlar dahil) TL.
     Kasa her zaman TL'dir. Gelir ve planlı harcama da kendi biriminde saklanır (cur: 'USD' ya da yok = TL).
     Kasaya giren/çıkan hareket (tx) her zaman TL kuruş tutar; dolar hareketin asıl tutarı tx.usd (sent) ve
     o günkü kur tx.rate olarak saklanır, böylece kur sonradan değişse de kasa değişmez. Kur = 1 doların TL karşılığı. */
  var CURS = { TRY: { sym: '₺', name: 'TL' }, USD: { sym: '$', name: 'Dolar' } };
  function curCode(c) { return c === 'USD' ? 'USD' : 'TRY'; }
  function curSym(c) { return CURS[curCode(c)].sym; }
  function curOf(d) { return d && d.cur === 'USD' ? 'USD' : 'TRY'; }
  function validRate(r) { return typeof r === 'number' && isFinite(r) && r >= 0.01 && r <= 100000; }
  /* Kur yoksa çeviri yapılamaz: aynı sayı döner (arayüz dolar borcu kursuz kaydettirmez). */
  function convert(n, from, to, rate) {
    from = curCode(from); to = curCode(to);
    if (from === to || !validRate(rate)) return +n || 0;
    return from === 'USD' ? (+n || 0) * rate : (+n || 0) / rate;
  }
  /* Borcun ödemesinin kasadan düşen TL karşılığı (kuruş). Dolar ödemede ödeme anındaki TL tutarı saklanır. */
  function payK(d, p, rate) {
    if (isK(p.tlK)) return p.tlK;
    if (curOf(d) === 'USD') return toK(convert(p.amount, 'USD', 'TRY', validRate(p.rate) ? p.rate : rate));
    return toK(p.amount);
  }
  /* Görüntü için borcun seçili birime çevrilmiş kopyası. Asıl kayıt değişmez; asıl tutarlar d.orig'de kalır. */
  function debtIn(debt, to, rate) {
    var from = curOf(debt), o = clone(debt);
    to = curCode(to);
    o.origCur = from;
    o.orig = { total: debt.total, balance: debt.balance, amount: debt.amount, due: dueAmount(debt) };
    o.converted = from !== to && validRate(rate);
    if (!o.converted) { o.cur = from; return o; }
    function f(x) { return round2(convert(x, from, to, rate)); }
    o.cur = to;
    o.total = f(debt.total); o.balance = f(debt.balance); o.amount = f(debt.amount); o.periodPaid = f(debt.periodPaid || 0);
    o.payments = (debt.payments || []).map(function (p) {
      var q = clone(p);
      q.amount = to === 'TRY' && isK(p.tlK) ? p.tlK / 100 : f(p.amount);
      return q;
    });
    return o;
  }
  /* "1.234,56" / "1234,56" / "1234.56" / "1.500" → sayı; geçersizse NaN */
  function parseAmount(v) {
    if (typeof v === 'number') return v;
    var s = String(v == null ? '' : v).replace(/[\s₺TLtl$]/g, '');
    if (!s) return NaN;
    if (s.indexOf(',') >= 0) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      var dots = s.split('.').length - 1;
      if (dots > 1 || /^\d{1,3}\.\d{3}$/.test(s)) s = s.replace(/\./g, '');
    }
    if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
    return round2(parseFloat(s));
  }

  /* ---------- Borç modeli ----------
     plan: 'taksit' (sabit sayıda aylık) | 'aylik' (bitene kadar her ay) | 'tek' (tek seferde)
  */
  function normalize(d, today) {
    var o = JSON.parse(JSON.stringify(d));
    o.total = round2(+o.total || 0);
    o.amount = round2(+o.amount || 0);
    o.count = Math.max(0, parseInt(o.count, 10) || 0);
    o.paidCount = Math.max(0, parseInt(o.paidCount, 10) || 0);
    o.periodPaid = round2(+o.periodPaid || 0);
    o.rate = o.rate === '' || o.rate == null || isNaN(+o.rate) ? null : +o.rate;
    o.payments = o.payments || [];
    if (o.plan !== 'tek') o.day = Math.min(31, Math.max(1, parseInt(o.day, 10) || 1));
    if (o.balance === '' || o.balance == null || isNaN(+o.balance)) {
      if (o.plan === 'taksit' && o.amount > 0 && o.count > 0) {
        o.balance = round2(Math.min(o.total || Infinity, o.amount * Math.max(0, o.count - o.paidCount)));
      } else o.balance = o.total;
    }
    o.balance = round2(+o.balance);
    if (!o.total || o.total < o.balance) o.total = o.balance;
    if (!isDate(o.nextDue)) {
      o.nextDue = o.plan === 'tek' ? (o.dueDate || today) : firstDueFrom(today, o.day);
    }
    if (o.plan === 'tek') o.dueDate = o.nextDue;
    if (o.cur !== 'USD') delete o.cur;   // TL borçta alan hiç yazılmaz (eski kayıtlarla birebir aynı kalır)
    if (o.done == null) o.done = false;
    if (o.amtPending && o.balance > EPS) delete o.amtPending;   // tutar girildi: artık normal borç
    if (o.amtPending) { o.amtPending = true; o.done = false; }   // düzenli borç, tutarı bekleniyor
    else if (o.balance <= EPS || (o.plan === 'taksit' && o.count > 0 && o.paidCount >= o.count)) o.done = true;
    if (!isDate(o.start)) { var st0 = inferStart(o); if (st0) o.start = st0; else delete o.start; }
    return o;
  }

  /* ---------- Başlangıç tarihi (1.6.0) ----------
     start: borcun başladığı gün ('YYYY-AA-GG'). Taksitler "başlangıçtan sonraki ilk ödeme günü"nden
     itibaren her ay sayılır (başlangıç = bugün ise eski davranışla birebir aynı ilk tarih çıkar).
     Geçmişe başlayan taksitli borçta vadesi geçmiş taksitler "ödendi" sayılır (kasaya hiçbir hareket yazılmaz;
     kullanıcı "Kaçı ödendi?" ile değiştirebilir). */
  function installmentDate(start, day, k) { return addMonths(firstDueFrom(start, day), Math.max(1, k) - 1, day); }
  /* Vadesi bugünden önce geçmiş taksit sayısı (count verilirse en çok count) */
  function passedInstallments(start, day, today, count) {
    if (!isDate(start) || !(day >= 1)) return 0;
    var first = firstDueFrom(start, day);
    if (first >= today) return 0;
    var n = Math.max(1, monthsDiff(first, today) + 1);
    while (n > 0 && addMonths(first, n - 1, day) >= today) n--;
    return count > 0 ? Math.min(n, count) : n;
  }
  /* Başlangıca göre sıradaki ödeme günü. taksit: (ödenen + 1). taksit; aylık: başlangıç ya da bugünden sonraki ilk gün. */
  function nextDueFromStart(d, today) {
    if (d.plan === 'tek') return d.dueDate || d.nextDue;
    if (!isDate(d.start)) return firstDueFrom(today, d.day);
    if (d.plan === 'taksit') return installmentDate(d.start, d.day, (d.paidCount || 0) + 1);
    return firstDueFrom(d.start > today ? d.start : today, d.day);
  }
  /* Başlangıcı olmayan eski kayıt için: kayıt günü ile mevcut takvimin ima ettiği ilk ödeme gününden erken olanı */
  function inferStart(d) {
    var c = null;
    if (d && d.createdAt) { var t = new Date(d.createdAt); if (!isNaN(t.getTime())) c = todayStr(t); }
    var imp = null;
    if (d && isDate(d.nextDue)) {
      imp = d.plan === 'tek' || !(d.day >= 1) ? d.nextDue : addMonths(d.nextDue, -Math.max(0, parseInt(d.paidCount, 10) || 0), d.day);
    }
    if (c && imp) return imp < c ? imp : c;
    return c || imp || null;
  }
  function startOf(d) { return d && isDate(d.start) ? d.start : inferStart(d); }

  function dueAmount(d) {
    if (d.done) return 0;
    if (d.plan === 'tek' || !d.amount) return round2(d.balance);
    return round2(Math.max(0, Math.min(d.amount - (d.periodPaid || 0), d.balance)));
  }

  function snapshot(d) {
    return { balance: d.balance, paidCount: d.paidCount, nextDue: d.nextDue, periodPaid: d.periodPaid || 0, done: !!d.done, doneAt: d.doneAt || null };
  }

  /* Bir sonraki dönemin günü. Bu dönemin tarihi ertelendiyse ya da öne alındıysa hesap asıl günden yapılır:
     28 Aralık → 3 Ocak'a ertelenen ödeme bitince sıradaki 28 Ocak'tır (28 Şubat değil). Sonuç hep şimdiki tarihten sonradır. */
  function nextPeriod(d) {
    var ch = d.dateChanges || [], base = d.nextDue;
    for (var i = ch.length - 1; i >= 0 && ch[i] && ch[i].to === base && isDate(ch[i].from); i--) base = ch[i].from;
    var n = addMonths(base, 1, d.day), guard = 0;
    while (n <= d.nextDue && guard++ < 1200) n = addMonths(n, 1, d.day);
    return n;
  }

  /* Ödeme uygula. amount verilmezse bu dönemin tutarı ödenir. Yeni nesne döner.
     extra: ödeme kaydına eklenecek alanlar (örn. { cash: true, t: zaman }).
     Aynı id ile ikinci kez çağrılırsa hiçbir şey değişmez (çift dokunma koruması). */
  function applyPayment(debt, amount, date, id, extra) {
    var d = JSON.parse(JSON.stringify(debt));
    if (d.done) return d;
    if (id && (d.payments || []).some(function (x) { return x.id === id; })) return d;
    var full = dueAmount(d);
    var amt = amount == null ? full : round2(+amount);
    if (!(amt > 0)) return d;
    var snap = snapshot(d);
    d.balance = round2(Math.max(0, d.balance - amt));
    var kind = amt + EPS >= full ? 'tam' : 'kismi';
    if (d.plan !== 'tek' && d.amount > 0) {
      d.periodPaid = round2((d.periodPaid || 0) + amt);
      var guard = 0;
      while (d.periodPaid + EPS >= d.amount && guard++ < 1000) {
        d.periodPaid = round2(d.periodPaid - d.amount);
        d.paidCount += 1;
        d.nextDue = nextPeriod(d);
        if (d.plan === 'taksit' && d.count > 0 && d.paidCount >= d.count) break;
        if (d.balance <= EPS) break;
      }
    }
    if (d.balance <= EPS || (d.plan === 'taksit' && d.count > 0 && d.paidCount >= d.count)) {
      d.done = true; d.balance = 0; d.periodPaid = 0; d.doneAt = date;
    }
    var rec = { id: id || ('p' + Date.now()), date: date, amount: amt, kind: kind, prev: snap };
    if (extra) Object.keys(extra).forEach(function (k) { if (!(k in rec)) rec[k] = extra[k]; });
    d.payments = (d.payments || []).concat([rec]);
    return d;
  }

  function undoLast(debt) {
    var d = JSON.parse(JSON.stringify(debt));
    if (!d.payments || !d.payments.length) return d;
    var p = d.payments.pop();
    var s = p.prev;
    if (!s || typeof s !== 'object') {   // önceki hâli yazılmamış eski/bozuk kayıt: yalnız tutar geri eklenir
      d.balance = round2((+d.balance || 0) + (+p.amount || 0));
      if (d.total < d.balance) d.total = d.balance;
      d.done = false; delete d.doneAt;
      if (d.plan === 'taksit' && d.count > 0 && d.paidCount >= d.count) d.paidCount = d.count - 1;
      return d;
    }
    d.balance = s.balance; d.paidCount = s.paidCount; d.nextDue = s.nextDue;
    d.periodPaid = s.periodPaid; d.done = s.done; d.doneAt = s.doneAt;
    return d;
  }

  /* ---------- Durum ve öncelik ---------- */
  function bucketOf(days) {
    if (days < 0) return 0;      // gecikmiş
    if (days <= 1) return 1;     // bugün / yarın
    if (days <= 7) return 2;     // bu hafta
    if (days <= 31) return 3;    // bu ay
    return 4;                    // daha sonra
  }
  function status(d, today) {
    var days = daysBetween(today, d.nextDue);
    return { days: days, overdue: days < 0, bucket: bucketOf(days), label: relLabel(days), due: dueAmount(d) };
  }

  function rateOf(d) { return d.rate == null ? -1 : d.rate; }
  function comparator(today, method) {
    return function (a, b) {
      var sa = status(a, today), sb = status(b, today);
      if (sa.bucket !== sb.bucket) return sa.bucket - sb.bucket;
      var byDate = sa.days - sb.days;
      var byRate = rateOf(b) - rateOf(a);
      var byBal = a.balance - b.balance;
      var order = method === 'faiz' ? [byRate, byDate, byBal]
        : method === 'bakiye' ? [byBal, byDate, byRate]
          : [byDate, byRate, byBal];
      for (var i = 0; i < order.length; i++) if (order[i] !== 0) return order[i];
      return String(a.name).localeCompare(String(b.name), 'tr');
    };
  }
  /* Eski "önce hangisi" sıralaması (yalnız geriye uyum için; arayüz artık onerilenSira kullanır) */
  function prioritize(debts, today, method) {
    return debts.filter(function (d) { return !d.done; }).slice().sort(comparator(today, method || 'tarih'));
  }

  /* ---------- Önerilen sıralama (tek, akıllı sıra) ----------
     Puan büyük olan önce gelir. Saf fonksiyon: yalnız borç ve bugünün tarihine bakar.
       · Gecikmiş borç           : 3000 + gecikme günü (en fazla 365)  → her zaman en üstte
       · Küçük borç (≤ 5.000 ₺)  : 2000 − kalan gün                    → en yakın tarihli küçük borç en önde
         (3 gün ya da daha az kalan büyük borç da bu gruba girer; günü gelen borç geride kalmaz)
       · Büyük borç (> 5.000 ₺)  : 600 × yakınlık + 400 × büyüklük    → 0–1000 arası
           yakınlık  = 7 ÷ (7 + kalan gün)        (bugün 1, bir hafta sonra 0,5, bir ay sonra ≈ 0,19)
           büyüklük  = log(bakiye ÷ 5.000) ÷ log(200)   (5.000 ₺ → 0, 1 milyon ₺ ve üstü → 1)
         Böylece büyük borç tarihi yaklaştıkça yukarı çıkar, büyük bakiye ise en sona atılmaz.
     Eşit puanda listedeki önceki sıra korunur (kararlı). */
  var KUCUK_BORC = 5000, ACIL_GUN = 3;
  /* rate verilirse dolar borcun bakiyesi TL'ye çevrilerek puanlanır (5.000 ₺ sınırı her birimde aynı kalır). */
  function siralamaPuani(d, today, rate) {
    var days = daysBetween(today, d.nextDue);
    var bal = Math.max(0, convert(+d.balance || 0, curOf(d), 'TRY', rate));
    if (days < 0) return 3000 + Math.min(-days, 365);
    if (bal <= KUCUK_BORC || days <= ACIL_GUN) return 2000 - Math.min(days, 999);
    var yakinlik = 7 / (7 + days);
    var buyukluk = Math.max(0, Math.min(1, Math.log(bal / KUCUK_BORC) / Math.log(200)));
    return 600 * yakinlik + 400 * buyukluk;
  }
  function onerilenSira(debts, today, rate) {
    return (debts || []).filter(function (d) { return !d.done; })
      .map(function (d, i) { return { d: d, i: i, p: siralamaPuani(d, today, rate) }; })
      .sort(function (a, b) { return (b.p - a.p) || (a.i - b.i); })
      .map(function (x) { return x.d; });
  }

  /* ---------- Ödeme tarihini değiştir (ek süre) ----------
     Yeni tarih hemen geçerli olur; eski tarih borcun geçmişinde not olarak kalır.
     Aylık/taksitli borçta yalnız bu dönemin tarihi değişir; sonraki aylar her zamanki güne döner. */
  function reschedule(debt, newDate, note, at, id) {
    var d = clone(debt);
    if (d.done || !isDate(newDate) || newDate === d.nextDue) return d;
    var rec = { id: id || ('e' + Date.now()), from: d.nextDue, to: newDate, at: isDate(at) ? at : newDate, note: String(note || '').trim().slice(0, 80) };
    if (d.plan === 'tek') { rec.fromDue = d.dueDate || d.nextDue; d.dueDate = newDate; }
    d.nextDue = newDate;
    d.dateChanges = (d.dateChanges || []).concat([rec]);
    return d;
  }
  /* Yalnız en son tarih değişikliği, arada ödeme yapılmadıysa geri alınabilir. */
  function canUndoReschedule(d) {
    var ch = d && d.dateChanges;
    return !!(ch && ch.length && !d.done && ch[ch.length - 1].to === d.nextDue);
  }
  function undoReschedule(debt) {
    var d = clone(debt);
    if (!canUndoReschedule(d)) return d;
    var rec = d.dateChanges.pop();
    d.nextDue = rec.from;
    if (d.plan === 'tek') d.dueDate = rec.fromDue || rec.from;
    if (!d.dateChanges.length) delete d.dateChanges;
    return d;
  }

  /* ---------- Gelecek ödemeler ---------- */
  function schedule(d, endDate, maxN) {
    var out = [];
    if (d.done) return out;
    if (d.plan === 'tek' || !d.amount) {
      if (!endDate || d.nextDue <= endDate) out.push({ id: d.id, date: d.nextDue, amount: round2(d.balance), no: null });
      return out;
    }
    var bal = d.balance, date = d.nextDue, k = d.paidCount, first = true, n = 0;
    while (bal > EPS && n < (maxN || 600)) {
      if (endDate && date > endDate) break;
      if (d.plan === 'taksit' && d.count > 0 && k >= d.count) break;
      var amt = round2(Math.min(first ? d.amount - (d.periodPaid || 0) : d.amount, bal));
      if (d.plan === 'taksit' && d.count > 0 && k === d.count - 1) amt = round2(bal); // son taksit kalanı kapatır
      out.push({ id: d.id, date: date, amount: amt, no: k + 1 });
      bal = round2(bal - amt); k += 1; first = false; n += 1;
      date = n === 1 ? nextPeriod(d) : addMonths(date, 1, d.day);
    }
    return out;
  }

  function upcoming(debts, today, days) {
    var end = addDays(today, days == null ? 60 : days);
    var all = [];
    debts.forEach(function (d) {
      schedule(d, end).forEach(function (e) {
        e.debt = d; e.overdue = e.date < today; all.push(e);
      });
    });
    all.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount; });
    var groups = [], map = {};
    all.forEach(function (e) {
      var key = e.overdue ? 'gecikmis' : monthKey(e.date);
      if (!map[key]) { map[key] = { key: key, title: e.overdue ? 'Gecikmiş' : fmtMonthYear(e.date), total: 0, items: [] }; groups.push(map[key]); }
      map[key].items.push(e); map[key].total = round2(map[key].total + e.amount);
    });
    return groups;
  }

  function payoffDate(d) {
    if (d.done) return null;
    var s = schedule(d, null, 600);
    return s.length ? s[s.length - 1].date : d.nextDue;
  }

  function summary(debts, today) {
    var active = debts.filter(function (d) { return !d.done; });
    var mk = monthKey(today);
    var total = 0, dueMonth = 0, paidMonth = 0, overdue = 0, orig = 0, paidAll = 0, last = null;
    debts.forEach(function (d) {
      (d.payments || []).forEach(function (p) { if (monthKey(p.date) === mk) paidMonth += p.amount; });
      orig += d.total; paidAll += d.total - d.balance;
    });
    active.forEach(function (d) {
      total += d.balance;
      var st = status(d, today);
      if (st.overdue) overdue++;
      if (monthKey(d.nextDue) <= mk) dueMonth += st.due;
      var pd = payoffDate(d);
      if (pd && (!last || pd > last)) last = pd;
    });
    return {
      total: round2(total), dueMonth: round2(dueMonth), paidMonth: round2(paidMonth), overdue: overdue,
      activeCount: active.length, doneCount: debts.length - active.length,
      progress: orig > 0 ? Math.max(0, Math.min(1, paidAll / orig)) : 0,
      debtFreeDate: last, monthsLeft: last ? Math.max(0, monthsDiff(today, last)) : 0
    };
  }

  function progressOf(d) {
    if (d.plan === 'taksit' && d.count > 0) return Math.min(1, d.paidCount / d.count);
    return d.total > 0 ? Math.max(0, Math.min(1, (d.total - d.balance) / d.total)) : 0;
  }

  /* Bugün ödenmesi gereken / gecikmiş sayısı (rozet için) */
  function badgeCount(debts, today) {
    return debts.filter(function (d) { return !d.done && daysBetween(today, d.nextDue) <= 0; }).length;
  }

  /* Final koşulu: aktif (kalan>0) borç yok ve en az bir borç tamamen bitmiş */
  function isDebtFree(debts) {
    var anyDone = false;
    for (var i = 0; i < debts.length; i++) {
      if (!debts[i].done && (debts[i].balance > EPS || debts[i].amtPending)) return false;
      if (debts[i].done) anyDone = true;
    }
    return anyDone;
  }

  /* =====================================================================
     PARA: kasa, gelir, harcama, planlı harcama
     Bütün tutarlar KURUŞ cinsinden TAM SAYI tutulur (12,50 ₺ = 1250).
     Böylece 0,1 + 0,2 gibi kayan nokta hataları hiç oluşmaz.
     Kasa hiçbir yerde ayrıca saklanmaz; her seferinde kayıtlardan hesaplanır:
       kasa = elle düzeltmeler + gelen gelirler − harcamalar − kasadan ödenen borçlar
     Bu yüzden silme, düzenleme ve geri almada kasa kendiliğinden doğru kalır.
     ===================================================================== */
  var DATA_VERSION = 6;   // 6: düzenli borç şablonları (recurring) · 3: borçta isteğe bağlı para birimi (cur: 'USD') · 4: gelir, harcama ve planda da; eski kayıtlar değişmeden TL kalır · 5: borçta başlangıç tarihi (start)
  var MAX_K = 10000000000; // 100.000.000,00 ₺
  var CATS = [
    { id: 'market', label: 'Market' }, { id: 'yemek', label: 'Yemek' }, { id: 'ulasim', label: 'Ulaşım' },
    { id: 'fatura', label: 'Fatura' }, { id: 'eglence', label: 'Eğlence' }, { id: 'diger', label: 'Diğer' }
  ];
  function catLabel(id) { for (var i = 0; i < CATS.length; i++) if (CATS[i].id === id) return CATS[i].label; return 'Diğer'; }
  function catOf(id) { for (var i = 0; i < CATS.length; i++) if (CATS[i].id === id) return id; return 'diger'; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function isK(n) { return typeof n === 'number' && isFinite(n) && Math.floor(n) === n; }
  /* TL (ondalıklı, borç kayıtlarındaki gibi) → kuruş */
  function toK(tl) { var x = +tl || 0; return Math.round(x * 100 + (x >= 0 ? 1e-6 : -1e-6)); }
  function fmtK(k, short, cur) {
    k = Math.round(+k || 0);
    var neg = k < 0, a = Math.abs(k);
    var whole = Math.floor(a / 100), dec = a % 100;
    var s = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '-' : '') + s + (short && dec === 0 ? '' : ',' + pad(dec)) + ' ' + curSym(cur);
  }

  /* Kullanıcının yazdığı tutarı kuruşa çevirir. { k: 125050 } ya da { err: 'sade mesaj' } döner.
     "1.250,50" · "1250,5" · "1250.5" · "1.250" (= bin iki yüz elli) · "1,250.50" hepsi doğru okunur. */
  var ERR_BAD = 'Sadece rakam yaz. Örnek: 1.250,50';
  function readMoney(v, opts) {
    opts = opts || {};
    if (typeof v === 'number') { if (!isFinite(v)) return { err: ERR_BAD }; v = String(v); }
    var s = String(v == null ? '' : v).replace(/[\s ₺$]/g, '').replace(/tl/gi, '');
    if (!s) return { err: 'Bir tutar yaz.' };
    var neg = false;
    if (s.charAt(0) === '-' || s.charAt(0) === '−') { neg = true; s = s.slice(1); }
    else if (s.charAt(0) === '+') s = s.slice(1);
    if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return { err: ERR_BAD };
    var lc = s.lastIndexOf(','), ld = s.lastIndexOf('.'), sep = null;
    if (lc >= 0 && ld >= 0) sep = lc > ld ? ',' : '.';
    else if (lc >= 0) sep = s.indexOf(',') === lc ? ',' : null;          // tek virgül = kuruş, çok virgül = binlik
    else if (ld >= 0) sep = (s.split('.').length === 2 && !/^[1-9]\d{0,2}\.\d{3}$/.test(s)) ? '.' : null; // "1.500" = bin beş yüz
    var intPart = s, decPart = '';
    if (sep) { var i = s.lastIndexOf(sep); intPart = s.slice(0, i); decPart = s.slice(i + 1); }
    var thou = sep === ',' ? '.' : sep === '.' ? ',' : (lc >= 0 ? ',' : '.');
    if (decPart.length > 2) return { err: 'Virgülden sonra en çok 2 rakam olur. Örnek: 12,50' };
    if (!/^\d*$/.test(decPart)) return { err: ERR_BAD };
    if (!intPart) intPart = '0';
    var groups = intPart.split(thou);
    if (groups.length > 1) {
      if (!/^\d{1,3}$/.test(groups[0])) return { err: ERR_BAD };
      for (var g = 1; g < groups.length; g++) if (!/^\d{3}$/.test(groups[g])) return { err: ERR_BAD };
    }
    var digits = groups.join('');
    if (!/^\d+$/.test(digits)) return { err: ERR_BAD };
    digits = digits.replace(/^0+(?=\d)/, '');
    if (digits.length > 9) return { err: 'Bu tutar çok büyük. En çok 100 milyon ₺ yazabilirsin.' };
    var k = parseInt(digits, 10) * 100 + (decPart ? parseInt((decPart + '0').slice(0, 2), 10) : 0);
    if (k > MAX_K) return { err: 'Bu tutar çok büyük. En çok 100 milyon ₺ yazabilirsin.' };
    if (neg && k > 0) { if (!opts.allowNeg) return { err: 'Eksi (−) tutar yazılamaz.' }; k = -k; }
    if (k === 0 && !opts.allowZero) return { err: 'Tutar sıfırdan büyük olmalı.' };
    return { k: k };
  }

  /* ---------- Kayıt doğrulama ---------- */
  var TX_KINDS = ['gelir', 'harcama', 'duzeltme'];
  function validTx(t) {
    return !!t && typeof t === 'object' && !!t.id && TX_KINDS.indexOf(t.kind) >= 0 && isK(t.amount) && isDate(t.date) &&
      (t.kind === 'duzeltme' ? t.amount !== 0 : t.amount > 0) && Math.abs(t.amount) <= MAX_K * 2 && validTxCur(t);
  }
  function okCur(c) { return c == null || c === 'USD'; }
  function validTxCur(t) {
    if (t.cur == null) return true;
    return t.cur === 'USD' && (t.kind === 'gelir' || t.kind === 'harcama') && isK(t.usd) && t.usd > 0 && validRate(t.rate);
  }
  function validIncome(x) {
    return !!x && typeof x === 'object' && !!x.id && !!x.name && isK(x.amount) && x.amount > 0 && (x.kind === 'aylik' || x.kind === 'tek') && isDate(x.nextDate) &&
      (x.kind === 'tek' || (x.day >= 1 && x.day <= 31)) && okCur(x.cur);
  }
  function validPlan(x) { return !!x && typeof x === 'object' && !!x.id && isK(x.amount) && x.amount > 0 && (x.date == null || x.date === '' || isDate(x.date)) && okCur(x.cur); }
  /* Kendi birimindeki kuruş/sent → TL kuruş (kur yoksa aynı sayı) */
  function kToTL(k, cur, rate) { return curCode(cur) === 'USD' && validRate(rate) ? Math.round((+k || 0) * rate) : (+k || 0); }
  /* Dolar tutarı (sent) o günkü kurla kasaya girecek hareket alanlarına çevirir */
  function usdTx(tx, usdK, rate) { tx.amount = Math.round(usdK * rate); tx.cur = 'USD'; tx.usd = usdK; tx.rate = rate; return tx; }

  function emptyBook() { return { tx: [], incomes: [], plans: [] }; }
  function bookOf(b) { b = b || {}; return { tx: clone(b.tx || []), incomes: clone(b.incomes || []), plans: clone(b.plans || []) }; }
  function findIn(arr, id) { for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i]; return null; }
  function hasMoney(b) { return !!b && ((b.tx || []).length + (b.incomes || []).length + (b.plans || []).length) > 0; }

  /* ---------- Kasa ---------- */
  function cashParts(book, debts, rate) {
    var r = { adjust: 0, income: 0, spend: 0, debt: 0 };
    ((book && book.tx) || []).forEach(function (t) {
      if (t.kind === 'gelir') r.income += t.amount;
      else if (t.kind === 'harcama') r.spend += t.amount;
      else if (t.kind === 'duzeltme') r.adjust += t.amount;
    });
    (debts || []).forEach(function (d) { (d.payments || []).forEach(function (p) { if (p.cash) r.debt += payK(d, p, rate); }); });
    r.cash = r.adjust + r.income - r.spend - r.debt;
    return r;
  }
  function cashK(book, debts, rate) { return cashParts(book, debts, rate).cash; }

  /* Kayıt ekle ya da (aynı id varsa) değiştir. Geçersiz kayıt eklenmez. */
  function upsertTx(book, tx) {
    var b = bookOf(book);
    if (!validTx(tx)) return b;
    var t = clone(tx);
    for (var i = 0; i < b.tx.length; i++) if (b.tx[i].id === t.id) { b.tx[i] = t; return b; }
    b.tx.push(t);
    return b;
  }
  function removeTx(book, id) { var b = bookOf(book); b.tx = b.tx.filter(function (t) { return t.id !== id; }); return b; }

  /* "Şu an elimde X var": aradaki fark bir düzeltme kaydı olarak yazılır (geçmiş korunur). */
  function setCash(book, debts, targetK, date, id, t, rate) {
    var b = bookOf(book);
    if (!isK(targetK) || Math.abs(targetK) > MAX_K) return b;
    var delta = targetK - cashK(b, debts, rate);
    if (delta === 0) return b;
    return upsertTx(b, { id: id, kind: 'duzeltme', amount: delta, target: targetK, date: date, t: t || 0 });
  }

  /* ---------- Gelirler ----------
     aylik: her ayın "day" günü (31 = ay sonu; kısa aylarda son güne kayar) · tek: bir kez, nextDate günü */
  function makeIncome(o, today) {
    var x = { id: o.id, name: String(o.name || '').trim().slice(0, 60), amount: o.amount, kind: o.kind === 'tek' ? 'tek' : 'aylik', done: !!o.done };
    if (o.cur === 'USD') x.cur = 'USD';   // TL gelirde alan hiç yazılmaz (eski kayıtlarla birebir aynı)
    if (o.skipped && o.skipped.length) x.skipped = o.skipped.slice(-24);
    if (o.createdAt) x.createdAt = o.createdAt;
    if (o.sample) x.sample = true;
    if (x.kind === 'aylik') {
      x.day = Math.min(31, Math.max(1, parseInt(o.day, 10) || 1));
      x.nextDate = isDate(o.nextDate) ? o.nextDate : firstDueFrom(today, x.day);
      x.done = false;
    } else {
      x.nextDate = isDate(o.nextDate) ? o.nextDate : today;
    }
    return x;
  }
  function upsertIncome(book, inc) {
    var b = bookOf(book);
    if (!validIncome(inc)) return b;
    for (var i = 0; i < b.incomes.length; i++) if (b.incomes[i].id === inc.id) { b.incomes[i] = clone(inc); return b; }
    b.incomes.push(clone(inc));
    return b;
  }
  function removeIncome(book, id) { var b = bookOf(book); b.incomes = b.incomes.filter(function (x) { return x.id !== id; }); return b; }

  /* "Geldi": tutar kasaya eklenir, gelir geçmişe yazılır; aylık gelir bir sonraki aya kayar.
     Aynı dönem için ikinci kez basılırsa hiçbir şey değişmez.
     amountK gelirin kendi birimindedir. Dolar gelir o günkü kurla (rate) TL olarak kasaya girer; kur yoksa işlem yapılmaz. */
  function receiveIncome(book, incomeId, date, txId, amountK, t, rate) {
    var b = bookOf(book), inc = findIn(b.incomes, incomeId);
    if (!inc || inc.done || !txId || findIn(b.tx, txId)) return b;
    var forDate = inc.nextDate;
    if (b.tx.some(function (x) { return x.kind === 'gelir' && x.incomeId === incomeId && x.forDate === forDate; })) return b;
    var amt = isK(amountK) && amountK > 0 ? amountK : inc.amount;
    var usd = curOf(inc) === 'USD';
    if (usd && !validRate(rate)) return b;
    var tx = { id: txId, kind: 'gelir', amount: amt, date: date, incomeId: incomeId, forDate: forDate, note: inc.name, t: t || 0 };
    if (usd) usdTx(tx, amt, rate);
    if (inc.sample) tx.sample = true;
    if (!validTx(tx)) return b;
    b.tx.push(tx);
    if (inc.kind === 'aylik') inc.nextDate = addMonths(forDate, 1, inc.day); else inc.done = true;
    return b;
  }
  /* "Bu sefer gelmedi": kasaya dokunmadan sıradaki tarihe geç */
  function skipIncome(book, incomeId, expectDate) {
    var b = bookOf(book), inc = findIn(b.incomes, incomeId);
    if (!inc || inc.done || (expectDate && inc.nextDate !== expectDate)) return b;
    inc.skipped = (inc.skipped || []).concat([inc.nextDate]).slice(-24);  // atlanan tarih not edilir (onarım geri getirmesin)
    if (inc.kind === 'aylik') inc.nextDate = addMonths(inc.nextDate, 1, inc.day); else inc.done = true;
    return b;
  }
  /* Aylık gelirin bugünden itibaren sıradaki tarihi (bugün dahil).
     "day" = 31 ayın son günüdür (Kasım'da 30, Şubat'ta 28/29). Bugün maaş günüyse bugün döner;
     yalnız o tarihin maaşı zaten "Geldi" denmiş ya da "gelmedi" diye atlanmışsa sonraki aya geçilir. */
  function nextIncomeDate(book, inc, day, today) {
    var d = firstDueFrom(today, day), n = 0;
    while (n++ < 24 && incomeHandled(book, inc, d)) d = addMonths(d, 1, day);
    return d;
  }
  function incomeHandled(book, inc, date) {
    if (!inc) return false;
    if ((inc.skipped || []).indexOf(date) >= 0) return true;
    return ((book && book.tx) || []).some(function (x) { return x.kind === 'gelir' && x.incomeId === inc.id && x.forDate === date; });
  }
  /* Onarım: eski sürümde gün değiştirilen (ör. "ay sonu" seçilen) maaş bir ay ileri atlanmış olabilir.
     Sıradaki tarih, bugünden sonraki ilk geçerli maaş gününden ilerideyse ve aradaki tarihler için ne "Geldi"
     ne "atla" kaydı varsa, tarih doğru güne geri çekilir. Değişen gelirlerin id'leri döner. */
  function healIncomes(book, today) {
    var b = bookOf(book), fixed = [];
    b.incomes.forEach(function (inc) {
      if (inc.kind !== 'aylik' || inc.done || !isDate(inc.nextDate)) return;
      var cand = nextIncomeDate(b, inc, inc.day, today);
      if (cand >= inc.nextDate) return;
      var between = false;
      ((b.tx) || []).forEach(function (x) { if (x.kind === 'gelir' && x.incomeId === inc.id && x.forDate >= cand && x.forDate < inc.nextDate) between = true; });
      (inc.skipped || []).forEach(function (s) { if (s >= cand && s < inc.nextDate) between = true; });
      if (between) return;
      inc.nextDate = cand; fixed.push(inc.id);
    });
    return { book: b, fixed: fixed };
  }
  function lastReceipt(book, incomeId) {
    var last = null;
    ((book && book.tx) || []).forEach(function (x) {
      if (x.kind === 'gelir' && x.incomeId === incomeId && (!last || x.forDate > last.forDate)) last = x;
    });
    return last;
  }
  /* Yalnız bir gelirin EN SON geleni geri alınabilir (sıra bozulmasın diye). */
  function canUndoIncome(book, txId) {
    var tx = findIn((book && book.tx) || [], txId);
    if (!tx || tx.kind !== 'gelir') return false;
    if (!tx.incomeId || !findIn(book.incomes || [], tx.incomeId)) return true;
    var last = lastReceipt(book, tx.incomeId);
    return !!last && last.id === txId;
  }
  /* Gelen geliri geri al: kayıt silinir (kasa geri düşer), gelir yeniden "bekleniyor" olur. */
  function undoIncome(book, txId) {
    var b = bookOf(book);
    if (!canUndoIncome(b, txId)) return b;
    var tx = findIn(b.tx, txId), inc = tx.incomeId ? findIn(b.incomes, tx.incomeId) : null;
    b.tx = b.tx.filter(function (x) { return x.id !== txId; });
    if (inc) { if (inc.kind === 'aylik') inc.nextDate = tx.forDate; else { inc.done = false; inc.nextDate = tx.forDate || inc.nextDate; } }
    return b;
  }
  /* Bir gelirin "before" tarihinden önceki (hariç) beklenen tarihleri; geçmişte kalıp işaretlenmeyenler de dahil */
  function incomeDates(inc, before) {
    var out = [];
    if (!inc || inc.done) return out;
    if (inc.kind !== 'aylik') { if (inc.nextDate < before) out.push(inc.nextDate); return out; }
    var d = inc.nextDate, n = 0;
    while (d < before && n++ < 400) { out.push(d); d = addMonths(d, 1, inc.day); }
    return out;
  }
  /* Ana gelir = TL karşılığı en büyük aylık gelir (maaş). */
  function mainIncome(incomes, rate) {
    var m = null, mv = 0;
    (incomes || []).forEach(function (x) {
      if (x.kind !== 'aylik' || x.done) return;
      var v = kToTL(x.amount, curOf(x), rate);
      if (!m || v > mv || (v === mv && x.nextDate < m.nextDate)) { m = x; mv = v; }
    });
    return m;
  }
  /* Dönem sonu: bugünden SONRAKİ ilk maaş günü (o gün yeni dönem başlar). Maaş yoksa gelecek ayın 1'i (ay sonuna kadar). */
  function periodEnd(incomes, today, rate) {
    var m = mainIncome(incomes, rate);
    if (!m) { var p = parse(today); return { end: addMonths(make(p.y, p.m, 1), 1, 1), main: null }; }
    var d = m.nextDate, n = 0;
    while (d <= today && n++ < 400) d = addMonths(d, 1, m.day);
    return { end: d, main: m };
  }

  /* ---------- Planlı harcama ("yapacağım harcama") ---------- */
  function upsertPlan(book, plan) {
    var b = bookOf(book);
    if (!validPlan(plan)) return b;
    for (var i = 0; i < b.plans.length; i++) if (b.plans[i].id === plan.id) { b.plans[i] = clone(plan); return b; }
    b.plans.push(clone(plan));
    return b;
  }
  function removePlan(book, id) { var b = bookOf(book); b.plans = b.plans.filter(function (x) { return x.id !== id; }); return b; }
  /* "Yapıldı": planlı harcama gerçek harcamaya dönüşür (kasadan düşer). İki kez basılırsa bir kez işlenir. */
  function completePlan(book, planId, date, txId, amountK, t, rate) {
    var b = bookOf(book), pl = findIn(b.plans, planId);
    if (!pl || !txId || findIn(b.tx, txId)) return b;
    var usd = curOf(pl) === 'USD';
    if (usd && !validRate(rate)) return b;
    var tx = { id: txId, kind: 'harcama', amount: isK(amountK) && amountK > 0 ? amountK : pl.amount, cat: catOf(pl.cat), note: pl.note || '', date: date, fromPlan: clone(pl), t: t || 0 };
    if (usd) usdTx(tx, tx.amount, rate);
    if (pl.sample) tx.sample = true;
    if (!validTx(tx)) return b;
    b.tx.push(tx);
    b.plans = b.plans.filter(function (x) { return x.id !== planId; });
    return b;
  }
  /* "Yapıldı"yı geri al: harcama silinir, plan geri gelir */
  function uncompletePlan(book, txId) {
    var b = bookOf(book), tx = findIn(b.tx, txId);
    if (!tx || !tx.fromPlan) return b;
    b.tx = b.tx.filter(function (x) { return x.id !== txId; });
    if (!findIn(b.plans, tx.fromPlan.id)) b.plans.push(clone(tx.fromPlan));
    return b;
  }

  /* ---------- Ne kadar harcayabilirim? ----------
     serbest = kasa + (sonraki maaşa kadar gelecek gelirler) − (o güne kadar ödenecek borçlar) − (planlı harcamalar)
     günlük  = serbest ÷ sonraki maaşa kalan gün (bugün dahil), kuruşu aşağı yuvarlanır (fazla harcatmaz) */
  function withOrig(o, src) { if (curOf(src) === 'USD') { o.cur = 'USD'; o.orig = src.amount; } return o; }
  function budget(book, debts, today, rate, recurring) {
    book = book || emptyBook();
    var pe = periodEnd(book.incomes, today, rate), end = pe.end, last = addDays(end, -1);
    var cash = cashK(book, debts, rate);
    var incomeItems = [], debtItems = [], planItems = [];
    // Dolar gelir ve planlar bugünkü kurla TL'ye çevrilerek hesaba girer (henüz kasaya girmedikleri için)
    (book.incomes || []).forEach(function (inc) {
      var tl = kToTL(inc.amount, curOf(inc), rate);
      incomeDates(inc, end).forEach(function (dt) { incomeItems.push({ id: inc.id, name: inc.name, date: dt, amount: tl, late: dt < today, main: pe.main && inc.id === pe.main.id, cur: curOf(inc), orig: inc.amount }); });
    });
    (debts || []).forEach(function (d) {
      if (d.done) return;
      schedule(d, last).forEach(function (e) { debtItems.push({ id: d.id, name: d.name, date: e.date, amount: toK(convert(e.amount, curOf(d), 'TRY', rate)), late: e.date < today, cur: curOf(d) }); });
    });
    // Düzenli borçların henüz listeye düşmemiş ayları da (sonraki maaşa kadar olanlar) hesaba katılır
    (recurring || []).forEach(function (tpl) {
      recurProjection(tpl, end).forEach(function (dt) { debtItems.push({ id: tpl.id, name: tpl.name, date: dt, amount: toK(convert(tpl.amount, curOf(tpl), 'TRY', rate)), late: false, cur: curOf(tpl), recur: true }); });
    });
    (book.plans || []).forEach(function (p) {
      if (!p.date || p.date < end) planItems.push({ id: p.id, name: p.note || catLabel(p.cat), date: p.date || null, amount: kToTL(p.amount, curOf(p), rate), cur: curOf(p), orig: p.amount });
    });
    function byDate(a, b) { return (a.date || '9999') < (b.date || '9999') ? -1 : (a.date || '9999') > (b.date || '9999') ? 1 : 0; }
    incomeItems.sort(byDate); debtItems.sort(byDate); planItems.sort(byDate);
    function sum(a) { return a.reduce(function (s, x) { return s + x.amount; }, 0); }
    var incomeK = sum(incomeItems), debtK = sum(debtItems), planK = sum(planItems);
    var free = cash + incomeK - debtK - planK;
    var days = Math.max(1, daysBetween(today, end));
    // Gösterilecek "sonraki maaş": maaş bugün ve henüz "Geldi" denmediyse bugündür (bir sonraki aya atlanmaz)
    var payDate = pe.main ? (pe.main.nextDate === today ? today : end) : null;
    return {
      cash: cash, incomeK: incomeK, debtK: debtK, planK: planK, free: free, days: days,
      daily: free > 0 ? Math.floor(free / days) : 0,
      end: end, last: last, main: pe.main ? clone(pe.main) : null,
      nextPay: pe.main ? withOrig({ date: payDate, days: daysBetween(today, payDate), amount: kToTL(pe.main.amount, curOf(pe.main), rate), name: pe.main.name }, pe.main) : null,
      pendingMain: pe.main && pe.main.nextDate <= today ? withOrig({ date: pe.main.nextDate, amount: kToTL(pe.main.amount, curOf(pe.main), rate), name: pe.main.name, id: pe.main.id }, pe.main) : null,
      incomeItems: incomeItems, debtItems: debtItems, planItems: planItems
    };
  }

  /* ---------- Ay özeti ---------- */
  function monthSummary(book, debts, ym, rate) {
    var r = { inK: 0, outK: 0, debtK: 0, netK: 0, cats: [], count: 0 }, cats = {};
    ((book && book.tx) || []).forEach(function (t) {
      if (t.date.slice(0, 7) !== ym) return;
      if (t.kind === 'gelir') { r.inK += t.amount; r.count++; }
      else if (t.kind === 'harcama') { r.outK += t.amount; r.count++; var c = catOf(t.cat); cats[c] = (cats[c] || 0) + t.amount; }
    });
    (debts || []).forEach(function (d) { (d.payments || []).forEach(function (p) { if (String(p.date).slice(0, 7) === ym) { r.debtK += payK(d, p, rate); r.count++; } }); });
    r.netK = r.inK - r.outK - r.debtK;
    r.cats = Object.keys(cats).map(function (c) { return { cat: c, label: catLabel(c), k: cats[c], share: r.outK ? cats[c] / r.outK : 0 }; })
      .sort(function (a, b) { return b.k - a.k || (a.label < b.label ? -1 : 1); });
    return r;
  }

  /* ---------- Hareketler (gelir, harcama, borç ödemesi, kasa düzeltmesi) ---------- */
  function movements(book, debts, filter, rate) {
    var out = [];
    filter = filter || 'hepsi';
    ((book && book.tx) || []).forEach(function (t) {
      var type = t.kind === 'duzeltme' ? 'duzeltme' : t.kind;
      out.push({ key: 'tx-' + t.id, type: type, id: t.id, date: t.date, t: t.t || 0, cat: t.kind === 'harcama' ? catOf(t.cat) : null,
        amount: t.kind === 'harcama' ? -t.amount : t.amount,
        title: t.kind === 'duzeltme' ? 'Kasa düzeltildi' : (t.note || (t.kind === 'gelir' ? 'Gelir' : catLabel(t.cat))),
        target: t.target, incomeId: t.incomeId || null, fromPlan: !!t.fromPlan,
        origCur: t.cur === 'USD' ? 'USD' : 'TRY', origK: t.cur === 'USD' ? (t.kind === 'harcama' ? -t.usd : t.usd) : null, txRate: t.rate || null });
    });
    (debts || []).forEach(function (d) {
      (d.payments || []).forEach(function (p, i) {
        out.push({ key: 'pay-' + d.id + '-' + (p.id || i), type: 'borc', id: p.id, debtId: d.id, date: p.date, t: p.t || 0, amount: -payK(d, p, rate), title: d.name, cash: !!p.cash, partial: p.kind === 'kismi',
          origCur: curOf(d), origAmount: p.amount });
      });
    });
    out = out.filter(function (x) {
      if (filter === 'gelir') return x.type === 'gelir';
      if (filter === 'harcama') return x.type === 'harcama';
      if (filter === 'borc') return x.type === 'borc';
      return true;
    });
    out.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (b.t - a.t); });
    return out;
  }

  /* =====================================================================
     DÜZENLİ BORÇ (1.8.0): her ay tekrarlayan fatura / kira / abonelik şablonu
     Şablon: { id, name, type, amount (kendi biriminde, ondalıklı) | varies: true (ay ay değişir),
               cur?: 'USD', day (1–31; kısa ayda ayın son günü), start, next (sıradaki üretilecek ödeme günü),
               last ('YYYY-AA', en son üretilen ay), paused, createdAt, note }
     Her ayın borcu, o ayın 1'inde ya da ödeme gününden 7 gün önce (hangisi erkense) normal bir "tek seferde"
     borç olarak listeye düşer. Borç kimliği şablon + aydan türetilir ('r-<şablon>-<YYYY-AA>'), ayrıca şablon
     son üretilen ayı tutar; böylece aynı ay için ikinci kayıt hiçbir koşulda oluşmaz (silinen de geri gelmez).
     Uygulama uzun süre açılmazsa kaçan aylar açılışta üretilir (kasaya hareket yazılmaz), en çok 12 ay geriye. */
  var RECUR_LEAD = 7, RECUR_MAX_BACK = 12;
  function recurGenDate(due) {
    var p = parse(due), first = make(p.y, p.m, 1), lead = addDays(due, -RECUR_LEAD);
    return lead < first ? lead : first;
  }
  function recurDebtId(tplId, due) { return 'r-' + tplId + '-' + monthKey(due); }
  function validRecur(x) {
    return !!x && typeof x === 'object' && !!x.id && !!x.name && x.day >= 1 && x.day <= 31 && Math.floor(x.day) === x.day &&
      isDate(x.start) && isDate(x.next) && okCur(x.cur) && (x.last == null || /^\d{4}-\d{2}$/.test(x.last)) &&
      (x.varies === true || (typeof x.amount === 'number' && isFinite(x.amount) && x.amount > 0));
  }
  /* Şablonun sıradaki ödeme günü: başlangıç ya da bugünden (hangisi sonraysa) itibaren ilk gün; üretilmiş aylar atlanır.
     Başlangıç geçmişteyse bu ayın günü geçmiş ödemesi üretilmez (zaten ödendi sayılır). */
  function recurNext(tpl, today) {
    var base = isDate(tpl.start) && tpl.start > today ? tpl.start : today;
    var d = firstDueFrom(base, tpl.day), n = 0;
    while (tpl.last && monthKey(d) <= tpl.last && n++ < 600) d = addMonths(d, 1, tpl.day);
    return d;
  }
  /* Formdan gelen bilgiyle yeni ya da düzenlenmiş şablon. Gün, başlangıç ya da durum değişince sıradaki tarih yeniden kurulur. */
  function makeRecur(o, today, old) {
    var x = { id: o.id, name: String(o.name || '').trim().slice(0, 60), type: o.type || 'fatura',
      day: Math.min(31, Math.max(1, parseInt(o.day, 10) || 1)), start: isDate(o.start) ? o.start : today, paused: !!o.paused };
    if (o.varies) x.varies = true; else x.amount = round2(+o.amount || 0);
    if (o.cur === 'USD') x.cur = 'USD';
    if (o.note) x.note = String(o.note).trim().slice(0, 200);
    x.createdAt = (old && old.createdAt) || o.createdAt || null;
    if (!x.createdAt) delete x.createdAt;
    if (old && old.last) x.last = old.last;
    var keep = old && isDate(old.next) && old.day === x.day && old.start === x.start && !old.paused && !x.paused;
    x.next = keep ? old.next : recurNext(x, today);
    return x;
  }
  /* Durdur / devam et. Devam edince durduğu sürede kaçan aylar üretilmez; sıradaki gün bugünden kurulur. */
  function setRecurPaused(tpl, paused, today) {
    var x = clone(tpl);
    x.paused = !!paused;
    if (!x.paused) x.next = recurNext(x, today);
    return x;
  }
  /* Bir ayın borç kaydı (normal "tek seferde" borç) */
  function recurDebt(tpl, due, at) {
    var gen = recurGenDate(due), st = gen < tpl.start ? tpl.start : gen;
    if (st > due) st = due;
    var amt = tpl.varies ? 0 : round2(tpl.amount);
    var d = { id: recurDebtId(tpl.id, due), name: tpl.name, type: tpl.type || 'fatura', plan: 'tek', total: amt, balance: amt,
      amount: 0, count: 0, paidCount: 0, periodPaid: 0, rate: null, nextDue: due, dueDate: due, start: st, payments: [], done: false,
      recurId: tpl.id, recurMonth: monthKey(due) };
    if (at) d.createdAt = at;
    if (tpl.cur === 'USD') d.cur = 'USD';
    if (tpl.varies) d.amtPending = true;
    if (tpl.note) d.note = tpl.note;
    return d;
  }
  /* Zamanı gelmiş ayların borçlarını üretir. Saf: yeni dizi döner; hiçbir şey değişmediyse changed = false.
     { recurring, debts, made: [borç id], skipped: (12 aydan eski, üretilmeden geçilen ay sayısı), changed } */
  function runRecurring(recurring, debts, today, at) {
    var tpls = clone(recurring || []), list = (debts || []).slice(), made = [], skipped = 0, changed = false;
    var ids = {};
    list.forEach(function (d) { if (d && d.id) ids[d.id] = true; if (d && d.recurId && d.recurMonth) ids['m:' + d.recurId + ':' + d.recurMonth] = true; });
    var oldest = addMonths(make(parse(today).y, parse(today).m, 1), -RECUR_MAX_BACK, 1);   // bu tarihten önceki aylar üretilmez
    tpls.forEach(function (tpl) {
      if (!validRecur(tpl) || tpl.paused) return;
      var guard = 0;
      while (recurGenDate(tpl.next) <= today && guard++ < 600) {
        var due = tpl.next, mk = monthKey(due), id = recurDebtId(tpl.id, due);
        if (!(tpl.last && mk <= tpl.last)) {
          if (due < oldest) skipped++;
          else if (!ids[id] && !ids['m:' + tpl.id + ':' + mk]) {
            var d = normalize(recurDebt(tpl, due, at), today);
            list.push(d); ids[id] = true; ids['m:' + tpl.id + ':' + mk] = true; made.push(id);
          }
          tpl.last = mk;
        }
        tpl.next = addMonths(due, 1, tpl.day);
        changed = true;
      }
    });
    return { recurring: tpls, debts: list, made: made, skipped: skipped, changed: changed };
  }
  /* Değişken tutarlı faturanın tutarı geldi: borç normal borca döner */
  function setPendingAmount(debt, amount) {
    var d = clone(debt), a = round2(+amount || 0);
    if (!d.amtPending || !(a > 0)) return d;
    d.total = a; d.balance = a; delete d.amtPending;
    return d;
  }
  /* Bir şablonun önümüzdeki ödemeleri (henüz listeye düşmemiş aylar; "harcayabileceğin para" hesabı için) */
  function recurProjection(tpl, before) {
    var out = [];
    if (!validRecur(tpl) || tpl.paused || tpl.varies) return out;
    var d = tpl.next, n = 0;
    while (d < before && n++ < 24) { out.push(d); d = addMonths(d, 1, tpl.day); }
    return out;
  }
  function recurDebtsOf(debts, tplId) {
    return (debts || []).filter(function (d) { return d && d.recurId === tplId; })
      .sort(function (a, b) { return a.nextDue < b.nextDue ? 1 : a.nextDue > b.nextDue ? -1 : 0; });
  }

  /* ---------- Bozuk kayıtlar: hiçbiri atılmaz ----------
     Onarılabilen borç en az dokunuşla açılır hâle gelir; anlaşılamayan kayıt listeden çıkar ama st.ayrilan içinde
     { yer, at, kayit } olarak durur (yedeklere de girer). Sağlam kayda hiç dokunulmaz. */
  function debtOk(d) {
    return !!d && typeof d === 'object' && !Array.isArray(d) && typeof d.id === 'string' && !!d.id && typeof d.name === 'string' && !!d.name &&
      ['taksit', 'aylik', 'tek'].indexOf(d.plan) >= 0 && isDate(d.nextDue) &&
      (d.payments === undefined || (Array.isArray(d.payments) && d.payments.every(function (p) { return !!p && typeof p === 'object' && isDate(p.date) && typeof p.amount === 'number' && isFinite(p.amount); }))) &&
      (d.balance === undefined || (typeof d.balance === 'number' && isFinite(d.balance))) && typeof d.total === 'number' && isFinite(d.total) &&
      (d.plan === 'tek' || (d.day >= 1 && d.day <= 31)) &&
      (d.dateChanges == null || (Array.isArray(d.dateChanges) && d.dateChanges.every(function (c) { return !!c && isDate(c.from) && isDate(c.to); }))) &&
      (d.recurId == null || /^\d{4}-\d{2}$/.test(d.recurMonth));
  }
  function repairDebt(d, i) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
    var o = clone(d), has = +o.total > 0 || +o.balance > 0 || o.name || (o.payments && o.payments.length);
    if (!has) return null;
    o.id = o.id ? String(o.id) : 'onar-' + i;
    o.name = o.name ? String(o.name) : 'Adsız borç';
    if (['taksit', 'aylik', 'tek'].indexOf(o.plan) < 0) o.plan = +o.count > 0 && +o.amount > 0 ? 'taksit' : +o.amount > 0 && o.day ? 'aylik' : 'tek';
    o.payments = (Array.isArray(o.payments) ? o.payments : []).filter(function (p) { return !!p && typeof p === 'object' && isDate(p.date) && isFinite(+p.amount); })
      .map(function (p) { p.amount = +p.amount; return p; });
    if (o.dateChanges != null) {
      o.dateChanges = (Array.isArray(o.dateChanges) ? o.dateChanges : []).filter(function (c) { return !!c && isDate(c.from) && isDate(c.to); });
      if (!o.dateChanges.length) delete o.dateChanges;
    }
    if (o.recurId != null && !/^\d{4}-\d{2}$/.test(o.recurMonth)) {
      if (isDate(o.nextDue)) o.recurMonth = monthKey(o.nextDue); else { delete o.recurId; delete o.recurMonth; }
    }
    ['total', 'balance'].forEach(function (k) { if (typeof o[k] !== 'number' || !isFinite(o[k])) { var n = o[k] == null || o[k] === '' ? NaN : +o[k]; if (isFinite(n)) o[k] = n; else delete o[k]; } });
    if (o.plan !== 'tek' && !(o.day >= 1 && o.day <= 31) && isDate(o.nextDue)) o.day = parse(o.nextDue).d;
    return normalize(o, isDate(o.start) ? o.start : todayStr());
  }
  function sweep(st) {
    var kenar = Array.isArray(st.ayrilan) ? st.ayrilan : [], once = kenar.length, ids = {};
    function ayir(yer, x) { kenar.push({ yer: yer, at: todayStr(), kayit: x === undefined ? null : x }); }
    st.debts = st.debts.map(function (d, i) {
      if (debtOk(d)) return d;
      ayir('debts', d);
      return repairDebt(d, i);
    }).filter(Boolean);
    st.debts.forEach(function (d) { while (ids[d.id]) d.id += '-2'; ids[d.id] = 1; });
    [['tx', validTx], ['incomes', validIncome], ['plans', validPlan], ['recurring', validRecur]].forEach(function (p) {
      st[p[0]] = (Array.isArray(st[p[0]]) ? st[p[0]] : []).filter(function (x) { if (p[1](x)) return true; ayir(p[0], x); return false; });
    });
    if (kenar.length) st.ayrilan = kenar;
    return kenar.length - once;
  }

  /* ---------- Veri göçü: eski sürüm (yalnız borçlar) → yeni yapı ---------- */
  function migrate(raw) {
    var st = raw && typeof raw === 'object' && !Array.isArray(raw) ? clone(raw) : {};
    var v = +st.version || 1;
    st.debts = Array.isArray(st.debts) ? st.debts : [];
    // Kasa (2) ve düzenli borç (6) listeleri yoksa boş eklenir. Bozuk kayıt atılmaz, kenara ayrılır (sweep).
    sweep(st);
    // 5: her borca başlangıç tarihi (yoksa kayıt gününden / mevcut takvimden çıkarılır; başka alana dokunulmaz)
    st.debts = st.debts.map(function (d) {
      if (!d || typeof d !== 'object' || isDate(d.start)) return d;
      var o = clone(d), s = inferStart(o);
      if (s) o.start = s; else delete o.start;
      return o;
    });
    st.version = Math.max(v, DATA_VERSION);
    return st;
  }

  /* ---------- Yedek doğrulama (eski yedekler: yalnız borç; yeni: borç + para) ---------- */
  function validateBackup(obj) {
    if (!obj || typeof obj !== 'object') return 'Dosya okunamadı.';
    if (obj.app !== 'borc-takip') return 'Bu dosya bir Borç Takip yedeği değil.';
    if (!Array.isArray(obj.debts)) return 'Yedekte borç listesi bulunamadı.';
    for (var i = 0; i < obj.debts.length; i++) {
      var d = obj.debts[i];
      if (!d || !d.id || !d.name || ['taksit', 'aylik', 'tek'].indexOf(d.plan) < 0 || !isDate(d.nextDue)) return 'Yedek dosyası bozuk görünüyor.';
      if (d.cur != null && d.cur !== 'USD' && d.cur !== 'TRY') return 'Yedek dosyası bozuk görünüyor.';
    }
    var parts = [['tx', validTx], ['incomes', validIncome], ['plans', validPlan], ['recurring', validRecur]];
    for (var j = 0; j < parts.length; j++) {
      var arr = obj[parts[j][0]];
      if (arr == null) continue;
      if (!Array.isArray(arr)) return 'Yedek dosyası bozuk görünüyor.';
      for (var k = 0; k < arr.length; k++) if (!parts[j][1](arr[k])) return 'Yedek dosyası bozuk görünüyor.';
    }
    return null;
  }

  /* Geri yüklenecek yedeği hazırla. Birkaç bozuk kayıt bütün yedeği geri çevirmez: sağlamlar yüklenir, bozuklar kenara ayrılır.
     { err } ya da { st } döner. */
  function readBackup(obj) {
    if (!obj || typeof obj !== 'object' || obj.app !== 'borc-takip' || !Array.isArray(obj.debts)) return { err: validateBackup(obj) || 'Dosya okunamadı.' };
    var once = Array.isArray(obj.ayrilan) ? obj.ayrilan.length : 0, st = migrate(obj);
    var dolu = st.debts.length + st.tx.length + st.incomes.length + st.plans.length + st.recurring.length;
    if (!dolu && (st.ayrilan || []).length > once) return { err: 'Yedek dosyası bozuk görünüyor.' };
    return { st: st };
  }

  /* ---------- Kur cevabını oku (ücretsiz, anahtarsız kaynaklar) ----------
     er: https://open.er-api.com/v6/latest/USD  · ff: https://api.frankfurter.dev/v1/latest?base=USD&symbols=TRY
     { rate, date } ya da null döner. Saçma değerler (0, NaN, aşırı uç) kabul edilmez. */
  function readRate(src, j) {
    if (!j || typeof j !== 'object' || !j.rates) return null;
    var r = +j.rates.TRY, date = null;
    if (src === 'er') {
      if (j.result && j.result !== 'success') return null;
      if (j.time_last_update_unix) { var t = new Date(j.time_last_update_unix * 1000); date = make(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }
    } else if (isDate(j.date)) date = j.date;
    if (!validRate(r) || r < 1) return null;
    return { rate: Math.round(r * 10000) / 10000, date: date };
  }

  var api = {
    AYLAR: AYLAR, AYLAR_KISA: AYLAR_KISA, round2: round2,
    parse: parse, make: make, isDate: isDate, todayStr: todayStr, daysInMonth: daysInMonth, daysBetween: daysBetween,
    addDays: addDays, addMonths: addMonths, firstDueFrom: firstDueFrom, monthsDiff: monthsDiff,
    fmtDate: fmtDate, fmtDayMonth: fmtDayMonth, fmtMonthYear: fmtMonthYear, fmtLong: fmtLong, fmtFull: fmtFull, relLabel: relLabel,
    installmentDate: installmentDate, passedInstallments: passedInstallments, nextDueFromStart: nextDueFromStart, inferStart: inferStart, startOf: startOf,
    fmtMoney: fmtMoney, parseAmount: parseAmount,
    normalize: normalize, dueAmount: dueAmount, applyPayment: applyPayment, undoLast: undoLast,
    status: status, bucketOf: bucketOf, prioritize: prioritize, siralamaPuani: siralamaPuani, onerilenSira: onerilenSira, KUCUK_BORC: KUCUK_BORC,
    nextPeriod: nextPeriod, debtOk: debtOk, reschedule: reschedule, canUndoReschedule: canUndoReschedule, undoReschedule: undoReschedule, schedule: schedule, upcoming: upcoming,
    payoffDate: payoffDate, summary: summary, progressOf: progressOf, badgeCount: badgeCount, isDebtFree: isDebtFree, validateBackup: validateBackup, readBackup: readBackup,
    // para
    DATA_VERSION: DATA_VERSION, MAX_K: MAX_K, CATS: CATS, catLabel: catLabel, catOf: catOf, toK: toK, fmtK: fmtK, readMoney: readMoney,
    validTx: validTx, validIncome: validIncome, validPlan: validPlan, emptyBook: emptyBook, bookOf: bookOf, hasMoney: hasMoney,
    cashParts: cashParts, cashK: cashK, upsertTx: upsertTx, removeTx: removeTx, setCash: setCash,
    makeIncome: makeIncome, upsertIncome: upsertIncome, removeIncome: removeIncome, receiveIncome: receiveIncome, skipIncome: skipIncome,
    lastReceipt: lastReceipt, canUndoIncome: canUndoIncome, undoIncome: undoIncome, incomeDates: incomeDates, mainIncome: mainIncome, periodEnd: periodEnd,
    upsertPlan: upsertPlan, removePlan: removePlan, completePlan: completePlan, uncompletePlan: uncompletePlan,
    budget: budget, monthSummary: monthSummary, movements: movements, migrate: migrate,
    nextIncomeDate: nextIncomeDate, healIncomes: healIncomes,
    // para birimi
    CURS: CURS, curCode: curCode, curSym: curSym, curOf: curOf, validRate: validRate, convert: convert, payK: payK, debtIn: debtIn, readRate: readRate,
    kToTL: kToTL, usdTx: usdTx,
    // düzenli borç
    RECUR_LEAD: RECUR_LEAD, RECUR_MAX_BACK: RECUR_MAX_BACK, recurGenDate: recurGenDate, recurDebtId: recurDebtId, validRecur: validRecur, recurNext: recurNext,
    makeRecur: makeRecur, setRecurPaused: setRecurPaused, recurDebt: recurDebt, runRecurring: runRecurring, setPendingAmount: setPendingAmount,
    recurProjection: recurProjection, recurDebtsOf: recurDebtsOf
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Logic = api;
})(this);
