/* G47IX's weekly "what is on this week" picture, on the home page. public/weekly.json is written by scripts/g47ix-publish.mjs.
   Tap a picture to see it full size; tap again, press Esc or use the close button to go back. */
(function () {
  'use strict';
  var sec = document.getElementById('weekly-sec'), row = document.getElementById('weekly');
  if (!sec || !row) return;
  function safe(u) { return typeof u === 'string' && /^\/infographics\/[\w.\/-]+$/.test(u) ? u : ''; }
  var esc = window.GOLIB.esc;
  function day(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }); }
  var opener = null, published = [], groups = [];
  function close() {
    var box = document.getElementById('weekly-box'); if (!box) return;
    box.remove(); document.removeEventListener('keydown', onKey);
    if (opener && opener.focus) opener.focus();
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    var box = document.getElementById('weekly-box');
    if (!box) return;
    var focusable = Array.prototype.filter.call(box.querySelectorAll('a[href], button:not([disabled])'), function (el) {
      return el.getClientRects().length > 0;
    });
    if (!focusable.length) { e.preventDefault(); box.focus(); return; }
    var first = focusable[0], last = focusable[focusable.length - 1], active = document.activeElement;
    if (e.shiftKey && (active === first || !box.contains(active))) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && (active === last || !box.contains(active))) {
      e.preventDefault(); first.focus();
    }
  }
  function open(list, from) {
    var it = list[0]; opener = from; close();
    var box = document.createElement('div');
    box.id = 'weekly-box'; box.className = 'weekly-box'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', it.kind === 'month' ? 'Month at a glance' : 'Week at a glance');
    box.innerHTML = '<div class="weekly-bar"><span>' + esc(it.kind === 'month' ? 'This month' : 'This week') + (it.publishedAt ? ' · ' + esc(day(it.publishedAt)) : '') + '</span>'
      + (window.GOLIB.publicLink(it.post) ? '<a href="' + esc(window.GOLIB.publicLink(it.post)) + '" target="_blank" rel="noopener">Original post</a>' : '')
      + '<button type="button" class="weekly-x" aria-label="Close">✕</button></div>'
      + (list.some(function (x) { return x.private; }) ? '<small class="weekly-private">Private pictures here are shown only to you.</small>' : '')
      + '<div class="weekly-scroll">' + list.map(function (x) { return '<img src="' + esc(x.image) + '" alt="' + esc(x.title) + ': Pokémon GO overview">'; }).join('') + '</div>';
    box.addEventListener('click', function (e) { if (e.target === box || e.target.closest('.weekly-x') || e.target.tagName === 'IMG') close(); });
    document.body.appendChild(box); document.addEventListener('keydown', onKey);
    box.querySelector('.weekly-x').focus();
  }
  /* The owner's newest private week and month picture (review.js) joins the published ones, in this page only. */
  function privateItems() {
    var list = (window.GOPRIVATE ? window.GOPRIVATE.list() : []).slice().sort(function (a, b) { return String(b.publishedAt).localeCompare(String(a.publishedAt)); });
    return ['week', 'month'].map(function (kind) {
      var p = list.filter(function (x) { return x.status === kind; })[0];
      return p && { kind: kind, title: p.title || 'Infographic', image: p.url, publishedAt: p.publishedAt, private: true };
    }).filter(Boolean);
  }
  function render() {
    var items = published.concat(privateItems()).sort(function (a, b) { return String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')); });
    groups = [['week', 'This week', 'Week'], ['month', 'This month', 'Month']].map(function (g) {
      return { kind: g[0], label: g[1], items: items.filter(function (i) { return (i.kind || 'week') === g[0]; }) };
    }).filter(function (g) { return g.items.length; });
    row.innerHTML = groups.map(function (g, n) {
      var top = g.items[0];
      var age = top.publishedAt ? (Date.now() - new Date(top.publishedAt).getTime()) / 864e5 : 0;
      var stale = g.kind === 'week' ? age > 5 : age > 35;
      var when = (stale ? 'Published ' : '') + day(top.publishedAt);
      var mine = g.items.some(function (i) { return i.private; });
      return '<button type="button" class="weekly-card" data-n="' + n + '"><span><b>' + esc(g.label) + '</b><small' + (stale ? ' class="weekly-stale"' : '') + '>' + esc(when) + (g.items.length > 1 ? ' · ' + g.items.length + ' pictures' : '') + (stale ? ' · not updated yet' : '') + (mine ? ' · includes a private one' : '') + '</small></span></button>';
    }).join('');
    sec.hidden = !groups.length;
  }
  row.addEventListener('click', function (e) { var b = e.target.closest('.weekly-card'); if (b) open(groups[+b.getAttribute('data-n')].items, b); });
  document.addEventListener('gofn-private-links', function () {
    /* An open private picture that is no longer yours to see (unlinked, or signed out) is closed. */
    var box = document.getElementById('weekly-box');
    if (box && Array.prototype.some.call(box.querySelectorAll('img[src^="blob:"]'), function (img) { return !(window.GOPRIVATE && window.GOPRIVATE.has(img.getAttribute('src'))); })) close();
    render();
  });
  fetch('/weekly.json', { cache: 'no-cache' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    published = ((j && j.items) || []).filter(function (i) { return safe(i.image); });
    render();
  }).catch(function () { render(); /* offline: the card stays hidden unless there is a private picture */ });
})();
