/* Event infographic viewer. Uses curated event data and Pokémon artwork already in GO Field Notes.
   If a trusted direct infographic image URL is supplied as event.infographicUrl, display it alongside the summary. */
(function () {
  'use strict';
  var X = window.GODASH, G = window.GO;
  if (!X || !G) return;
  var esc = G.esc;
  /* The owner's private links (review.js). Their pictures exist only in this page's memory, for the PIN holder. */
  function privateLinks() { return window.GOPRIVATE ? window.GOPRIVATE.list() : []; }
  function privateImage(p) { var name = p.title || 'Infographic'; return { label: name, url: p.url, source: 'Private, only you', alt: name }; }
  function bareId(x) { return String(x || '').replace(/^[a-z]+:/, ''); }
  function safe(u) { if (window.GOPRIVATE && window.GOPRIVATE.has(u)) return u; return typeof u === 'string' && !(window.GOLIB && window.GOLIB.isPrivateLink(u)) && (/^https:\/\//.test(u) || /^\/img\/ext\/[\w.-]+$/.test(u) || /^\/infographics\/[\w.\/-]+$/.test(u)) ? u : ''; }
  var INFO = null, SEASON_INFO = {}, IMAGE_HASHES = new Map();
  var opener = null;
  /* Pictures you approved that the 2-hourly publish has not attached yet. Their image is already on the site and the decision is in
     the database, so they show on the event straight away; once published they come from event-info.json and drop out of this list. */
  var PENDING = [];
  /* fresh: skip the 30 s shared copy (after the owner saves a decision the old list would otherwise come back). */
  function loadPending(fresh) {
    var o = { fresh: !!fresh, init: { cache: fresh ? 'reload' : 'no-cache' } };
    return Promise.all([
      window.GOLIB.jsonOrNull('/infographic-queue.json', o).then(function (j) { return j || {}; }),
      window.GOLIB.jsonOrNull('/api/ig-decisions', o).then(function (j) { return j || {}; })
    ]).then(function (a) {
      var items = (a[0] && a[0].items) || [], dec = (a[1] && a[1].decisions) || [];
      if (Array.isArray(a[0].items)) {
        IMAGE_HASHES = new Map(items.filter(function (item) {
          return item && safe(item.image) && typeof item.imageHash === 'string' && /^[a-f0-9]{64}$/.test(item.imageHash);
        })
          .map(function (item) { return [item.image, item.imageHash]; }));
      }
      PENDING = [];
      dec.filter(function (d) { return d.status === 'approved'; }).forEach(function (d) {
        var it = items.filter(function (i) { return i.id === d.id; })[0];
        if (!it || !safe(it.image)) return;
        var ids = String(d.eventId || '').split(',').filter(Boolean), ts = String(d.eventTitle || '').split(' | ');
        (d.targets || []).filter(function (target) { return target.type === 'season'; }).forEach(function (target) {
          PENDING.push({ seasonId: target.seasonId, img: { label: it.title || 'Season infographic',
            url: it.image, source: it.creator || 'Community infographic', sourceUrl: GOLIB.publicLink(it.post), alt: it.title || 'Season infographic' } });
        });
        ids.forEach(function (id, n) {
          var title = ts[n] || id;
          PENDING.push({ eventId: id, eventTitle: title, img: { label: 'Infographic · ' + (it.creator || 'G47IX'), url: it.image, source: it.creator || 'G47IX', sourceUrl: window.GOLIB.publicLink(it.post), alt: title + ' infographic' } });
        });
      });
    });
  }
  function pendingFor(ev) {
    var bares = [ev.id].concat(ev.aliasIds || []).map(function (i) { return String(i || '').replace(/^[a-z]+:/, ''); });
    return PENDING.filter(function (p) { return p.eventId && bares.indexOf(String(p.eventId).replace(/^[a-z]+:/, '')) > -1; }).map(function (p) { return p.img; });
  }
  /* fresh: ignore what this page already loaded and ask the network again (the "Check infographic" button, and coming back to the app). */
  function loadInfo(fresh) {
    if (INFO && !fresh) return Promise.resolve(INFO);
    return Promise.all([
      /* A failed fetch (offline, server error, bad JSON) must not wipe what the page already has: null means "keep the old INFO". */
      window.GOLIB.jsonOrNull('/event-info.json', { fresh: !!fresh, init: { cache: fresh ? 'reload' : 'no-cache' } }),
      loadPending(fresh)
    ]).then(function (a) { var ev = a[0] && a[0].events; if (ev && typeof ev === 'object') { INFO = ev; SEASON_INFO = a[0].seasons || {}; } return INFO || {}; });
  }
  /* Every event the page knows, so the title fallback can tell "this is the next instance" from "this is the same event". */
  function otherEvents() {
    return [].concat(X.events() || [], X.regionalEvents ? X.regionalEvents() : [], X.worldEvents ? X.worldEvents() : []);
  }
  function uniqueImages(images) {
    var seen = new Set();
    return images.filter(function (image) {
      if (!image || !safe(image.url)) return false;
      var hash = IMAGE_HASHES.get(image.url), key = hash ? 'sha256:' + hash : image.url;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  function eventInfo(ev, all) {
    if (ev.season && ev.season.label === 'Season') {
      var entry = Object.prototype.hasOwnProperty.call(SEASON_INFO, ev.id) ? SEASON_INFO[ev.id] : {};
      var seasonImages = (entry.infographics || []).concat(PENDING.filter(function (p) { return p.seasonId === ev.id; }).map(function (p) { return p.img; }),
        privateLinks().filter(function (p) { return p.targets.some(function (t) { return t.type === 'season' && t.seasonId === ev.id; }); }).map(privateImage));
      return { infographics: uniqueImages(seasonImages) };
    }
    var bare = String(ev.id || '').replace(/^[a-z]+:/, '');
    var hit = (window.GODEDUPE && GODEDUPE.findEventInfo ? GODEDUPE.findEventInfo(ev, all, otherEvents()) : (all[ev.id] || all[bare])) || {};
    var bares = [ev.id].concat(ev.aliasIds || []).map(bareId);
    var extra = pendingFor(ev).concat(privateLinks().filter(function (p) { return p.eventIds.some(function (id) { return bares.indexOf(bareId(id)) > -1; }); }).map(privateImage));
    if (!hit.infographics && !extra.length) return hit;
    return Object.assign({}, hit, { infographics: uniqueImages((hit.infographics || []).concat(extra)) });
  }
  function evById(id) { return X.events().find(function (e) { return e.id === id; }) || (window.GOSEASON ? GOSEASON.events().find(function (e) { return e.id === id; }) : null) || (X.raidSlots ? X.raidSlots().filter(function (e) { return e.id === id; })[0] : null) || (X.worldEvents ? X.worldEvents().filter(function (e) { return e.id === id; })[0] : null) || (X.regionalEvents ? X.regionalEvents().filter(function (e) { return e.id === id; })[0] : null); }
  /* A direct Event Details shortcut is shown only for published or
     owner-approved poster URLs. Unknown and pending queue entries stay hidden. */
  function available(id) {
    var ev = evById(id);
    if (!ev) return Promise.resolve(false);
    return loadInfo().then(function (all) {
      var info = eventInfo(ev, all) || {};
      return !!((info.infographics || []).some(function (im) { return im && safe(im.url); }) ||
               safe(ev.infographicUrl || ev.infographic));
    }).catch(function () { return false; });
  }
  /* Card posters can be large originals from R2. Do not assign their URL until the
     44px card control is about to enter the viewport; hidden tabs stay network-idle. */
  function loadThumb(button) {
    var img = button.querySelector('img[data-thumb-src]');
    if (!img) return;
    var src = img.getAttribute('data-thumb-src');
    if (!src) return;
    img.removeAttribute('data-thumb-src');
    img.src = src;
  }
  var thumbObserver = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      thumbObserver.unobserve(entry.target);
      loadThumb(entry.target);
    });
  }, { rootMargin: '80px 0px' }) : null;
  /* The card button (data-igcard) shows what we know: a small picture of the infographic when there is one, or an always-on
     "Check infographic" button when there is not. Other buttons (details page, raid rows) keep the text button. */
  function cardThumbUrl(original) {
    var url = String(original || '');
    var prefixes = ['/infographics/', '/img/ext/'];
    for (var i = 0; i < prefixes.length; i++) {
      var prefix = prefixes[i];
      var relative = url.indexOf(prefix) === 0 ? url.slice(prefix.length) : '';
      if (relative && /^[\w./-]+$/.test(relative) && !/(^|\/)\.\.?($|\/)/.test(relative)) {
        return '/infographic-thumbs/' + prefix.slice(1) + relative + '.webp';
      }
      var absolutePrefix = 'https://pogo.michaelpuff.com' + prefix;
      relative = url.indexOf(absolutePrefix) === 0 ? url.slice(absolutePrefix.length) : '';
      if (relative && /^[\w./-]+$/.test(relative) && !/(^|\/)\.\.?($|\/)/.test(relative)) {
        return 'https://pogo.michaelpuff.com/infographic-thumbs/' + prefix.slice(1) + relative + '.webp';
      }
    }
    return url;
  }
  function cardButton(button, ev, id, thumb) {
    var name = ev ? ev.name : 'event';
    button.classList.remove('info-unavailable');
    button.disabled = false;
    button.removeAttribute('aria-disabled');
    button.hidden = false;
    var original = thumb;
    if (original && button.getAttribute('data-igbad') === original) original = '';
    var preview = original ? cardThumbUrl(original) : '';
    if (original && button.getAttribute('data-igfallback') === original) preview = original;
    if (preview) {
      button.classList.add('info-available', 'igthumb'); button.classList.remove('igcheck');
      button.removeAttribute('data-igcheck'); button.setAttribute('data-infographic', id);
      button.setAttribute('aria-label', 'Open infographic for ' + name); button.title = 'View infographic';
      var img = button.querySelector('img');
      var current = img && (img.getAttribute('data-thumb-url') || img.getAttribute('src'));
      if (!img || current !== preview) {
        if (thumbObserver) thumbObserver.unobserve(button);
        button.innerHTML = '';
        button.classList.add('igthumb-pending');
        img = document.createElement('img');
        img.setAttribute('loading', 'lazy'); img.setAttribute('decoding', 'async');
        img.setAttribute('fetchpriority', 'low'); img.setAttribute('width', '44'); img.setAttribute('height', '44');
        img.setAttribute('data-thumb-url', preview); img.setAttribute('data-thumb-src', preview);
        img.setAttribute('data-thumb-full', original); img.alt = '';
        img.addEventListener('load', function () { if (button.querySelector('img') === img) button.classList.remove('igthumb-pending'); });
        var requested = preview;
        img.addEventListener('error', function () {
          if (button.querySelector('img') !== img || img.getAttribute('data-thumb-url') !== requested) return;
          if (original && requested !== original) {
            button.setAttribute('data-igfallback', original);
            requested = original;
            img.setAttribute('data-thumb-url', original);
            img.setAttribute('data-thumb-src', original);
            loadThumb(button);
            return;
          }
          button.setAttribute('data-igbad', original || requested);
          cardButton(button, ev, id, '');
        });
        button.appendChild(img);
        if (thumbObserver) thumbObserver.observe(button);
        else loadThumb(button);
      } else if (img.hasAttribute('data-thumb-src') && thumbObserver) {
        thumbObserver.observe(button);
      }
    } else {
      if (thumbObserver) thumbObserver.unobserve(button);
      if (button.hasAttribute('data-ig-season-thumb')) { button.hidden = true; return; }
      button.classList.remove('info-available', 'igthumb', 'igthumb-pending'); button.classList.add('igcheck');
      button.removeAttribute('data-infographic'); button.setAttribute('data-igcheck', id);
      button.setAttribute('aria-label', 'Check for an infographic for ' + name); button.title = 'Look again for an infographic';
      if (button.getAttribute('data-igmsg') !== '1') button.textContent = 'Check infographic';
    }
  }
  function seasonGalleries(all) {
    document.querySelectorAll('[data-season-infographics]').forEach(function (slot) {
      var ev = evById(slot.getAttribute('data-season-infographics'));
      if (!ev || !ev.season || ev.season.label !== 'Season') return;
      var images = eventInfo(ev, all).infographics;
      slot.hidden = !images.length;
      var signature = JSON.stringify([ev.id, ev.name, images]);
      if (slot._seasonPosters === signature) return;
      slot._seasonPosters = signature;
      slot.textContent = '';
      if (!images.length) return;
      var heading = document.createElement('h3');
      heading.className = 'sec2';
      heading.textContent = 'Season infographics';
      var gallery = document.createElement('div');
      gallery.className = 'evd-season-posters';
      images.forEach(function (image) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'pill all';
        button.setAttribute('data-infographic', ev.id);
        button.setAttribute('data-season-poster', image.url);
        var thumbnail = document.createElement('img');
        thumbnail.alt = '';
        thumbnail.width = 44;
        thumbnail.height = 44;
        thumbnail.loading = 'lazy';
        thumbnail.decoding = 'async';
        var preview = cardThumbUrl(image.url);
        thumbnail.addEventListener('error', function () {
          if (preview === image.url) thumbnail.remove();
          else {
            preview = image.url;
            thumbnail.src = preview;
          }
        });
        thumbnail.src = preview;
        var label = document.createElement('span');
        label.textContent = image.alt || image.label || ev.name + ' infographic';
        if (image.source) {
          var source = document.createElement('small');
          source.textContent = image.source;
          label.appendChild(source);
        }
        button.append(thumbnail, label);
        gallery.appendChild(button);
      });
      slot.append(heading, gallery);
    });
  }
  function syncButtons(all) {
    seasonGalleries(all);
    var buttons = document.querySelectorAll('[data-infographic], [data-igcard]');
    Array.prototype.forEach.call(buttons, function (button) {
      if (button.hasAttribute('data-season-poster')) return;
      var id = button.getAttribute('data-igcard') || button.getAttribute('data-infographic');
      var ev = evById(id);
      var extra = ev ? eventInfo(ev, all) : {};
      var images = (extra.infographics || []).filter(function (item) { return item && safe(item.url); });
      var direct = ev && safe(ev.infographicUrl || ev.infographic);
      /* Every event opens something real. A published poster (green) when one is on file; otherwise the event's own
         picture from its Leek Duck / pokemongo.com page, with the bonuses and highlights below it. */
      var poster = !!(images.length || direct);
      if (button.hasAttribute('data-ig-season-thumb') && !poster) { button.hidden = true; return; }
      if (button.hasAttribute('data-igcard')) { cardButton(button, ev, id, poster ? (images[0] ? images[0].url : direct) : ''); return; }
      if (ev && ev.world) { button.hidden = !poster; if (poster) { button.textContent = '▧'; button.classList.add('info-available'); } return; }
      button.hidden = false;
      button.disabled = false;
      button.classList.toggle('info-available', poster);
      button.classList.remove('info-unavailable');
      button.textContent = '▧ Infographic';
      button.setAttribute('aria-label', 'Open infographic for ' + (ev ? ev.name : 'event'));
      button.setAttribute('aria-disabled', 'false');
      button.title = poster ? 'View published infographic' : 'View event picture and summary';
    });
  }
  /* The button keeps its button role; the result is read out through one hidden status region. The region is created at startup (a live
     region added at the moment of the first message is often not announced), and each message is set on a later tick after the text was
     cleared, so the same message twice in a row is read twice. Only announce() and clearLive() touch the region, and clearLive() acts only on the caller's own still-current message. */
  var announceTimer = 0, liveOwner = 0, liveSeq = 0;
  function liveRegion() {
    var r = document.getElementById('iglive');
    if (!r && document.body) { r = document.createElement('div'); r.id = 'iglive'; r.className = 'vh-live'; r.setAttribute('role', 'status'); r.setAttribute('aria-live', 'polite'); document.body.appendChild(r); }
    return r;
  }
  /* Returns a token naming this message, so its button can later clear it (and only it). The newest announce() always wins. */
  function announce(text) {
    var r = liveRegion(); if (!r) return 0;
    if (announceTimer) { clearTimeout(announceTimer); announceTimer = 0; }
    var token = liveOwner = ++liveSeq;
    r.textContent = '';
    announceTimer = setTimeout(function () { announceTimer = 0; r.textContent = text; }, 50);
    return token;
  }
  /* A button's release empties the region only if the message there (or still pending) is its own: a pending message of its own is cancelled
     before it lands, so a stale "No infographic found yet" is never left for browse-mode readers, and another button's current or pending message is never touched. */
  function clearLive(token) {
    var r = document.getElementById('iglive');
    if (!(r && token && liveOwner === token)) return;
    if (announceTimer) { clearTimeout(announceTimer); announceTimer = 0; }
    r.textContent = ''; liveOwner = 0;
  }
  /* Drop this button's own announcement (never another button's): used when its reset timer is cancelled or its check ends without a new message. */
  function releaseOwn(button) { var t = button._igToken; if (t) { clearLive(t); button._igToken = 0; } }
  /* "Check infographic": look again, ignoring everything this page already loaded. Found: open it. Not found: say so on the button. */
  function recheck(button) {
    var id = button.getAttribute('data-igcheck'), ev = evById(id);
    if (!ev || button.getAttribute('data-igbusy') === '1') return;
    if (button._igTimer) { clearTimeout(button._igTimer); button._igTimer = 0; button.removeAttribute('data-igmsg'); }
    releaseOwn(button);
    button.setAttribute('data-igbusy', '1'); button.textContent = 'Checking…';
    loadInfo(true).then(function (all) {
      button.removeAttribute('data-igbusy');
      var found = ((eventInfo(ev, all).infographics || []).some(function (i) { return i && safe(i.url); })) || !!safe(ev.infographicUrl || ev.infographic);
      syncButtons(all);
      releaseOwn(button);
      if (found) { open(id); return; }
      button.setAttribute('data-igmsg', '1'); button.textContent = 'No infographic found yet'; var token = button._igToken = announce('No infographic found yet');
      button._igTimer = setTimeout(function () { button._igTimer = 0; button.removeAttribute('data-igmsg'); button.textContent = 'Check infographic'; if (button._igToken === token) button._igToken = 0; clearLive(token); }, 3500);
    }).catch(function () { button.removeAttribute('data-igbusy'); button.removeAttribute('data-igmsg'); button.textContent = 'Check infographic'; releaseOwn(button); });
  }
  /* The owner just saved a review decision: look at the decision list again (not the shared copy) so the event sheet matches. */
  document.addEventListener('gofn-review-updated', function (e) { if (e.detail && e.detail.decided) loadPending(true).then(function () { if (INFO) syncButtons(INFO); }); });
  document.addEventListener('gofn-season-ready', function () { if (INFO) syncButtons(INFO); });
  document.addEventListener('gofn-private-links', function () {
    var o = document.getElementById('goinfo');
    /* An open picture that is no longer yours to see (unlinked, or signed out) is closed and removed. */
    if (o && o.querySelectorAll && Array.prototype.some.call(o.querySelectorAll('img[src^="blob:"]'), function (img) { return !safe(img.getAttribute('src')); })) { close(true); o.innerHTML = ''; }
    if (INFO) syncButtons(INFO);
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && INFO) loadInfo(true).then(function (all) { syncButtons(all); }); });
  function watchButtons() {
    loadInfo().then(function (all) {
      syncButtons(all);
      if (window.MutationObserver && !window.__goInfoButtonObserver) {
        window.__goInfoButtonObserver = new MutationObserver(function (mutations) {
          /* Ignore the button text/class/disabled mutations made by syncButtons itself.
             Only rescan when an event card or infographic button is newly inserted. */
          var addedCard = mutations.some(function (mutation) {
            return Array.prototype.some.call(mutation.addedNodes, function (node) {
              return node.nodeType === 1 && (node.matches('[data-infographic], [data-igcard], [data-season-infographics], .pc') || (node.querySelector && node.querySelector('[data-infographic], [data-igcard], [data-season-infographics], .pc')));
            });
          });
          if (addedCard) syncButtons(INFO || all);
        });
        window.__goInfoButtonObserver.observe(document.body, { childList: true, subtree: true });
      }
    });
  }
  function focusable(host) {
    return Array.prototype.slice.call(host.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')).filter(function (el) {
      return !el.closest('[hidden],[aria-hidden="true"]') && el.getClientRects().length > 0;
    });
  }
  function close(silent) {
    var o = document.getElementById('goinfo');
    if (!o || o.hidden) return;
    o.hidden = true;
    var detail = document.getElementById('evd');
    document.body.style.overflow = detail && !detail.hidden ? 'hidden' : '';
    var returnTo = opener;
    opener = null;
    if (returnTo && returnTo.isConnected && returnTo.focus) returnTo.focus();
    if (silent !== true && window.GONAV) window.GONAV.popped();
  }
  function open(id, from, chosen) {
    var ev = evById(id);
    if (!ev) return;
    opener = from || document.activeElement;
    loadInfo().then(function (allInfo) { return loadPending().then(function () { render(ev, eventInfo(ev, allInfo), chosen); }); });
  }
  function render(ev, extra, chosen) {
    var season = ev.season && ev.season.label === 'Season';
    var images = (extra.infographics || []).filter(function (x) { return x && safe(x.url); });
    if (season && !images.length) return;
    var k = X.kindOf(ev), host = document.getElementById('goinfo'), wasOpen = !!host && !host.hidden;
    if (!host) {
      host = document.createElement('div'); host.id = 'goinfo'; host.className = 'goinfo';
      host.setAttribute('role', 'dialog'); host.setAttribute('aria-modal', 'true'); host.setAttribute('aria-label', 'Event infographic');
      document.body.appendChild(host);
    }
    var mons = (ev.featured || []).filter(function (f, i, a) {
      return f && f.name && a.findIndex(function (x) { return x && x.name === f.name; }) === i;
    }).slice(0, 8);
    if (chosen) images.sort(function (a, b) { return Number(b.url === chosen) - Number(a.url === chosen); });
    var direct = safe(ev.infographicUrl || ev.infographic);
    if (!images.length && direct) images.push({ label: ev.name + ' infographic', url: direct, source: ev.source || 'Event source', sourceUrl: ev.link || '', alt: ev.name + ' infographic' });
    var link = safe(ev.link);
    var html = '<div class="goinfo-panel" style="--k:' + esc(k[1]) + ';--kf:' + esc(k[2]) + '">'
      + '<div class="goinfo-top"><b>' + (season ? 'Season infographics' : 'GO Field Notes · Event infographic') + '</b><button type="button" class="goinfo-close" data-infoclose aria-label="Close infographic">×</button></div>';
    if (images.length) html += images.map(function (im) { var sourceUrl = safe(im.sourceUrl); return '<section class="goinfo-poster"><div class="goinfo-poster-top">' + esc(im.label || 'Event infographic') + (im.source ? ' · ' + esc(im.source) : '') + '</div><img src="' + esc(im.url) + '" alt="' + esc(im.alt || (ev.name + ' event infographic')) + '" style="display:block;width:100%;height:auto;max-height:78vh;object-fit:contain" loading="lazy" decoding="async">' + (sourceUrl ? '<a class="goinfo-source" href="' + esc(sourceUrl) + '" target="_blank" rel="noopener noreferrer">View creator/source</a>' : '') + '</section>'; }).join('');
    html += '<div class="goinfo-art"><span class="goinfo-kind">' + esc(k[0]) + '</span><h2>' + esc(ev.name) + '</h2><p class="goinfo-date">' + esc(X.whenText(ev)) + '</p><p>' + esc(X.countdown(ev)) + '</p>';
    if (mons.length) html += '<div class="goinfo-pokemon">' + mons.map(function (f) {
      return '<div class="goinfo-mon">' + (X.monArt ? X.monArt(ev, f, 'ea') : G.art(f.name, 'ea')) + '<b>' + esc(f.name) + '</b>' + (f.costume ? '<small>Costume</small>' : '') + (f.shiny ? '<small>Shiny available</small>' : '') + '</div>';
    }).join('') + '</div>';
    if (!mons.length && X.specialArt) html += '<div class="goinfo-pokemon">' + X.specialArt(ev) + '</div>';
    html += '</div><div class="goinfo-sections">';
    if (ev.bonuses && ev.bonuses.length) html += '<section class="goinfo-section"><h3>Bonuses</h3><div class="goinfo-bonuses">' + ev.bonuses.map(G.bonusChip).join('') + '</div></section>';
    if (ev.notes && ev.notes.length) html += '<section class="goinfo-section"><h3>Event highlights</h3><ul>' + ev.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul></section>';
    html += '<section class="goinfo-section"><h3>More community graphics</h3><p class="goinfo-source"><a href="https://x.com/g47ix" target="_blank" rel="noopener noreferrer">G47IX on X</a> · <a href="https://www.instagram.com/g47ix" target="_blank" rel="noopener noreferrer">Instagram</a> · <a href="https://www.pokebattler.com/raids/guides" target="_blank" rel="noopener noreferrer">Pokebattler raid guides</a></p></section>';
    html += '<section class="goinfo-section"><h3>Remember</h3><p>Check the event details and source for changes, ticket requirements and exact bonuses.</p>'
      + '<p class="goinfo-source">' + esc(ev.source || 'GO Field Notes schedule') + (link ? ' · <a href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">Open source</a>' : '') + '</p></section></div></div>';
    host.setAttribute('aria-label', season ? 'Season infographics' : 'Event infographic');
    host.innerHTML = html; host.hidden = false; document.body.style.overflow = 'hidden';
    if (!wasOpen && window.GONAV) window.GONAV.push();
    var boss = ev.kind === 'raid' ? (ev.featured || []).filter(function (f) { return f && f.name && f.role !== 'shiny_form'; })[0] : null;
    if (!images.length && boss) {
      fetch('/api/guide?boss=' + encodeURIComponent(boss.name)).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
        var top = host.querySelector('.goinfo-top'); if (!d || !safe(d.url) || !top || host.hidden) return;
        var sec = document.createElement('section'); sec.className = 'goinfo-poster';
        sec.innerHTML = '<div class="goinfo-poster-top">Raid guide · ' + esc(boss.name) + ' · Pokebattler (CaptGoldfish)</div><img src="' + esc(d.url) + '" alt="' + esc(boss.name) + ' raid guide infographic" style="display:block;width:100%;height:auto;max-height:78vh;object-fit:contain" data-err="prm">' + (safe(d.page) ? '<a class="goinfo-source" href="' + esc(d.page) + '" target="_blank" rel="noopener noreferrer">Open the full guide on Pokebattler</a>' : '');
        host.querySelector('.goinfo-art') ? host.querySelector('.goinfo-art').parentNode.insertBefore(sec, host.querySelector('.goinfo-art')) : top.parentNode.appendChild(sec);
      }).catch(function () {});
    }
    var ogHost = link && /^https:\/\/(www\.)?(leekduck|pokemongo)\.com\//.test(link);
    if (!images.length && ogHost) {
      fetch('/api/og?u=' + encodeURIComponent(link)).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
        var top = host.querySelector('.goinfo-top'); if (!d || !top || host.hidden) return;
        var src = /leekduck/.test(link) ? 'Leek Duck' : 'pokemongo.com';
        var items = (d.graphics || []).filter(safe).map(function (u) { return { url: u, label: 'Infographic · ' + src }; });
        if (!items.length && safe(d.image)) items.push({ url: d.image, label: 'Event picture · ' + src });
        var anchor = top;
        items.forEach(function (im) {
          var sec = document.createElement('section'); sec.className = 'goinfo-poster';
          sec.innerHTML = '<div class="goinfo-poster-top">' + esc(im.label) + '</div><img src="' + esc(im.url) + '" alt="' + esc(ev.name) + '" style="display:block;width:100%;height:auto;max-height:78vh;object-fit:contain" data-err="prm"><a class="goinfo-source" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">Open the full event page</a>';
          anchor.parentNode.insertBefore(sec, anchor.nextSibling); anchor = sec;
        });
      }).catch(function () {});
    }
    var closeBtn = host.querySelector('[data-infoclose]'); if (closeBtn) closeBtn.focus();
  }
  document.addEventListener('click', function (e) {
    var c = e.target.closest && e.target.closest('[data-igcheck]');
    if (c) { e.preventDefault(); e.stopPropagation(); recheck(c); return; }
    var b = e.target.closest && e.target.closest('[data-infographic]');
    if (b) { e.preventDefault(); e.stopPropagation(); open(b.getAttribute('data-infographic'), b, b.getAttribute('data-season-poster')); return; }
    if (e.target.closest && e.target.closest('[data-infoclose]')) { close(); return; }
    var host = document.getElementById('goinfo');
    if (host && e.target === host) close();
  });
  document.addEventListener('keydown', function (e) {
    var host = document.getElementById('goinfo');
    if (!host || host.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    var items = focusable(host);
    if (!items.length) {
      e.preventDefault();
      var closeButton = host.querySelector('[data-infoclose]');
      if (closeButton) closeButton.focus();
      return;
    }
    var first = items[0], last = items[items.length - 1], active = document.activeElement;
    if (e.shiftKey && (active === first || !host.contains(active))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (active === last || !host.contains(active))) { e.preventDefault(); first.focus(); }
  }, true);
  if (document.body) liveRegion(); else document.addEventListener('DOMContentLoaded', liveRegion);
  watchButtons();
  window.GOINFOGRAPHIC = { open: open, close: close, available: available, refreshSeason: function () { return loadInfo().then(seasonGalleries); } };
  // Dynamically loaded scripts may finish after Event Details has opened.
  if (window.Event && typeof document.dispatchEvent === 'function') document.dispatchEvent(new window.Event('gofn-infographic-ready'));
})();
