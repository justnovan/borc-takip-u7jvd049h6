/* Borç Takip — final: bütün borçlar bitince kutlama ekranı + video */
(function () {
  'use strict';
  var L = window.Logic, S = window.Store;
  var VIDEO = 'media/final.mp4';
  var POSTER = 'media/final-kapak.jpg';
  var YT_ID = 'jJ7ejdc1v7I';
  var YT_URL = 'https://youtube.com/shorts/' + YT_ID;
  var el = null, autoTimer = null, confettiTimer = null;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(s) { return el ? el.querySelector(s) : null; }

  function stats() {
    var ds = S.debts(), paid = 0, done = 0, first = null;
    ds.forEach(function (d) {
      paid += Math.max(0, (d.total || 0) - (d.balance || 0));
      if (d.done) done++;
      var c = d.createdAt ? String(d.createdAt).slice(0, 10) : null;
      if (c && (!first || c < first)) first = c;
    });
    var months = first ? Math.max(0, L.monthsDiff(first, L.todayStr())) : 0;
    return { paid: L.round2(paid), done: done, months: months };
  }

  function confetti() {
    if (!el || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    var box = $('.final-confetti');
    if (!box) return;
    var colors = ['#FFFFFF', '#7FE8D6', '#F7D774', '#FFB4A2', '#B8F2E6'];
    var h = '';
    for (var i = 0; i < 26; i++) {
      var d = (Math.random() * 2.2).toFixed(2), dur = (2.4 + Math.random() * 1.6).toFixed(2);
      h += '<i style="left:' + Math.round(Math.random() * 100) + '%;background:' + colors[i % colors.length] +
        ';-webkit-animation-delay:' + d + 's;animation-delay:' + d + 's;-webkit-animation-duration:' + dur + 's;animation-duration:' + dur + 's"></i>';
    }
    box.innerHTML = h;
  }

  function show(opts) {
    opts = opts || {};
    close(true);
    var s = stats();
    el = document.createElement('div');
    el.className = 'final';
    el.setAttribute('data-test', 'final');
    el.innerHTML =
      '<div class="final-cele" data-test="final-kutlama">' +
      '<div class="final-confetti"></div>' +
      '<button class="final-x" data-fin="close" aria-label="Kapat"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<div class="final-inner">' +
      '<div class="medal"><div class="ring"></div><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></div>' +
      '<div class="final-kicker">' + (opts.preview ? 'ÖN İZLEME' : 'BAŞARDIN') + '</div>' +
      '<h1>Borçsuzsun!</h1>' +
      '<p>Bütün borçlarını kapattın.<br>Bu an tamamen senin.</p>' +
      (s.paid > 0 || s.done > 0
        ? '<div class="final-stats">' +
          '<div><b>' + esc(L.fmtMoney(s.paid)) + '</b><span>toplam ödedin</span></div>' +
          '<div><b>' + s.done + '</b><span>borç kapandı</span></div>' +
          (s.months > 0 ? '<div><b>' + s.months + ' ay</b><span>sürdü</span></div>' : '') +
          '</div>'
        : '<div class="final-gap"></div>') +
      '<button class="final-play" data-fin="play"><span class="pie"></span><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg>Finali izle</button>' +
      '<button class="final-later" data-fin="close">Sonra</button>' +
      '</div></div>' +
      '<div class="final-video hidden" data-test="final-video">' +
      '<div class="vid-box"></div>' +
      '<button class="final-x dark" data-fin="close" aria-label="Kapat"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
      '<button class="sound-hint hidden" data-fin="unmute"><svg viewBox="0 0 24 24"><path d="M4 9.5h4l5-4v13l-5-4H4zM16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11"/></svg>Sesi açmak için dokun</button>' +
      '<div class="end-card hidden"><h2>Borçsuz hayata hoş geldin.</h2>' +
      '<button class="final-play" data-fin="replay"><svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5"/></svg>Tekrar izle</button>' +
      '<button class="final-later" data-fin="close">Kapat</button></div>' +
      '</div>';
    document.body.appendChild(el);
    document.body.style.overflow = 'hidden';
    el.addEventListener('click', onClick);
    confetti();
    confettiTimer = setInterval(confetti, 4200);
    // Dokunulmazsa 5 sn sonra video sessiz başlar (iPhone sesli otomatik oynatmaya izin vermez)
    if (!opts.noAuto) autoTimer = setTimeout(function () { play(false); }, 5000);
  }

  function onClick(ev) {
    var b = ev.target.closest ? ev.target.closest('[data-fin]') : null;
    var a = b ? b.getAttribute('data-fin') : null;
    var v = $('video');
    if (!a && v && !$('.final-video').classList.contains('hidden')) { // videoya dokunma: ses aç / duraklat
      if (v.muted) unmute(); else if (v.paused) v.play(); else v.pause();
      return;
    }
    if (a === 'close') close();
    else if (a === 'play') play(true);
    else if (a === 'unmute') unmute();
    else if (a === 'replay') { $('.end-card').classList.add('hidden'); v.currentTime = 0; v.muted = false; v.play().catch(function () { }); }
  }

  function unmute() {
    var v = $('video'); if (!v) return;
    v.muted = false;
    if (v.paused) v.play().catch(function () { });
    $('.sound-hint').classList.add('hidden');
  }

  function play(withSound) {
    clearTimeout(autoTimer);
    if (!el) return;
    clearInterval(confettiTimer);
    $('.final-cele').classList.add('hidden');
    var wrap = $('.final-video');
    wrap.classList.remove('hidden');
    var box = $('.vid-box');
    if (!$('video') && !$('iframe')) {
      box.innerHTML = '<video playsinline webkit-playsinline preload="auto" poster="' + POSTER + '"' + (withSound ? '' : ' muted') + '>' +
        '<source src="' + VIDEO + '" type="video/mp4"></video>';
      var v = $('video');
      v.muted = !withSound;
      var src = v.querySelector('source');
      src.addEventListener('error', fallback);
      v.addEventListener('error', fallback);
      v.addEventListener('ended', function () { $('.end-card').classList.remove('hidden'); $('.sound-hint').classList.add('hidden'); });
    }
    var vid = $('video');
    if (!vid) return;
    function hint() { if (el && el.getAttribute('data-mode') !== 'youtube' && $('video')) $('.sound-hint').classList.remove('hidden'); }
    var p = vid.play();
    if (p && p.catch) p.catch(function () {
      if (!el || el.getAttribute('data-mode') === 'youtube') return;
      // Sesli başlatılamadıysa sessiz dene
      vid.muted = true; vid.play().catch(function () { });
      hint();
    });
    if (vid.muted) hint();
  }

  // Video oynatılamazsa: YouTube (çerezsiz) gömme + bağlantı
  function fallback() {
    if (!el || $('iframe')) return;
    var box = $('.vid-box');
    box.innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' + YT_ID + '?autoplay=1&playsinline=1&rel=0&modestbranding=1" title="Final" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>' +
      '<a class="yt-link" href="' + YT_URL + '" target="_blank" rel="noopener">YouTube\'da aç</a>';
    $('.sound-hint').classList.add('hidden');
    el.setAttribute('data-mode', 'youtube');
  }

  function close(instant) {
    clearTimeout(autoTimer); clearInterval(confettiTimer);
    if (!el) return;
    var e = el; el = null;
    var v = e.querySelector('video'); if (v) { try { v.pause(); } catch (x) { /* yok */ } }
    document.body.style.overflow = '';
    if (instant) { e.parentNode && e.parentNode.removeChild(e); return; }
    e.classList.add('closing');
    setTimeout(function () { e.parentNode && e.parentNode.removeChild(e); }, 260);
  }

  window.Final = { show: show, play: play, close: close, isOpen: function () { return !!el; }, fallback: fallback };
})();
