/* Phase 2 dashboard: one event model feeding Priority Now, the Events timeline and calendar, rotation cards,
   collection opportunities and Saved/Followed. Loaded by app.js once its data is ready (window.GO).
   Data: /api/events when the source pipeline is switched on, otherwise data.json (the fallback). Nothing here writes to the server. */
(function () {
  var G = window.GO; if (!G) return;
  var D = G.D, esc = G.esc, art = G.art, MON = G.MON, DOW = G.DOW;
  function $(id) { return document.getElementById(id); }
  var CLOCK=window.GOEventClock;
  function pd(value){return CLOCK.parseDate(value);}
  function civil(d){return CLOCK.fields(d);}
  function atDate(y,m,d,h,min){return CLOCK.calendarDate(y,m,d,h,min);}
  // Preserve hydrated artwork and active controls when a secondary feed changes no visible content.
  function paintView(el,html){
    if(el._gofnHTML===html&&el._gofnFirst===el.firstChild)return false;
    el.innerHTML=html;el._gofnHTML=html;el._gofnFirst=el.firstChild;return true;
  }
  function now() { return new Date(); }
  function safeUrl(u) { return typeof u === 'string' && !(window.GOLIB && window.GOLIB.isPrivateLink(u)) && (/^https:\/\//.test(u) || /^\/img\/ext\/[\w.-]+$/.test(u)) ? u : ''; }
  function isOfficialUrl(u) { if (typeof u !== 'string') return false; try { var parsed = new URL(u), h = parsed.hostname.toLowerCase(); return parsed.protocol === 'https:' && !parsed.username && !parsed.password && (h === 'pokemongo.com' || /\.pokemongo\.com$/.test(h)); } catch (e) { return false; } }

  /* Raid hundo CP reference data (PvPoke Game Master, MIT); only exact known species/forms are labelled. */
  var CP_STATS = {}, CPMS = [], CP_READY = false;
  function cpKey(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
  function cpSpecies(name) {
    var n = String(name || '').trim();
    /* Raid cards may name a Mega/Primal/Max form, but hundo raid catch CP uses the
       base Pokémon's stats. Strip the form prefix before matching. */
    n = n.replace(/^(Mega|Super Mega|Primal|Dynamax|Gigantamax)\s+/i, '');
    /* Mega Charizard X/Y and Mega Mewtwo X/Y use their base species for raid catch CP. */
    n = n.replace(/\s+[XY]$/i, '');
    var key = cpKey(n);
    if (CP_STATS[key]) return CP_STATS[key];
    /* The event schedule uses regional adjective-first names; the source uses parenthesised form names. */
    var regional = key.match(/^(alolan|galarian|hisuian|paldean) (.+)$/);
    if (regional) return CP_STATS[cpKey(regional[2] + ' ' + '(' + regional[1] + ')')] || CP_STATS[cpKey(regional[2] + ' (' + regional[1] + ')')];
    return null;
  }
  function hundoCP(stats, level) {
    var cpm = CPMS[Math.round(level * 2) - 2];
    if (!stats || !cpm) return null;
    return Math.max(10, Math.floor((stats.attack + 15) * Math.sqrt(stats.defense + 15) * Math.sqrt(stats.stamina + 15) * cpm * cpm / 10));
  }
  function hundoPair(ev, f) {
    if (!CP_READY || (ev.kind !== 'raid' && ev.kind !== 'max') || !f || f.role === 'shiny_form' || f.costume) return null;
    var stats = cpSpecies(f.name);
    if (!stats) return null;
    var normal = hundoCP(stats, 20), boosted = hundoCP(stats, 25);
    if (normal === null || boosted === null) return null;
    return { n: normal, b: boosted };
  }
  /* Perfect-IV catch CP: level 20 normally, level 25 when weather boosted. */
  function hundoLabels(ev, f) {
    var h = hundoPair(ev, f); if (!h) return '';
    return '<span class="cp-pair"><span class="cp-chip" title="Perfect IV (15/15/15) raid catch CP; Mega and Primal encounters use the base Pokémon"><i>100% IV</i> ' + h.n.toLocaleString('en-AU') + '</span><span class="cp-chip wb" title="Perfect IV weather-boosted raid catch CP"><i>Boosted</i> ' + h.b.toLocaleString('en-AU') + '</span></span>';
  }
  /* One tidy block of CP numbers for a card: the boss(es) by name when there are several. */
  function cpRows(ev) {
    var seen = {}, rows = [];
    var featured = (ev && Array.isArray(ev.featured)) ? ev.featured : [];
    featured.forEach(function (f) {
      if (!f || typeof f.name !== 'string') return;
      var k = f.name.toLowerCase(); if (seen[k]) return; seen[k] = 1;
      var l = hundoLabels(ev, f); if (l) rows.push({ name: f.name, html: l });
    });
    if (!rows.length) return '';
    var many = rows.length > 1;
    return '<div class="cp-rows">' + rows.slice(0, 3).map(function (r) { return '<div class="cp-row">' + (many ? '<b>' + esc(r.name) + '</b>' : '<b>Catch CP</b>') + r.html + '</div>'; }).join('') + '</div>';
  }

  /* ---------- kinds: colour, label, one place ---------- */
  var KIND = {
    cd: ['Community Day', '#F76B15', '#1A0E04'], raid: ['Raids', '#D7373C', '#FFFFFF'], max: ['Max Battles', '#6E56CF', '#FFFFFF'],
    spot: ['Spotlight Hour', '#FFD43B', '#1D1700'], pvp: ['Battle League', '#3E63DD', '#FFFFFF'], person: ['In person', '#2B8A9E', '#06171B'], global: ['Global', '#2B8A9E', '#06171B'],
    debut: ['Debut', '#12A594', '#031F1B'], twitch: ['Twitch Drops', '#8B5CF6', '#0C0F14'], event: ['Event', '#5E6A80', '#FFFFFF']
  };
  var STATUS = { official_confirmed: 'Official', community_reported: 'Community reported', datamined: 'Datamined', conflicting: 'Conflicting' };
  var PIPE_KIND = { 'community-day': 'cd', 'raid-battles': 'raid', 'raid-hour': 'raid', 'raid-day': 'raid', 'raid-weekend': 'raid', 'elite-raids': 'raid', 'max-battles': 'max', 'max-mondays': 'max',
    'pokemon-spotlight-hour': 'spot', 'go-battle-league': 'pvp', 'wild-area': 'person', 'pokemon-go-tour': 'person', 'pokemon-go-fest': 'person', 'safari-zone': 'person', 'city-safari': 'person', 'ticketed-event': 'person', 'twitch-drops': 'twitch', 'twitch-drops-event': 'twitch' };

  // Event format is not eligibility: a Wild Area or GO Fest can be global.
  // The shared structured classifier decides (scope, venue, declared attendance); the title is never read.
  // A format default of 'person' with no venue, no declared attendance and no scope is therefore Global.
  function scopedKind(kind, name, scope, region, declared) {
    if (kind !== 'person') return kind;
    return LIB.attendanceOf({ scope: scope || '', location: region || '', attendance: declared ? 'in-person' : '' }) === 'global' ? 'global' : kind;
  }

  /* Calendar labels and boundaries follow the saved viewer zone, or the device by default. */
  function pad(n) { return ('0' + n).slice(-2); }
  function fmtD(d) { var p=civil(d);return DOW[p.weekday]+' '+p.day+' '+MON[p.month]; }
  /* A range that runs into another year names both years, so "Fri 22 May to Sun 11 Apr" cannot read as ending before it starts. */
  function fmtRangeD(a, b) { var pa=civil(a), pb=civil(b); return pa.year!==pb.year ? fmtD(a)+' '+pa.year+' to '+fmtD(b)+' '+pb.year : fmtD(a)+' to '+fmtD(b); }
  function fmtT(d) { var p=civil(d),h=p.hour,m=p.minute,ap=h>=12?'pm':'am';h=h%12||12;return h+(m?':'+pad(m):'')+' '+ap; }
  function dayKey(d) { return CLOCK.dayKey(d); }
  function startOfDay(d) { return CLOCK.startDay(d); }
  function addDays(d,n) { return CLOCK.addDays(d,n); }
  function dur(ms) {
    var m = Math.max(0, Math.round(ms / 60000));
    if (m < 60) return m + 'm';
    var h = Math.floor(m / 60); if (h < 24) return h + 'h' + (m % 60 && h < 6 ? ' ' + (m % 60) + 'm' : '');
    var d = Math.floor(h / 24); return d + 'd' + (h % 24 && d < 4 ? ' ' + (h % 24) + 'h' : '');
  }
  function phase(ev, t) { t = t || now(); return t >= ev.end ? 'ended' : t >= ev.start ? 'live' : 'soon'; }
  function countdown(ev, t) {
    t = t || now(); var p = phase(ev, t);
    if (p === 'ended') return 'Ended';
    if (p === 'live') return ev.long ? 'On now' : 'Live · ' + dur(ev.end - t) + ' left';
    var ms = ev.start - t;
    if (ms < 36e5 * 24 && startOfDay(ev.start).getTime() === startOfDay(t).getTime()) return 'Today · in ' + dur(ms);
    var tm = addDays(startOfDay(t), 1);
    if (startOfDay(ev.start).getTime() === tm.getTime()) return 'Tomorrow';
    return 'In ' + dur(ms);
  }
  function whenText(ev) {
    var a = ev.start, b = ev.end, sameDay = dayKey(a) === dayKey(b);
    if (ev.allDay) return sameDay ? fmtD(a) : fmtD(a) + ' to ' + fmtD(b);
    if (sameDay) return fmtD(a) + ', ' + fmtT(a) + ' to ' + fmtT(b);
    return fmtD(a) + ' ' + fmtT(a) + ' to ' + fmtD(b) + ' ' + fmtT(b);
  }
  function utcWhenText(ev) {
    function d(x) { return DOW[x.getUTCDay()] + ' ' + x.getUTCDate() + ' ' + MON[x.getUTCMonth()]; }
    function t(x) { var h=x.getUTCHours(),m=x.getUTCMinutes(),ap=h>=12?'pm':'am'; h=h%12||12; return h+(m?':'+pad(m):'')+' '+ap; }
    var a=ev.start,b=ev.end;
    return a.toISOString().slice(0,10)===b.toISOString().slice(0,10) ? d(a)+', '+t(a)+' to '+t(b)+' UTC' : d(a)+' '+t(a)+' to '+d(b)+' '+t(b)+' UTC';
  }
  function sourceClock(ev) {
    if (!ev.region || ev.utc || !ev.sourceStart) return '';
    return 'Listed clock: '+String(ev.sourceStart).replace('T',' ')+' (source timezone not supplied)';
  }
  function timeMeta(ev) {
    if(ev.universalModel&&ev.universalModel.schedule&&ev.universalModel.schedule.timeBasis!=='player-local')return whenText(ev)+' · '+CLOCK.viewerZone().replace(/_/g,' ');
    if (ev.utc) return 'Your time: '+whenText(ev)+' · UTC: '+utcWhenText(ev);
    if (ev.region && ev.sourceStart) return sourceClock(ev)+' · Cannot convert to your time without the source timezone';
    if (ev.scope === 'worldwide_local') return 'Your time: '+whenText(ev)+' · Local time in each region';
    return whenText(ev)+' · '+(ev.long ? '' : 'Local time (source timezone not specified)');
  }
  function signalTags(o) {
    var tags=(o.tags||[]).slice(), text=[o.name||'',(o.notes||[]).join(' '),(o.bonuses||[]).join(' ')].join(' ').toLowerCase();
    var featured=o.featured||[];
    function add(label){if(tags.indexOf(label)<0)tags.push(label);}
    if (/twitch[- ]?drops/.test((o.name||'').toLowerCase()) || o.kind==='twitch' || o.type==='twitch-drops' || o.type==='twitch-drops-event') add('Twitch Drops');
    if (o.kind==='cd' || o.type==='community-day' || /community day/i.test(o.name||'')) add('Community Day');
    if (o.kind==='max' || /max battle|dynamax|gigantamax/i.test(o.name||'')) add('Max Battles');
    if (o.kind==='raid' || /raid/i.test(o.name||'')) add('Raids');
    if (/\b(debuts?|debuting|new pok[eé]mon|new form)\b/.test(text)) add('Debut');
    if (/\bnew shiny\b|shiny debut|debut.{0,24}shiny/i.test(text)) add('New shiny');
    else if (/boosted shiny odds|higher chance of shiny|increased shiny odds|shiny odds (are )?boosted|boosted chance of shiny/i.test(text)) add('Boosted shiny odds');
    else if (tags.indexOf('Shiny')>-1 || featured.some(function(f){return f && (f.shiny || f.canBeShiny);}) || /shiny (available|eligible|odds|chance)|can be shiny/i.test(text)) add('Shiny available');
    if (/exclusive (fast |charged )?(attack|move)|exclusive move/i.test(text)) add('Exclusive move');
    if (/background/i.test(text) || featured.some(function(f){return f && /background/i.test(f.label||'');})) add('Background');
    if (featured.some(function(f){return f && f.costume;}) || /costume|costumed/i.test(text)) add('Costume');
    if (/\bshadow\b/i.test(text) || featured.some(function(f){return f && /^shadow\s/i.test(f.name||'');})) add('Shadow');
    if (/\bmega\b/i.test(text)) add('Mega');
    if (/\bprimal\b/i.test(text)) add('Primal');
    if (o.kind === 'person' || o.attendance === 'in-person') add('In person');
    if (/dynamax|gigantamax|max battle|max monday/i.test(text)) add('Dynamax');
    if (/max particle/i.test(text)) add('Max Particles');
    if (/power spot/i.test(text)) add('Power Spots');
    if (/transfer candy|candy from transferr?ing|transfer bonus/i.test(text)) add('Transfer candy');
    tags=tags.filter(function(t){return t!=='Shiny';});
    return tags;
  }

  /* ---------- the event model ---------- */
  function mkEvent(o) {
    var s = pd(o.s), e = pd(o.e);
    if (isNaN(s) || isNaN(e)) return null;
    o.start = s; o.end = e; o.sourceStart = o.s; o.sourceEnd = o.e;
    o.allDay = civil(s).hour === 0 && civil(s).minute === 0 && civil(e).hour === 23;
    o.long = e - s > 10 * 864e5;
    o.featured = (o.featured || []).filter(function (f) { return f && f.name; });
    o.bonuses = o.bonuses || [];
    o.notes = o.notes || [];
    // These recurring formats are defined in each player's local time, not a single global instant.
    if (!o.scope && (o.kind === 'cd' || o.kind === 'spot' || /\b(community day|spotlight hour|raid hour|max monday|hatch day)\b/i.test(o.name||''))) o.scope = 'worldwide_local';
    return o;
  }
  function fromData() {
    var out = [];
    (D.events || []).forEach(function (x) {
      var tags = x.tags || [], title = x.t || '', k = tags.some(function (t) { return /twitch\s*drops/i.test(t); }) || /twitch\s*drops/i.test(title) ? 'twitch' : tags.indexOf('Community Day') > -1 || /community day/i.test(title) ? 'cd' : tags.indexOf('Max Battles') > -1 || /max battle|dynamax|gigantamax|max monday/i.test(title) ? 'max' : tags.indexOf('Raids') > -1 || /\braids?\b|raid hour/i.test(title) ? 'raid' : tags.indexOf('In person') > -1 || /in-person|safari zone|city safari|go fest/i.test(title) ? 'person' : tags.indexOf('Debut') > -1 || /\bdebut\b/i.test(title) ? 'debut' : /spotlight hour/i.test(title) ? 'spot' : 'event';
      out.push(mkEvent({ id: 'cur:' + x.id, detailIds: x.detailIds || [], name: x.t, kind: scopedKind(k, x.t, x.scope, x.region || x.location, x.attendance === 'in-person' || x.inPerson === true || tags.indexOf('In person') > -1), img: x.img || '', artPageUrl: x.artSourceUrl || '', s: x.s, e: x.e, utc: x.utc === true || x.tzMode === 'utc', region: x.region || x.location || '', scope: x.scope || '', tags: signalTags({ name:x.t, kind:k, tags:tags, notes:x.p, bonuses:x.bonuses, featured:(x.art||[]).map(function(a){return typeof a==='string'?{name:a}:a;}) }), notes: x.p, bonuses: x.bonuses,
        featured: (x.art || []).map(function (a) { a = typeof a === 'string' ? { n: a } : a; return { name: a.n, costume: !!a.costume, shiny: !!a.shiny, label: a.label, asset: a.asset, role: 'featured' }; }),
        highlights: Array.isArray(x.highlights) ? x.highlights : [],
        status: x.status || (isOfficialUrl(safeUrl(x.sourceUrl)) ? 'official_confirmed' : 'community_reported'),
        source: x.source || (isOfficialUrl(safeUrl(x.sourceUrl)) ? 'Official Pokémon GO announcement' : 'Curated community calendar'),
        link: x.sourceUrl || '', infographicUrl: x.infographicUrl || x.infographic || '' }));
    });
    (D.spotlight || []).forEach(function (x) {
      out.push(mkEvent({ id: 'cur:spot-' + x.d, name: x.n + ' Spotlight Hour', kind: 'spot', s: x.d + 'T18:00', e: x.d + 'T19:00', scope: 'worldwide_local', bonuses: x.b ? [x.b] : [],
        featured: [{ name: x.n, role: 'spotlight' }], status: 'community_reported', source: 'Curated from Leek Duck and Pokémon GO Hub', link: '' }));
    });
    (D.raidHour || []).forEach(function (x) {
      out.push(mkEvent({ id: 'cur:rh-' + x.d, name: x.n + ' Raid Hour', kind: 'raid', s: x.d + 'T18:00', e: x.d + 'T19:00',
        featured: [{ name: x.n, role: 'raid_boss' }], status: 'community_reported', source: 'Curated from Leek Duck and Pokémon GO Hub', link: '' }));
    });
    return out.filter(Boolean);
  }
  function fromApi(list) {
    return list.map(function (x) {
      var link = safeUrl(x.link); (x.reports || []).forEach(function (r) { if (!link && safeUrl(r.link)) link = r.link; });
      var officialLink = isOfficialUrl(link);
      var reportedOfficial = (x.reports || []).some(function (r) { return r && isOfficialUrl(r.link); });
      var kind = scopedKind(PIPE_KIND[x.type] || 'event', x.name, x.scope, x.region, x.attendance === 'in-person' || x.inPerson === true);
      var featured = Array.isArray(x.featured) ? x.featured : [];
      var bonuses = Array.isArray(x.bonuses) ? x.bonuses : [];
      var name = x.type === 'raid-hour' && /^unannounced raid hour$/i.test(x.name) ? 'Raid Hour · boss to be announced' : x.name;
      return mkEvent({ id: x.id, aliasIds: Array.isArray(x.aliases) ? x.aliases : [], name: name, kind: kind, img: (typeof x.image === 'string' && /^https:\/\//.test(x.image)) ? x.image : '', artPageUrl: (x.imageProvenance && safeUrl(x.imageProvenance.sourceUrl)) || safeUrl(x.artSourceUrl) || link || '', s: x.start, e: x.end || x.start, bonuses: bonuses, featured: featured, highlights: Array.isArray(x.highlights) ? x.highlights : [], tags: signalTags({name:x.name,kind:kind,type:x.type,bonuses:bonuses,featured:featured}),
        status: (x.status === 'community_reported' && (officialLink || reportedOfficial)) ? 'official_confirmed' : x.status,
        source: officialLink ? 'Official Pokémon GO announcement' : (x.reports && x.reports[0] && x.reports[0].source === 'leekduck') ? 'Leek Duck' : (x.source || 'Leek Duck (community-reported)'), link: link,
        utc: x.tzMode === 'utc', region: x.region || '', scope: x.scope, conflict: x.conflict, infographicUrl: x.infographicUrl || x.infographic || '' });
    }).filter(Boolean);
  }
  /* The live feed can list one event twice (two reports with different ids). Same title and start within 6 hours: keep one card and
     pool what both know (featured Pokémon, bonuses, link, the better status). */
  function dedupeLive(list) {
    var keyOf = function (s) {
      var raw = String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/pok[eé]mon go/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
      if (raw.indexOf('orionid') >= 0 && raw.indexOf('minior') >= 0) return 'orionids minior debut';
      return window.GODEDUPE ? GODEDUPE.titleKey(s) : raw; /* word order, Part I / Part One, brackets: see dedupe.js */
    };
    var RANK = { official_confirmed: 3, community_reported: 1, conflicting: 0 }, out = [];
    function publisher(id) { return String(id||'').split(':').slice(0,-1).join(':'); }
    function sameSourceOccurrence(a,b) {
      var own=publisher(a.id);
      return !own||![b.id].concat(b.aliasIds||[]).some(function(id){return id!==a.id&&publisher(id)===own;});
    }
    list.forEach(function (x) {
      var k = keyOf(x.name), hit = null;
      for (var i = 0; i < out.length; i++) if (sameSourceOccurrence(x,out[i]) && (out[i].region||'')===(x.region||'') && keyOf(out[i].name) === k && Math.abs(+out[i].start - +x.start) <= 6 * 36e5 && Math.abs(+out[i].end - +x.end) <= 6 * 36e5) { hit = out[i]; break; }
      if (!hit) { out.push(x); return; }
      var seen = {}; (hit.featured || []).forEach(function (f) { seen[(f.name || '').toLowerCase()] = 1; });
      (x.featured || []).forEach(function (f) { var q = (f.name || '').toLowerCase(); if (!seen[q]) { (hit.featured = hit.featured || []).push(f); seen[q] = 1; } });
      hit.bonuses = Array.from(new Set((hit.bonuses || []).concat(x.bonuses || [])));
      hit.highlights = mergeHighlights(hit.highlights, x.highlights);
      if (!hit.link && x.link) hit.link = x.link;
      if (!hit.infographicUrl && x.infographicUrl) hit.infographicUrl = x.infographicUrl;
      hit.aliasIds = (hit.aliasIds || []).concat([x.id], x.aliasIds || []); /* so its pictures still find this card: see GODEDUPE.findEventInfo */
      if ((RANK[x.status] || 0) > (RANK[hit.status] || 0)) { hit.status = x.status; hit.source = x.source; }
    });
    return out;
  }
  var EV = [], usingApi = false, usingReadOnly = false;
  /* Set once the event list is final. Today's blocks wait for it, so an early empty render cannot flash and then jump. */
  var EV_READY = false;
  /* True once the settled universal catalogue has been folded into EV (dated catalogue-only events included), so
     "New since your last visit" never records a list that the catalogue grows a moment later. */
  var catalogueSynced = !window.GOEventRegistry;
  function syncUniversalCatalogue() {
    if(!EV_READY||!window.GOEventRegistry)return;
    var settledNow=!GOEventRegistry.settled||GOEventRegistry.settled();
    try{
    var ids=new Set(EV.flatMap(function(e){return [e.id].concat(e.aliasIds||[]);})),unknown=[];
    GOEventRegistry.events().forEach(function(model){
      var meta=model.internalValidation||{},redirects=meta.verifiedRedirectAliases||[];
      if(redirects.length){
        var retired=EV.filter(function(e){return redirects.indexOf(e.id)>=0;});
        var moved=GOEventRegistry.display(model);
        if(retired.length&&moved.instantKnown){
          EV=EV.filter(function(e){return redirects.indexOf(e.id)<0;});
          if(!EV.some(function(e){return e.id===model.eventId||e.id==='cur:'+model.eventId||(model.aliases||[]).indexOf(e.id)>=0;}))
            EV.push(Object.assign(moved,{aliasIds:model.aliases.slice()}));
        }
      }
      var matching=EV.find(function(e){return e.id===model.eventId||e.id==='cur:'+model.eventId||(model.aliases||[]).indexOf(e.id)>=0||(e.aliasIds||[]).indexOf(model.eventId)>=0;});
      /* The same event shows the same banner on Today as in Details: a curated card without art takes the catalogue record's verified image. */
      /* The feed's own image can be missing or fail the exact-event check while the catalogue holds the official banner (the catalogue id may only be reachable as "cur:<id>" through aliasIds). Offer the catalogue image when the current one does not verify. */
      var imgHost=matching||EV.find(function(e){return (e.aliasIds||[]).indexOf('cur:'+model.eventId)>=0;});
      if(imgHost&&model.image&&imgHost.img&&window.GOTODAY&&GOTODAY.verifiedBanner){
        var curPage=imgHost.artPageUrl||imgHost.link||'',srcs=(model.sources||[]).map(function(s){return s&&s.url;}).filter(Boolean);
        var modelPage=(model.internalValidation&&model.internalValidation.artSourceUrl)||srcs.filter(function(u){return /^https:\/\/(?:www\.)?pokemongo\.com\//i.test(u);})[0]||srcs[0]||'';
        if(!GOTODAY.verifiedBanner(imgHost,imgHost.img,curPage)&&GOTODAY.verifiedBanner(imgHost,model.image,modelPage)){imgHost.img=model.image;imgHost.artPageUrl=modelPage;}
      }
      if(matching&&model.internalValidation&&(model.internalValidation.highlights||[]).length)matching.highlights=mergeHighlights(matching.highlights,model.internalValidation.highlights);
      if(matching&&!matching.img&&model.image){matching.img=model.image;if(!matching.artPageUrl)matching.artPageUrl=(model.internalValidation&&model.internalValidation.artSourceUrl)||((model.sources||[]).map(function(s){return s&&s.url;}).filter(Boolean)[0])||'';}
      if(matching&&model.schedule){
        var published=GOEventRegistry.display(model);
        if(published.instantKnown){var id=matching.id,name=matching.name,featured=matching.featured;Object.assign(matching,published,{id:id,name:name,featured:featured.length?featured:published.featured,aliasIds:Array.from(new Set((matching.aliasIds||[]).concat(model.aliases||[],[model.eventId])))});}
        return;
      }
      if(!(meta.native||!meta.collection||(meta.collection==='source-details'&&model.lifecycle==='announced')))return;
      if(model.lifecycle==='cancelled'||model.lifecycle==='ended'||model.lifecycle==='reference')return;
      if(ids.has(model.eventId)||ids.has('cur:'+model.eventId)||(model.aliases||[]).some(function(a){return ids.has(a);}))return;
      var display=GOEventRegistry.display(model);
      if(display.instantKnown){EV.push(display);ids.add(model.eventId);}else if(!isHidden(model.eventId))unknown.push(display);
    });
    }finally{
      /* Opened even if a catalogue record throws, so "New since your last visit" is never held shut. */
      if(settledNow&&!catalogueSynced){catalogueSynced=true;document.dispatchEvent(new Event('gofn-events-state'));}
    }
    [['tab-now',unknown.filter(function(e){return e.kind==='person'&&(!window.GOTodayVisibility||GOTodayVisibility.todayPlacement(e.universalModel,now(),CLOCK.viewerZone()).visible);}),'Announced in person'],['sub-timeline',unknown,'Dates to be announced']].forEach(function(row){
      var host=$(row[0]);if(!host)return;var id='universal-announced-'+row[0],section=$(id);
      if(!section){section=document.createElement('section');section.id=id;section.className='agenda-section ue-announced';host.appendChild(section);}
      section.hidden=!row[1].length;
      section.innerHTML=row[1].length?'<h2 class="sec2">'+esc(row[2])+'</h2>'+row[1].map(function(e){return '<button type="button" class="ue-announcement" data-open="'+esc(e.id)+'"><b>'+esc(e.name)+'</b><span>'+esc(e.region||'')+' · Dates to be announced</span></button>';}).join(''):'';
    });
  }
  if(window.GOEventRegistry)GOEventRegistry.ready.then(function(){if(EV_READY)renderAll();});
  function mergeLiveAndCurated(live, curated) {
    // Only merge titles with the same GODEDUPE.titleKey (or one starting with the other) and a close start time. Token overlap is unsafe:
    // unrelated events can share a Pokémon name ("Zorua Community Day" vs "Zorua Raid Day").
    // Keep near-matches as separate cards rather than risking silent loss or mixed details.
    var used = {}, out = live.slice();
    function key(s) {
      var raw = String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/pok[eé]mon go/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
      if (raw.indexOf('orionid') >= 0 && raw.indexOf('minior') >= 0) return 'orionids minior debut';
      return raw;
    }
    function same(a, b) { return key(a) === key(b) || (!!window.GODEDUPE && GODEDUPE.titleKey(a) === GODEDUPE.titleKey(b)); }
    /* The same event often has a short curated title and a longer live one ("Dynamax Uxie, Mesprit and Azelf" /
       "... during Max Battle Day"). One title that starts with the other (three or more words) counts as the same event. */
    function sameTitle(x, y) {
      var a = key(x), b = key(y); if (!a || !b) return false; if (same(x, y)) return true;
      var s = a.length <= b.length ? a : b, l = s === a ? b : a;
      return s.split(' ').length >= 3 && l.indexOf(s + ' ') === 0;
    }
    /* A curated card that cites a Leek Duck / Pokémon GO article is the same event as the live item with that article's address ending
       (".../minior-showers-orionids-2026/" and id "leekduck:minior-showers-orionids-2026"), even when the two titles are worded differently. */
    function slugOf(u) { var p = String(u || '').split(/[?#]/)[0].split('/').filter(Boolean); return (p.pop() || '').toLowerCase(); }
    function sameArticle(a, b) {
      var sb = slugOf(b.link), ia = String(a.id || '').split(':').pop().toLowerCase(), sa = slugOf(a.link);
      return !!sb && sb.indexOf('-') > 0 && (sb === ia || sb === sa);
    }
    /* Safety net for two cards worded differently with no shared article: they must start and end within 6 hours of each other,
       both run a day or more, and share two or more distinctive words ("Minior", "Orionids"). One shared Pokémon name is not enough. */
    var STOP = { event: 1, events: 1, pokemon: 1, go: 1, raid: 1, raids: 1, day: 1, hour: 1, part: 1, one: 1, two: 1, the: 1, and: 1, during: 1, in: 1, of: 1, battle: 1, battles: 1, community: 1, spotlight: 1, max: 1, debut: 1, showers: 1, shower: 1 };
    function words(t) { var o = {}; key(t).split(' ').forEach(function (w) { if (w.length > 3 && !STOP[w] && !/^\d+$/.test(w)) o[w] = 1; }); return o; }
    function sameWindow(a, b) {
      if (!(Number.isFinite(+a.start) && Number.isFinite(+b.start) && Number.isFinite(+a.end) && Number.isFinite(+b.end))) return false;
      if (+a.end - +a.start < 864e5 || +b.end - +b.start < 864e5) return false;
      if (Math.abs(+a.start - +b.start) > 6 * 36e5 || Math.abs(+a.end - +b.end) > 6 * 36e5) return false;
      var wa = words(a.name), wb = words(b.name), n = 0; for (var w in wa) if (wb[w]) n++;
      return n >= 2;
    }
    function similar(a, b) {
      if (sameWindow(a, b)) return true;
      return (sameTitle(a.name, b.name) || sameArticle(a, b)) &&
        Number.isFinite(+a.start) && Number.isFinite(+b.start) &&
        Math.abs(+a.start - +b.start) <= 36 * 36e5;
    }
    /* Same recurring format, same place, same time, plus proof it is the same instalment. "Pawniard Community Day" (live) and "November
       Community Day" (curated, featuring Pawniard) share no title key, article or two-word overlap, yet are one event. Only a LIVE card is ever
       paired with a CURATED card (each used once; never curated with curated, never live with live). All of these must hold:
       1. start and end each within 6 hours (checked first);
       2. both titles name the SAME recurring format (Community Day, Community Day Classic, Spotlight Hour, Raid Hour, ...) and any set event kinds agree;
       3. same place (global/empty counts as one place; two cities or an in-person record never merge, so regional occurrences stay distinct);
       4. positive same-instalment evidence: a shared distinctive word (a featured Pokémon in both cards, or a Pokémon in one title that the other
          card features, or the same Pokémon in both titles). The format words, a month or a date alone are never enough. */
    var FORMATS = ['community day classic', 'community day', 'spotlight hour', 'raid hour', 'raid day', 'hatch day', 'max monday', 'max battle day'];
    var NOT_SPECIES = { mega: 1, primal: 1, shadow: 1, alolan: 1, galarian: 1, hisuian: 1, paldean: 1, gigantamax: 1, dynamax: 1, shiny: 1, costume: 1, costumed: 1, form: 1, forme: 1, classic: 1, january: 1, february: 1, march: 1, april: 1, may: 1, june: 1, july: 1, august: 1, september: 1, october: 1, november: 1, december: 1 };
    function formatOf(t) { var k = ' ' + key(t) + ' '; for (var i = 0; i < FORMATS.length; i++) if (k.indexOf(' ' + FORMATS[i] + ' ') >= 0) return FORMATS[i]; return ''; }
    function placeOf(e) { var r = key(e.region); return /^(global|worldwide|world)?$/.test(r) ? '' : r; }
    function distinct(o) { var r = {}; for (var w in o) if (!NOT_SPECIES[w]) r[w] = 1; return r; }
    function shares(x, y) { for (var w in x) if (y[w]) return true; return false; }
    /* Per-event facts, computed once and only for events that name a recurring format. */
    function facts(e) {
      if (e.__fmt !== undefined) return e.__fmt;
      var f = formatOf(e.name), r = null;
      if (f && !(e.kind === 'person' || e.attendance === 'in-person') && Number.isFinite(+e.start) && Number.isFinite(+e.end)) {
        var fw = {}; (e.featured || []).forEach(function (x) { if (x && x.name && x.role !== 'shiny_form') { var ws = words(x.name); for (var w in ws) fw[w] = 1; } });
        r = { format: f, place: placeOf(e), feat: distinct(fw), title: distinct(words(e.name)) };
      }
      try { Object.defineProperty(e, '__fmt', { value: r, enumerable: false, configurable: true, writable: true }); } catch (x) { /* frozen record: recomputed next time */ }
      return r;
    }
    function sameFormat(a, b) {
      if (!(Number.isFinite(+a.start) && Number.isFinite(+b.start) && Number.isFinite(+a.end) && Number.isFinite(+b.end))) return false;
      if (Math.abs(+a.start - +b.start) > 6 * 36e5 || Math.abs(+a.end - +b.end) > 6 * 36e5) return false;
      var fa = facts(a), fb = facts(b);
      if (!fa || !fb || fa.format !== fb.format || fa.place !== fb.place) return false;
      if (a.kind && b.kind && a.kind !== b.kind) return false;
      return shares(fa.feat, fb.feat) || shares(fa.feat, fb.title) || shares(fa.title, fb.feat) || shares(fa.title, fb.title);
    }
    var liveCount = live.length;
    curated.forEach(function(c) {
      var match = -1, viaFormat = false;
      for (var i = 0; i < out.length; i++) {
        if (!used[i] && similar(out[i], c)) { match = i; break; }
      }
      if (match < 0) for (var j = 0; j < liveCount; j++) {
        if (!used[j] && sameFormat(out[j], c)) { match = j; viaFormat = true; break; }
      }
      if (match < 0) { out.push(c); return; }
      used[match] = 1;
      var liveEvent = out[match], seen = {};
      // An underspecified live species must not imply ordinary artwork where the
      // official curated roster names only costume variants of that species.
      if (c.status === 'official_confirmed') {
        var costumeBases = {}, ordinaryBases = {};
        (c.featured || []).forEach(function (f) { (f.costume ? costumeBases : ordinaryBases)[LIB.parseForm(f.name).base.toLowerCase()] = true; });
        liveEvent.featured = (liveEvent.featured || []).filter(function (f) {
          var base = LIB.parseForm(f.name).base.toLowerCase();
          return f.costume || !costumeBases[base] || ordinaryBases[base] || String(f.name).toLowerCase() !== base;
        });
      }
      /* Keep the fuller write-up's title when the curated card carries more detail. */
      if (viaFormat) {
        /* A format-only match keeps whichever title names a featured Pokémon ("Pawniard Community Day" beats "November Community Day"). */
        var fw = {}; (liveEvent.featured || []).concat(c.featured || []).forEach(function (x) { if (x && x.name && x.role !== 'shiny_form') { var ws = words(x.name); for (var w in ws) fw[w] = 1; } });
        fw = distinct(fw);
        if (shares(distinct(words(c.name)), fw) && !shares(distinct(words(liveEvent.name)), fw)) liveEvent.name = c.name;
      } else if ((c.featured || []).length > (liveEvent.featured || []).length) liveEvent.name = c.name;
      (liveEvent.featured || []).forEach(function(f) { seen[(f.name || '').toLowerCase()] = 1; });
      (c.featured || []).forEach(function(f) {
        var k = (f.name || '').toLowerCase();
        if (!seen[k]) { liveEvent.featured.push(f); seen[k] = 1; }
        else if (f.costume) liveEvent.featured.forEach(function(old) {
          if ((old.name || '').toLowerCase() === k) { old.costume = true; if (!old.label && f.label) old.label = f.label; if (!old.asset && f.asset) old.asset = f.asset; }
        });
      });
      liveEvent.aliasIds = (liveEvent.aliasIds || []).concat([c.id]); /* the curated copy's id: its infographics are filed under it */
      liveEvent.aliasStarts = (liveEvent.aliasStarts || []).concat([{ id: c.id, start: c.start }]); /* its start too: Done/Hidden keys are id@start */
      if (!liveEvent.infographicUrl && c.infographicUrl) liveEvent.infographicUrl = c.infographicUrl;
      if (c.bonuses && c.bonuses.length) liveEvent.bonuses = Array.from(new Set((liveEvent.bonuses || []).concat(c.bonuses)));
      var liveHasDetail = (liveEvent.featured || []).length > 0 || (liveEvent.bonuses || []).length > 0;
      var cNotes = (c.notes || []).filter(function (t) { return !(liveHasDetail && window.GOLIB && GOLIB.isPlaceholder(t)); });
      if (cNotes.length) liveEvent.notes = Array.from(new Set((liveEvent.notes || []).concat(cNotes)));
      liveEvent.tags = Array.from(new Set((liveEvent.tags || []).concat(c.tags || [])));
      liveEvent.highlights = mergeHighlights(liveEvent.highlights, c.highlights);
      if (c.status === 'official_confirmed' && c.link) {
        liveEvent.status = 'official_confirmed'; liveEvent.source = c.source; liveEvent.link = c.link;
      }
    });
    return out;
  }
  function announced(ev) { return ev.status === 'official_confirmed' || ev.status === 'community_reported'; }

  /* ---------- Pokémon names -> dex numbers, and what you have ---------- */
  var DEXBY = {}, DEXNAME = {}, DEXGEN = {};
  function baseOf(name) {
    var n = String(name || '').trim(), form = '';
    var m = /^(Mega|Primal|Shadow|Gigantamax|Dynamax|Alolan|Galarian|Hisuian|Paldean)\s+(.*)$/i.exec(n);
    if (m) { form = m[1]; n = m[2]; }
    n = n.replace(/\s*\(.*\)\s*$/, '').replace(/\s+[XY]$/, function (x) { return form === 'Mega' ? '' : x; });
    return { base: n, form: form };
  }
  function marks() { return G.dex() || { have: {}, hundo: {}, m: {} }; }
  function haveAnyMarks() { var d = marks(); return Object.keys((d.m && d.m.own) || {}).length + Object.keys(d.have || {}).length + Object.keys(d.hundo || {}).length > 0; }
  // state: have | missing | unknown (can't tell) | form (not something you can collect, e.g. Dynamax)
  // Base species: from your Dex marks. Regional/Mega/Primal/Gigantamax and costumes: only from marks you made yourself. Never guessed.
  var LIB = window.GOLIB;
  /* Pokémon that are not out in Pokémon GO yet cannot be owned, so they are never marked Have or Need. */
  var UNREL = {};
  try { window.GOLIB.jsonOrNull('/release-status.json').then(function (R) { if (!R || !R.unreleased) return; var today = new Date().toISOString().slice(0, 10); R.unreleased.forEach(function (u) { if (u.type === 'pokemon' && !(u.available && u.available <= today)) UNREL[LIB.norm(u.name)] = u.available || true; }); try { renderAll(); } catch (e) { } }).catch(function () { }); } catch (e) { }
  function ownState(name, costume, identity) {
    var p = LIB.parseForm(name), id = DEXBY[p.base.toLowerCase()], d = marks();
    if (UNREL[LIB.norm(p.base)]) return { state: 'unreleased', id: id || 0, base: p.base, why: 'Not released in Pokémon GO yet' };
    var precise=identity||(window.GOEventAdapter?GOEventAdapter.pokemon({name:name,costume:costume}):null);
    if(precise&&precise.costumeId)costume=true;
    if(precise&&/^\d+$/.test(precise.speciesId)&&DEXNAME[+precise.speciesId])id=+precise.speciesId;
    if (!id) return { state: 'unknown', id: 0, base: p.base, why: 'Not in the Pokédex list' };
    var out = { id: id, base: p.base, why: '' };
    if (p.special === 'dynamax') return Object.assign(out, { state: 'form', why: 'Dynamax is a battle state, there is nothing to collect' });
    if(precise&&precise.formId&&precise.formId!==p.key&&precise.formId!==p.special&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(precise.formId)){
      var preciseKey='form:'+id+':'+precise.formId,preciseValue=usGet(preciseKey);
      return Object.assign(out,{tk:preciseKey,state:preciseValue===1?'have':preciseValue===0?'missing':'unknown',why:'Track this exact form.'});
    }
    if (p.special === 'shadow' || p.special === 'purified') {
      var has = d.m && d.m[p.special] && d.m[p.special][id];
      return Object.assign(out, has ? { state: 'have' } : { state: 'unknown', why: 'Not marked as ' + p.special + ' on your Dex' });
    }
    var tk = p.key ? 'form:' + id + ':' + p.key : (costume ? 'costume:' + id + ':' + LIB.norm(precise&&precise.collectionName||name) : '');
    if (tk) {
      var v = usGet(tk); out.tk = tk;
      return Object.assign(out, v === 1 ? { state: 'have' } : v === 0 ? { state: 'missing' } : { state: 'unknown', why: 'Not tracked. Tap Have or Need.' });
    }
    // A base species counts as Need only when you marked it Need, or you said its whole generation is complete. Otherwise it is unknown.
    if ((d.m && d.m.own && d.m.own[id]) || (d.have && d.have[p.base])) return Object.assign(out, { state: 'have' });
    var g = DEXGEN[id];
    if (g && genConfirmed(g)) return Object.assign(out, { state: 'missing', why: 'Gen ' + g + ' is confirmed complete, and this is not marked as owned' });
    return Object.assign(out, { state: 'unknown', why: 'Not tracked. Confirm Gen ' + (g || '?') + ' as complete in My Dex to count the rest as Need.' });
  }

  /* ---------- your state: saved, followed, form marks, preferences ----------
     One entry per thing ({v, t}); the newest timestamp wins per entry, so devices can't clobber each other.
     Kept on this device, and synced through /api/userstate when your PIN is set and the server table exists. */
  var US = {}, USKEY = 'gofn-us-v1', usDirty = {}, usTimer = 0, usStatus = 'local';
  var usProtected = false;
  try { var usRead = window.GOLIB.readJsonKeep(localStorage, USKEY); if (usRead.corrupt && !usRead.kept) usProtected = true; US = (usRead.value && typeof usRead.value === 'object' && !Array.isArray(usRead.value)) ? usRead.value : {}; } catch (e) { US = {}; }
  function oldList(k) { try { var v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  oldList('gofn-saved').forEach(function (id) { if (!US['saved:' + id]) US['saved:' + id] = { v: true, t: 1 }; });   // one-time import of the Phase 2 lists
  oldList('gofn-follow').forEach(function (n) { if (!US['follow:' + n.toLowerCase()]) US['follow:' + n.toLowerCase()] = { v: n, t: 1 }; });
  function usSave() {
    var ok = !usProtected;
    if (ok) try { localStorage.setItem(USKEY, JSON.stringify(US)); } catch (e) { ok = false; }
    return LIB.reportSave('us', ok, usSave);   /* a failed write shows the storage alert; the entry stays in memory for this session only */
  }
  function usGet(k) { var e = US[k]; return e && e.v !== null && e.v !== undefined ? e.v : undefined; }
  function usSet(k, v) { usStall = 0; US[k] = { v: v === undefined ? null : v, t: Date.now() }; usDirty[k] = 1; usSave(); usQueue(); document.dispatchEvent(new Event('gofn-state')); }
  function usKeys(prefix) { return Object.keys(US).filter(function (k) { return k.indexOf(prefix) === 0 && US[k].v !== null && US[k].v !== undefined; }); }
  function genAutoComplete(g) {
    var d = marks(), own = (d.m && d.m.own) || {}, legacy = d.have || {}, ids = Object.keys(DEXGEN).filter(function (id) { return DEXGEN[id] === +g; });
    if (!ids.length) return false;
    // Curated unreleased base species do not block a generation from completing.
    var unreleased = { 'bramblin': true };
    return ids.every(function (id) {
      var name = String(DEXNAME[id] || '').toLowerCase();
      if (unreleased[name]) return true;
      return !!(own[id] || legacy[DEXNAME[id]]);
    });
  }
  function genConfirmed(g) { return usGet('pref:gen:' + g) === true || genAutoComplete(g); }
  function setGenConfirmed(g, on) { usSet('pref:gen:' + g, on ? true : undefined); }
  function pinNow() { try { return localStorage.getItem('gofn-pin') || ''; } catch (e) { return ''; } }
  function usQueue() { clearTimeout(usTimer); usTimer = setTimeout(usSync, 800); }
  function setUsStatus(s) { usStatus = s; var n = $('usstat'); if (n) n.textContent = { local: 'Saved on this device only. Enter your sync PIN (Dex tab) to sync.', synced: 'Synced.', needsinit: 'Sync PIN works, but the server table has not been created yet.', error: 'Could not reach the server. Saved on this device.', badpin: 'That sync PIN was not accepted.', off: 'Sync is not switched on for this site.' }[s] || ''; }
  var usSyncing = false, usAgain = false, usStall = 0, usLastSig = '';
  function usSync() {
    var pin = pinNow(), acct = ''; try { acct = localStorage.getItem('gofn-acct') || ''; } catch (e) { }
    if (!pin && !acct) { setUsStatus('local'); return Promise.resolve(); }
    // Only clear dirty keys that are still exactly the versions sent. A user can edit while a
    // request is in flight; clearing the whole dirty map here would silently lose that edit.
    if (usSyncing) { usAgain = true; return Promise.resolve(); }
    var send = {}, sentKeys = [];
    Object.keys(usDirty).forEach(function (k) { if (US[k]) { send[k] = US[k]; sentKeys.push(k); } });
    usSyncing = true; usAgain = false;
    var shouldRetry = false;
    return fetch('/api/userstate', { method: sentKeys.length ? 'PUT' : 'GET', headers: pin ? { 'x-pin': pin, 'content-type': 'application/json' } : { 'content-type': 'application/json' }, body: sentKeys.length ? JSON.stringify({ entries: send }) : undefined })
      .then(function (r) { if (r.status === 404) { setUsStatus('off'); return null; } if (r.status === 401) { setUsStatus('badpin'); return null; } if (!r.ok) throw new Error('http'); return r.json(); })
      .then(function (j) {
        if (!j) return;
        if (!j.enabled) { setUsStatus('needsinit'); return; }
        shouldRetry = true;
        var rec = LIB.reconcileSync(US, j.entries || {}, usDirty, send, Date.now());
        US = rec.entries; usDirty = rec.dirty;
        usSave();
        Object.keys(rec.upload).forEach(function (k) { usDirty[k] = 1; });
        setUsStatus('synced'); renderAll(); document.dispatchEvent(new Event('gofn-state'));
      }).catch(function () { setUsStatus('error'); })
      .then(function () {
        usSyncing = false;
        /* If the same unsynced keys come back round after round (the server will not store them), stop retrying: every round redraws the list and made the pictures flash. The next edit starts syncing again. */
        var sig = Object.keys(usDirty).sort().join('|');
        usStall = shouldRetry && sig && sig === usLastSig ? usStall + 1 : 0; usLastSig = shouldRetry ? sig : '';
        if (usAgain || (shouldRetry && sig && usStall < 3)) { usAgain = false; usQueue(); }
      });
  }
  function savedKeysFor(id) {
    var model=window.GOEventRegistry&&GOEventRegistry.find(id);
    return model ? Array.from(new Set([id,model.eventId].concat(model.internalValidation?.collection==='events'?['cur:'+model.eventId]:[],model.aliases||[]))) : [id];
  }
  function isSaved(id) { return savedKeysFor(id).some(function(key){return usGet('saved:' + key) === true;}); }
  /* A merged card answers to every id it absorbed (aliasIds), so hiding the curated copy still hides the live card that now represents it. */
  function idsOf(id) { for (var i = 0; i < EV.length; i++) if (EV[i].id === id) return [id].concat(EV[i].aliasIds || []); return [id]; }
  function isHidden(id) { return idsOf(id).some(function (x) { return usGet('hide:' + x) === true; }); }
  function hiddenList() { return usKeys('hide:').map(function (k) { return k.slice(5); }); }
  function toggleHide(id) { var was = isHidden(id); idsOf(id).forEach(function (x) { if (was) { if (usGet('hide:' + x) === true) usSet('hide:' + x, null); } else if (x === id) usSet('hide:' + id, true); }); renderAll(); }
  function savedList() { return usKeys('saved:').map(function (k) { return k.slice(6); }); }
  function followList() { return usKeys('follow:').map(function (k) { return String(usGet(k)); }); }
  function isFollowed(n) { return usGet('follow:' + baseOf(n).base.toLowerCase()) !== undefined; }
  function toggleSave(id) {
    var prior=savedKeysFor(id).filter(function(key){return usGet('saved:'+key)===true;});
    if(prior.length)prior.forEach(function(key){usSet('saved:'+key,null);});
    else usSet('saved:'+id,true);
    renderAll();
  }
  function toggleFollow(n) { var b = baseOf(n).base, k = 'follow:' + b.toLowerCase(); usSet(k, usGet(k) !== undefined ? null : b); renderAll(); }
  function setMark(tk, v) { usSet(tk, v); renderAll(); }
  Object.defineProperty(window, 'GOSTATE', { value: { get: usGet, set: usSet, keys: usKeys, all: function () { return US; }, sync: usSync, status: function () { return usStatus; }, pin: pinNow, setMark: setMark }, configurable: true });

  /* ---------- small building blocks ---------- */
  function kindOf(ev) { return KIND[ev.kind] || KIND.event; }
  /* Event types the person has switched off (Settings). Battle League is off until they switch it on. */
  function kindHidden(k) { var v = usGet('hidekind:' + k); return v === undefined ? k === 'pvp' : v === true; }
  function renderKinds() {
    var el = $('kindsbox'); if (!el) return;
    var order = ['cd', 'raid', 'max', 'spot', 'pvp', 'person', 'global', 'twitch', 'debut', 'event'];
    el.innerHTML = order.map(function (k) { var on = !kindHidden(k); return '<button type="button" class="fchip" data-kindtog="' + k + '" aria-pressed="' + on + '" style="border-left:4px solid ' + KIND[k][1] + '">' + esc(KIND[k][0]) + (on ? '' : ' (hidden)') + '</button>'; }).join('');
  }
  function statusChip(ev) {
    var c = ev.status === 'conflicting' ? 'st-c' : ev.status === 'datamined' ? 'st-d' : ev.status === 'official_confirmed' ? 'st-a' : 'st-n';
    return '<span class="st ' + c + '" title="' + esc(ev.source || '') + '">' + esc(STATUS[ev.status] || ev.status || '') + '</span>';
  }
  var IMG_PARTICLE = '/img/ext/Max-Particle-Sprite-9818b5dc.png';
  var IMG_POWERSPOT = '/img/ext/powerspots-overworld-5a586254.webp';
  /* Pokémon an event ties to Incense (e.g. "Boosted shiny · Hisuian Growlithe (Incense, Oct 16–19)" or "Incense encounters · A, B"). */
  function incenseNames(ev) {
    var out = {};
    (ev.highlights || []).forEach(function (h) {
      var label = String((h && h.label) || ''), type = String((h && h.type) || '');
      if (!/incense/i.test(label + ' ' + type)) return;
      var rest = label.indexOf(' · ') > -1 ? label.slice(label.indexOf(' · ') + 3) : '';
      if (/incense/i.test(type)) rest.replace(/\([^)]*\)/g, '').split(',').forEach(function (n) { n = n.replace(/\+\s*more/i, '').trim(); if (n) out[n.toLowerCase()] = 1; });
      else { var m = rest.match(/([^,(]+?)\s*\([^)]*incense/i); if (m) out[m[1].trim().toLowerCase()] = 1; }
    });
    return out;
  }
  var INC_IMG = '<img class="inc-badge" src="/ico/incense.webp" alt="Incense" title="Incense encounter" loading="lazy" decoding="async">';
  function hasTag(ev, t) { return (ev.tags || []).indexOf(t) > -1; }
  /* One Pokémon, drawn the way the game shows it: Shadow gets the purple aura, Dynamax the red Max smoke, Gigantamax its own sprite. */
  /* Dynamax: animated sprite (Pokémon Showdown), drawn larger, with the Dynamax emblem. Falls back to the still picture if the animation is missing. */
  var IMG_DYNAMAX = '/img/ext/BreadRaidEmblem-71f25669.png';
  function showdownId(name) { return window.GOSD ? window.GOSD(name) : ''; }
  function dynaAnim(name) {
    var id = showdownId(name); if (!id) return '';
    return '<img class="dyn-ani" alt="" loading="lazy" decoding="async" src="https://play.pokemonshowdown.com/sprites/ani/' + id + '.gif" data-err="rm">';
  }
  /* Form identity belongs to the featured Pokémon, not every Pokémon on an
     event whose title mentions a Max form. A title may source an otherwise
     unprefixed species only if it actually names that species. */
  function maxArtKind(ev, f) {
    var name = String(f && f.name || '').trim(), title = String(ev && ev.name || '');
    if (/^Gigantamax\s/i.test(name)) return 'gigantamax';
    if (/^Dynamax\s/i.test(name)) return 'dynamax';
    if (!name) return '';
    var escaped = name.replace(/[^a-z0-9]/gi, function(c) { return '\\' + c; });
    if (new RegExp('(?:^|\\W)Gigantamax\\s+' + escaped + '(?=$|\\W)', 'i').test(title)) return 'gigantamax';
    /* An unnamed single-boss Gigantamax Raid Day/Max Battle is explicit
       enough to identify its sole boss. Never stretch this to a research
       activity or a multi-Pokémon featured gallery. */
    if (ev && ev.kind === 'max' && Array.isArray(ev.featured) && ev.featured.length === 1 &&
        /\bGigantamax\b/i.test(title) && /\b(?:Raid Day|Max Battles?|Max Monday)\b/i.test(title) &&
        !/\bResearch\b/i.test(title)) return 'gigantamax';
    var isNamed = new RegExp('(?:^|\\W)' + escaped + '(?=$|\\W)', 'i').test(title);
    if (isNamed && /\bDynamax\b/i.test(title)) return 'dynamax';
    /* Max Battle/Max Monday records may only name their boss in the feed;
       preserve an existing Dynamax cue, but never infer one for unrelated
       Pokémon in a headline that explicitly advertises Gigantamax. */
    if (ev && ev.kind === 'max' && !/\bGigantamax\b/i.test(title)) return 'dynamax';
    return '';
  }
  function monArt(ev, f, cls) {
    var isShadow = hasTag(ev, 'Shadow') || /^Shadow\s/i.test(f.name);
    var formKind = maxArtKind(ev, f);
    var isGmax = formKind === 'gigantamax', isMax = !!formKind;
    var spriteName = isGmax && !/^Gigantamax\s/i.test(f.name) ? 'Gigantamax ' + f.name : f.name;
    var sprite = art({ n: spriteName, costume: f.costume, label: f.label, asset: f.asset, shiny: f.shiny, shadow: isShadow, dynamax: isMax }, cls || 'ea');
    var inc = incenseNames(ev)[String(f.name).toLowerCase()] ? INC_IMG : '';
    if (isMax) return '<span class="max-art ' + (isGmax ? 'is-gmax' : 'is-dyn') + '">' + sprite + inc + '<span class="max-tag">' + (isGmax ? '' : '<img class="dyn-logo" alt="" decoding="async" src="' + IMG_DYNAMAX + '" data-err="rm">') + (isGmax ? 'G-Max' : 'Dynamax') + '</span></span>';
    if (isShadow) return '<span class="shadow-art"><i class="sf sf1"></i><i class="sf sf2"></i><i class="sf sf3"></i>' + sprite + inc + '<span class="shadow-tag"><img src="/ico/g/shadow.webp" alt="" loading="lazy" decoding="async">Shadow</span></span>';
    return inc ? '<span class="inc-art">' + sprite + inc + '</span>' : sprite;
  }
  /* Events with no Pokémon of their own but a Max Particle or Power Spot bonus show that picture. */
  function specialArt(ev) {
    var out = '';
    if (hasTag(ev, 'Power Spots')) out += '<span class="sp-art sp-powerspot"><img class="art" alt="Power Spot" loading="lazy" decoding="async" src="' + IMG_POWERSPOT + '" data-err="prm"><span class="max-tag">Power Spot</span></span>';
    if (hasTag(ev, 'Max Particles')) out += '<span class="sp-art sp-particle"><img class="art" alt="Max Particles" loading="lazy" decoding="async" src="' + IMG_PARTICLE + '" data-err="prm"><span class="max-tag">Max Particles</span></span>';
    return out;
  }
  function featArts(ev, n) {
    var seen = {}, out = [];
    ev.featured.forEach(function (f) {
      if (f.role === 'shiny_form') return;
      var k = f.name.toLowerCase(); if (seen[k]) return; seen[k] = 1;
      var hp = hundoPair(ev, f);
      out.push('<span class="feat-mon">' + monArt(ev, f) + (hp ? '<span class="cp-under" title="Perfect-IV catch CP, then weather boosted"><b>' + hp.n.toLocaleString('en-AU') + '</b><s>|</s><b class="wb">' + hp.b.toLocaleString('en-AU') + '</b></span>' : '') + '</span>');
    });
    if (!out.length) return specialArt(ev) || placeholderArt(ev);
    return out.slice(0, n || 3).join('');
  }
  /* A Schedule card for an event with no featured Pokémon shows the event's verified official banner (GOTODAY.eventBanner, the one acceptance rule) in place of the special-art pair. No verified banner, a raid/max card or any featured Pokémon: unchanged. */
  function hasFeatMon(ev) { return (ev.featured || []).some(function (f) { return f.role !== 'shiny_form'; }); }
  function bannerArt(ev) {
    if (ev.kind === 'raid' || ev.kind === 'max' || hasFeatMon(ev) || !window.GOTODAY || !GOTODAY.eventBanner) return '';
    var a = GOTODAY.eventBanner(ev);
    return a ? '<span class="evc-banner"><img alt="" src="' + esc(a.src) + '" width="320" height="160" decoding="async" loading="lazy" data-err="prm" data-art-source="' + esc(a.provenance.source) + '" data-art-verified="' + esc(a.provenance.verifiedFor) + '"></span>' : '';
  }
  function scheduleArt(ev) { return bannerArt(ev) || featArts(ev, 3); }
  /* A card with no Pokémon or special art still gets a picture: the event's kind icon straight away, upgraded to the event page's own banner when it has one. */
  var PH_ICO = { raid: '/ico/g/raid.webp', cd: '/ico/g/event.webp', spot: '/ico/shiny.webp', max: '/ico/g/powerup.webp' };
  function placeholderArt(ev) {
    var l = String(ev.link || ''), ok = /^https:\/\/(www\.)?(leekduck|pokemongo)\.com\//.test(l);
    return '<span class="evc-ph"' + (ok ? ' data-og="' + esc(l) + '"' : '') + '><img class="ph-ico" alt="" decoding="async" src="' + (PH_ICO[ev.kind] || '/ico/g/event.webp') + '" data-err="rm"></span>';
  }
  (function ogThumbs() {
    var CK = 'gofn-og', cache = {}, busy = 0, queue = [], io = null;
    try { cache = JSON.parse(localStorage.getItem(CK) || '{}') || {}; } catch (e) { cache = {}; }
    function save() { try { var k = Object.keys(cache); if (k.length > 300) k.slice(0, k.length - 300).forEach(function (x) { delete cache[x]; }); localStorage.setItem(CK, JSON.stringify(cache)); } catch (e) {} }
    function put(el, src) { if (!src || !/^https:\/\//.test(src) || !el.isConnected) return; var im = document.createElement('img'); im.className = 'ph-banner'; im.alt = ''; im.loading = 'lazy'; im.referrerPolicy = 'no-referrer'; im.onload = function () { var ic = el.querySelector('.ph-ico'); if (ic) ic.remove(); el.classList.add('has-banner'); }; im.onerror = function () { im.remove(); }; im.src = src; el.appendChild(im); }
    function pump() {
      while (busy < 4 && queue.length) {
        (function (el) {
          var l = el.getAttribute('data-og'); if (!l) return;
          if (cache[l] !== undefined) { put(el, cache[l]); return; }
          busy++;
          fetch('/api/og?u=' + encodeURIComponent(l)).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) { cache[l] = d && d.image ? d.image : ''; save(); put(el, cache[l]); }).catch(function () {}).then(function () { busy--; pump(); });
        })(queue.shift());
      }
    }
    function scan() {
      var els = document.querySelectorAll('.evc-ph[data-og]:not([data-seen])');
      els.forEach(function (el) { el.setAttribute('data-seen', '1'); if (io) io.observe(el); else { queue.push(el); } });
      if (!io) pump();
    }
    if ('IntersectionObserver' in window) io = new IntersectionObserver(function (list) { list.forEach(function (x) { if (x.isIntersecting) { io.unobserve(x.target); queue.push(x.target); } }); pump(); }, { rootMargin: '200px' });
    var t = null; new MutationObserver(function () { clearTimeout(t); t = setTimeout(scan, 250); }).observe(document.body, { childList: true, subtree: true });
    scan();
  })();
  function featChips(ev, max) {
    var seen = {}, out = [];
    ev.featured.forEach(function (f) {
      if (f.role === 'shiny_form') return;
      var k = f.name.toLowerCase(); if (seen[k]) return; seen[k] = 1;
      var o = ownState(f.name, f.costume, f.identity);
      var cls = 'fc' + (o.state === 'missing' ? ' need' : o.state === 'have' ? ' have' : '');
      out.push('<span class="' + cls + '"><span>' + esc(f.name) + (o.state === 'missing' ? '<b>need</b>' : '') + '</span></span>');
    });
    return out.slice(0, max || 6).join('');
  }
  function reasonsFor(ev) {
    var r = [], seen = {};
    ev.featured.forEach(function (f) {
      if (f.role === 'shiny_form') return;
      var o = ownState(f.name, f.costume, f.identity), k = o.base.toLowerCase(); if (seen[k]) return; seen[k] = 1;
      if (o.state === 'missing') r.push('You need ' + o.base);
      else if (isFollowed(f.name)) r.push('You follow ' + o.base);
      else if (f.costume) r.push('Costume: ' + (f.label || o.base));
    });
    if (isSaved(ev.id)) r.push('Saved');
    return r;
  }
  /* The selling points: short chips such as Debut, New shiny, Boosted shiny odds, Shadow, Dynamax, Max Particles, Power Spots. */
  function shortLabel(l) {
    var t = String(l).replace(/\s*\([^)]*\)/g, '').replace(/\s*\+ more\s*$/i, ''), i = t.indexOf(' · ');
    if (i < 0) return t;
    var names = t.slice(i + 3).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    return t.slice(0, i) + ' · ' + names[0] + (names.length > 1 ? ' +' + (names.length - 1) : '');
  }
  /* Tickets and passes: read from event-info.json once, so a card can say "Ticket" or "GO Pass" without opening details. */
  var EVINFO = null;
  try { window.GOLIB.jsonOrNull('/event-info.json').then(function (j) { if (j) { EVINFO = j; try { renderAll(); } catch (e) { } } }).catch(function () { }); } catch (e) { }
  function ticketTags(ev) {
    if (!EVINFO || !EVINFO.events) return [];
    var all = EVINFO.events, bare = String(ev.id || '').replace(/^[a-z]+:/, ''), hit = all[ev.id] || all[bare];
    if (!hit) Object.keys(all).forEach(function (id) { if ((all[id].names || []).some(function (n) { return String(n).toLowerCase() === String(ev.name).toLowerCase(); })) hit = all[id]; });
    if (!hit) return [];
    var out = [];
    (hit.tickets || []).concat(hit.alsoRunning || []).forEach(function (id) {
      var ps = EVINFO.passes && EVINFO.passes[id]; if (!ps || ps.free) return;
      var t = /go pass/i.test(ps.name) ? 'GO Pass' : 'Ticket';
      if (out.indexOf(t) < 0) out.push(t);
    });
    return out;
  }
  /* A bonus such as "2x transfer Candy" as a "2×" badge with the game's own icons (candy, trade arrows, stardust, XP). */
  function bonusBadge(b) {
    var m = String(b).match(/^(\d+(?:\.\d+)?)\s*[x×]\s+(.*)$/i); if (!m) return null;
    var what = m[2], low = what.toLowerCase(), ico = '', cls = '', label = what;
    if (/transfer/.test(low) && /candy/.test(low)) { ico = '<img class="sb-i sb-t" src="/ico/trade.webp" alt="" decoding="async"><img class="sb-i" src="/ico/candy.webp" alt="" decoding="async">'; cls = 'sb-transfer'; label = 'Transfer candy'; }
    else if (/candy/.test(low)) { ico = '<img class="sb-i" src="/ico/candy.webp" alt="" decoding="async">'; cls = 'sb-candy'; label = /catch/.test(low) ? 'Catch candy' : what; }
    else if (/stardust|dust/.test(low)) { ico = '<img class="sb-i" src="/ico/dust.webp" alt="" decoding="async">'; cls = 'sb-dust'; label = /catch/.test(low) ? 'Catch stardust' : 'Stardust'; }
    else if (/xp/.test(low)) { ico = '<img class="sb-i" src="/ico/xp.webp" alt="" decoding="async">'; cls = 'sb-xp'; label = /evolution/.test(low) ? 'Evolution XP' : /catch/.test(low) ? 'Catch XP' : 'XP'; }
    else return null;
    return { cls: cls, html: '<span class="signal sig-bonus ' + cls + '" title="' + esc(b) + '"><b>' + esc(m[1]) + '×</b>' + ico + esc(label) + '</span>' };
  }
  /* Typed event highlights must survive the live/curated and duplicate-report merges. */
  function mergeHighlights(existing, incoming) {
    var out = [], seen = Object.create(null);
    function key(h) {
      if (!h || typeof h !== 'object') return '';
      var type = String(h.type || '').trim().toLowerCase();
      var label = String(h.label || '').trim().replace(/\s+/g, ' ').toLowerCase();
      return type && label ? JSON.stringify([type, label]) : '';
    }
    [existing, incoming].forEach(function (list) {
      (Array.isArray(list) ? list : []).forEach(function (h) {
        var k = key(h);
        if (!k || seen[k]) return;
        seen[k] = 1; out.push(h);
      });
    });
    return out;
  }

  function signalChips(ev, max, full) {
    var highlights = (ev.highlights || []).filter(function (h) { return h && h.type && h.label; });
    var hasDebutHighlight = highlights.some(function (h) { return h.type === 'debut'; });
    var hasShinyHighlight = highlights.some(function (h) { return /shiny/i.test(h.type); });
    /* One chip per kind of bonus: two 2× transfer-candy lines are still one chip. */
    var seenCls = {};
    var bonusBits = (ev.bonuses || []).map(bonusBadge).filter(Boolean).filter(function (b) { if (seenCls[b.cls]) return false; seenCls[b.cls] = 1; return true; }).slice(0, 2);
    var hasTransferBonus = bonusBits.some(function (b) { return b.cls === 'sb-transfer'; });
    var visibleSignals = (ev.tags || []).filter(function (t) {
      if (!/debut|shiny|background|costume|shadow|mega|primal|twitch|community day|max battles|in person|exclusive move|dynamax|max particles|power spots|transfer candy/i.test(t)) return false;
      if (hasDebutHighlight && /debut/i.test(t)) return false;
      if (hasShinyHighlight && /shiny/i.test(t)) return false;
      if (t === 'Max Battles' && hasTag(ev, 'Dynamax')) return false;
      if (hasTransferBonus && /transfer candy/i.test(t)) return false;
      return true;
    });
    var MAXCHIPS = max || 4;
    // The game's own pictures where we have them: shiny sparkle, candy, incense.
    function sigIcon(text) {
      if (/incense/i.test(text)) return '<img class="sig-ico" src="/ico/incense.webp" alt="" loading="lazy" decoding="async">';
      if (/candy/i.test(text)) return '<img class="sig-ico" src="/ico/candy.webp" alt="" loading="lazy" decoding="async">';
      if (/shiny/i.test(text)) return '<img class="sig-ico" src="/ico/shiny.webp" alt="" loading="lazy" decoding="async">' + (/boost|odds|increase/i.test(text) ? '<b class="sig-up" aria-hidden="true">+</b>' : '');
      return '';
    }
    // Plain, specific wording: Debut, Shiny debut, Dynamax debut, Boosted shiny, Costume.
    highlights = highlights.map(function (h) {
      var type = String(h.type).toLowerCase(), label = String(h.label);
      if (type === 'new-shiny' || (type === 'debut' && /shiny/i.test(label))) { type = 'shiny-debut'; label = label.replace(/^[A-Z ]+(?= ·)/, 'SHINY DEBUT'); }
      else if (type === 'debut' && /dynamax|gigantamax|max/i.test(label)) { type = 'dynamax-debut'; label = label.replace(/^[A-Z ]+(?= ·)/, 'DYNAMAX DEBUT'); }
      return { type: type, label: label };
    });
    var chips = highlights.slice(0, MAXCHIPS).map(function (h) { return '<span class="signal signal-highlight-' + esc(h.type.toLowerCase().replace(/[^a-z0-9]+/g, '-')) + '" title="' + esc(h.label) + '">' + sigIcon(h.type + ' ' + h.label) + esc(full ? h.label : shortLabel(h.label)) + '</span>'; })
      .concat(visibleSignals.slice(0, Math.max(0, MAXCHIPS - highlights.length)).map(function (t) { return '<span class="signal signal-' + esc(t.toLowerCase().replace(/[^a-z0-9]+/g, '-')) + '">' + sigIcon(t) + esc(t === 'Debut' ? 'Pokémon debut' : t === 'Shiny' ? 'Shiny available' : t) + '</span>'; }));
    bonusBits.reverse().forEach(function (b) { chips.unshift(b.html); });
    ticketTags(ev).forEach(function (t) { chips.push('<span class="signal signal-ticket" title="' + (t === 'GO Pass' ? 'A GO Pass upgrade is available for this period' : 'A paid ticket is available for this event') + '">' + esc(t) + ' available</span>'); });
    return chips.length ? '<div class="event-signals">' + chips.join('') + '</div>' : '';
  }
  function bday(v) { try { return v ? (typeof v === 'string' ? v.slice(0, 10) : new Date(v).toISOString().slice(0, 10)) : ''; } catch (e) { return ''; } }
  /* In-person events with a venue time (Night Out): loaded once, shared with the cards (detail.js) and used for "Next 24h" and the Today summary. */
  var VENUE = [];
  function venueViewerZone() {
    try { return CLOCK.viewerZone(); }
    catch (e) { return 'UTC'; }
  }
  function venueLive(v, t) { return v.ms <= t && (v.endMs || v.ms + 4 * 36e5) > t; }
  function venueUp(v, t) { return v.ms > t && v.ms - t <= 864e5; }
  function venueCard(v, live) {
    var k = KIND.person;
    var venueClock = v.venueDay && v.venueShow
      ? '<small class="venue-local-time">Venue: ' + esc(v.venueDay + ', ' + v.venueShow + (v.zone ? ' ' + v.zone : '')) + '</small>' : '';
    return '<article class="evc cmp ' + (live ? 'live' : 'soon') + '" style="--k:' + k[1] + ';--kf:' + k[2] + '"><div class="evc-main"><div class="evc-top"><span class="kind">' + esc(k[0]) + '</span></div>'
      + '<div class="evc-title-row"><h3 title="' + esc(v.name) + '">' + esc(v.name) + '</h3></div>'
      + '<p class="evc-when" style="font-weight:600">🎯 Bonuses ' + (live ? 'started ' : 'start ') + esc(v.day + ', ' + v.show) + ' your time' + (v.note ? ' <small>(' + esc(v.note) + ')</small>' : '') + '</p>'
      + venueClock
      + (safeUrl(v.link) ? '<div class="evc-foot"><a class="more" href="' + esc(v.link) + '" target="_blank" rel="noopener noreferrer">Event page</a></div>' : '') + '</div></article>';
  }
  window.GOVENUE = fetch('/api/venue-times?all=1&tz=' + encodeURIComponent(venueViewerZone())).then(function (r) { return r.ok ? r.json() : { items: [] }; }).catch(function () { return { items: [] }; }).then(function (d) {
    VENUE = ((d && d.items) || []).filter(function (i) { return i && i.ms; });
    if (VENUE.length && EV.length) { renderPrio(); renderTimeline(); }
    return d;
  });
  function cardSource(ev) {
    var label = ev.source || 'Event source';
    return safeUrl(ev.link)
      ? '<a class="evc-source" href="' + esc(ev.link) + '" target="_blank" rel="noopener noreferrer" aria-label="Source for ' + esc(ev.name) + ': ' + esc(label) + '">Source: ' + esc(label) + '</a>'
      : (ev.source ? '<p class="evc-source">Source: ' + esc(label) + '</p>' : '');
  }
  function card(ev, opt) {
    opt = opt || {};
    var week = !!opt.week, k = kindOf(ev), p = phase(ev), saved = isSaved(ev.id);
    var timeLabel = ev.utc || ev.region || ev.scope === 'worldwide_local' ? timeMeta(ev) : whenText(ev);
    if (opt.today) return '<article class="today-event evc cmp ' + p + '" style="--event-accent:' + k[1] + '" data-id="' + esc(ev.id) + '">'
      + '<div class="today-event-art evc-art" aria-hidden="true">' + featArts(ev, 1) + '</div>'
      + '<div class="today-event-copy evc-main"><div class="today-event-meta"><span>' + esc(k[0]) + '</span><span class="today-event-status">' + esc(countdown(ev)) + '</span></div>'
      + '<button type="button" class="today-event-hide hide-x" data-hide="' + esc(ev.id) + '" aria-label="Hide ' + esc(ev.name) + '" title="Hide this event">×</button>'
      + '<div class="evc-title-row"><h3>' + esc(ev.name) + '</h3></div><p class="today-event-time evc-when">' + esc(timeLabel) + '</p>'
      + signalChips(ev, 2, false)
      + '<button type="button" class="today-event-open" data-open="' + esc(ev.id) + '" aria-label="Explore ' + esc(ev.name) + '">Explore event <span aria-hidden="true">›</span></button>'
      + '</div></article>';
    return '<article class="evc cmp' + (week ? ' week-card' : '') + ' ' + p + '" style="--k:' + k[1] + ';--kf:' + k[2] + '" data-id="' + esc(ev.id) + '">'
      + '<div class="evc-art">' + scheduleArt(ev) + '</div>'
      + '<div class="evc-main">'
      + '<div class="evc-top"><span class="kind-grp"><span class="kind">' + esc(k[0]) + '</span>' + statusChip(ev) + '</span><span class="cdn" data-id="' + esc(ev.id) + '">' + esc(countdown(ev)) + '</span><button type="button" class="hide-x" data-hide="' + esc(ev.id) + '" aria-label="Hide ' + esc(ev.name) + '" title="Hide this event">✕</button></div>'
      + '<div class="evc-title-row"><h3 title="' + esc(ev.name) + '">' + esc(ev.name) + '</h3></div>'
      + '<p class="evc-when">' + esc(timeLabel) + '</p>'
      + '<p class="evc-bonus" data-bn="' + esc(ev.name) + '" data-bs="' + esc(bday(ev.start)) + '" data-be="' + esc(bday(ev.end)) + '" hidden></p>'
      + signalChips(ev, 4, false)
      + '<div class="evc-foot">'
      + '<button type="button" class="more" data-open="' + esc(ev.id) + '" aria-label="Details: ' + esc(ev.name) + '">Details</button>'
      + '<button type="button" class="more info-open" data-igcard="' + esc(ev.id) + '" data-infographic="' + esc(ev.id) + '" aria-label="Open infographic for ' + esc(ev.name) + '">▧ Infographic</button>'
      + '<button type="button" class="star' + (saved ? ' on' : '') + '" data-save="' + esc(ev.id) + '" aria-pressed="' + saved + '" aria-label="Save ' + esc(ev.name) + '" title="Saved events send you a Telegram reminder">' + (saved ? '★' : '☆') + '</button></div>'
      + cardSource(ev)
      + (ev.status === 'conflicting' ? '<p class="evc-warn">Sources disagree about the time or place. Check in the game before heading out.</p>' : '')
      + '</div></article>';
  }

  /* ---------- Priority Now ---------- */
  function priority(t) {
    var list = [];
    EV.forEach(function (ev) {
      var p = phase(ev, t); if (p === 'ended' || ev.long || kindHidden(ev.kind)) return;
      if (!announced(ev)) return;                       // rumours and disputed reports are never urgent
      var hrs = p === 'live' ? (ev.end - t) / 36e5 : (ev.start - t) / 36e5;
      if (p === 'soon' && hrs > 48) return;
      if (p === 'live' && hrs > 72) return;
      var why = reasonsFor(ev), score = p === 'live' ? 100 - Math.min(hrs, 72) : 85 - Math.min(hrs, 48);
      if (why.some(function (w) { return /^You need/.test(w); })) score += 30;
      if (why.some(function (w) { return /^You follow/.test(w); })) score += 20;
      if (isSaved(ev.id)) score += 15;
      list.push({ ev: ev, score: score, why: why, p: p, hrs: hrs });
    });
    list.sort(function (a, b) { return b.score - a.score || a.ev.start - b.ev.start; });
    return list;
  }
  /* "2 on now · 3 starting in the next 24h": one tappable line that opens the Next 24h list. Counts the same things that list shows. */
  function soonSummary(t) {
    var tn = t.getTime(), live = 0, up = 0, showVenue = !kindHidden('person');
    EV.forEach(function (e) { if (isHidden(e.id) || kindHidden(e.kind) || !startsSoon(e)) return; if (phase(e, t) === 'live') live++; else up++; });
    if (showVenue) VENUE.forEach(function (v) { if (venueLive(v, tn)) live++; else if (venueUp(v, tn)) up++; });
    if (!live && !up) return '';
    return '<button type="button" class="soon-sum" data-gosoon="1" style="display:block;width:100%;text-align:left;margin:4px 0 10px;padding:10px 12px;border:1px solid currentColor;border-radius:10px;background:none;color:inherit;font:inherit;font-weight:600">⏱ ' + [live ? live + ' on now' : '', up ? up + ' starting in the next 24h' : ''].filter(Boolean).join(' · ') + ' <span aria-hidden="true">›</span></button>';
  }
  function renderPrio() {
    var box = $('prio'); if (!box) return;
    var t = now(), list = priority(t), top = list.slice(0, 4);
    var html = '<div class="prio-head"><h2 class="sec2">Priority now</h2><span class="muted mono">' + esc(DOW[civil(t).weekday] + ' ' + fmtT(t)) + '</span></div>' + soonSummary(t);
    if (!top.length) {
      var nx = EV.filter(function (e) { return phase(e, t) === 'soon' && announced(e) && !e.long; }).sort(function (a, b) { return a.start - b.start; })[0];
      html += '<div class="prio-empty"><b>Nothing urgent right now.</b><span>' + (nx ? 'Next up: ' + esc(nx.name) + ', ' + esc(countdown(nx, t).toLowerCase()) + '.' : 'No scheduled events in the data I have.') + '</span></div>';
    } else {
      html += '<div class="prio-list">' + top.map(function (x, i) {
        var ev = x.ev, k = kindOf(ev), urgent = x.p === 'live' ? x.hrs < 24 : x.hrs < 24;
        return '<article class="pc' + (i === 0 ? ' first' : '') + (urgent ? ' urgent' : '') + '" style="--k:' + k[1] + ';--kf:' + k[2] + '" data-id="' + esc(ev.id) + '">'
          + '<div class="pc-art">' + featArts(ev, i === 0 ? 2 : 1) + '</div><div class="pc-main">'
          + '<div class="pc-top"><span class="kind">' + esc(k[0]) + '</span><span class="cdn" data-id="' + esc(ev.id) + '">' + esc(countdown(ev, t)) + '</span></div>'
          + '<h3>' + esc(ev.name) + '</h3><p class="evc-when">' + esc(whenText(ev)) + '</p>'
          + '<p class="evc-bonus" data-bn="' + esc(ev.name) + '" data-bs="' + esc(bday(ev.start)) + '" data-be="' + esc(bday(ev.end)) + '" hidden></p>'
          + (x.why.length ? '<div class="why">' + x.why.slice(0, 3).map(function (w) { return '<span>' + esc(w) + '</span>'; }).join('') + '</div>' : '')
          + '<div class="pc-foot">' + statusChip(ev) + '<button type="button" class="more" data-open="' + esc(ev.id) + '" aria-label="Details: ' + esc(ev.name) + '">Details</button><button type="button" class="star' + (isSaved(ev.id) ? ' on' : '') + '" data-save="' + esc(ev.id) + '" aria-pressed="' + isSaved(ev.id) + '" aria-label="Save ' + esc(ev.name) + '">' + (isSaved(ev.id) ? '★' : '☆') + '</button></div>'
          + '</div></article>';
      }).join('') + '</div>';
    }
    var unconf = EV.filter(function (e) { return phase(e, t) !== 'ended' && !announced(e); });
    if (unconf.length) html += '<p class="note">' + unconf.length + ' unconfirmed report' + (unconf.length === 1 ? '' : 's') + ' (datamined or disputed) are kept out of this list. See Events.</p>';
    box.innerHTML = html;
  }

  /* ---------- Events: filters, week strip, timeline ---------- */
  var typeSel = 'all', selDay = '', weekOff = 0, calMonth = null, calSel = '', evQ = '';
  /* Search: every word typed must appear in the event's name, its featured Pokémon, its bonuses or its kind. */
  function searchText(ev) { return ((ev.name || '') + ' ' + (ev.featured || []).map(function (f) { return f.name; }).join(' ') + ' ' + (ev.bonuses || []).map(function (b) { return typeof b === 'string' ? b : (b && b.text) || ''; }).join(' ') + ' ' + kindOf(ev)[0]).toLowerCase(); }
  function matchesQ(ev) { var h = searchText(ev); return evQ.split(/\s+/).every(function (w) { return h.indexOf(w) > -1; }); }
  var TYPEFILTERS = [['all', 'All'], ['cd', 'Community Day'], ['raid', 'Raids'], ['max', 'Max Battles'], ['spot', 'Spotlight'], ['pvp', 'Battle League'], ['person', 'In person'], ['event', 'Other'], ['twitch', 'Twitch Drops'], ['mine', 'For me'], ['soon', 'Next 24h']];
  /* "Next 24h": live now, or starting within a day, announced events only (rumours stay out), long-running ones left to their own list. */
  function startsSoon(ev) { var t = now(); return announced(ev) && !ev.long && (phase(ev, t) === 'live' || (ev.start > t && ev.start - t <= 864e5)); }
  function mine(ev) { return reasonsFor(ev).some(function (w) { return /^You (need|follow)/.test(w); }) || isSaved(ev.id); }
  function filtered(list) {
    return list.filter(function (ev) {
      if (phase(ev) === 'ended' || isHidden(ev.id)) return false;
      if (kindHidden(ev.kind) && typeSel !== ev.kind) return false;
      if (typeSel === 'all') return true;
      if (typeSel === 'mine') return mine(ev);
      if (typeSel === 'soon') return startsSoon(ev);
      if (typeSel === 'event') return ev.kind === 'event' || ev.kind === 'debut';
      return ev.kind === typeSel;
    });
  }
  function drawTypes() {
    var el = $('evtypes'); if (!el) return;
    el.innerHTML = TYPEFILTERS.map(function (f) { return '<button type="button" class="fchip" data-type="' + f[0] + '" aria-pressed="' + (typeSel === f[0]) + '">' + esc(f[1]) + '</button>'; }).join('');
  }
  function weekStart(off) { var t = startOfDay(now()), dow = (civil(t).weekday + 6) % 7; return addDays(t, -dow + off * 7); }
  function dayEvents(day) { // events touching a given calendar day (long ones only on first and last day)
    var d0 = startOfDay(day).getTime(), d1 = addDays(startOfDay(day), 1).getTime();
    return EV.filter(function (ev) {
      if (ev.end <= now() || isHidden(ev.id) || (kindHidden(ev.kind) && typeSel !== ev.kind)) return false;
      if (ev.end.getTime() <= d0 || ev.start.getTime() >= d1) return false;
      if (ev.long) return startOfDay(ev.start).getTime() === d0 || startOfDay(ev.end).getTime() === d0;
      return true;
    });
  }
  function drawStrip() {
    var el = $('weekstrip'); if (!el) return;
    var active = document.activeElement;
    var focusDay = el.contains(active) ? active.getAttribute('data-day') : null;
    var focusWeek = el.contains(active) ? active.getAttribute('data-wk') : null;
    if (evQ) { el.innerHTML = ''; return; }
    var ws = weekStart(weekOff), today = dayKey(now()), cells = '';
    for (var i = 0; i < 7; i++) {
      var d = addDays(ws, i), k = dayKey(d), evs = filtered(dayEvents(d));
      var dots = evs.slice(0, 4).map(function (e) { return '<i style="background:' + kindOf(e)[1] + '"></i>'; }).join('');
      cells += '<button type="button" class="wd' + (k === today ? ' today' : '') + (k === selDay ? ' sel' : '') + '" data-day="' + k + '" aria-pressed="' + (k === selDay) + '"' + (k === today ? ' aria-current="date"' : '') + ' aria-label="' + esc(fmtD(d) + (k === today ? ', today' : '') + ', ' + (evs.length ? evs.length + (evs.length === 1 ? ' event' : ' events') : 'no events')) + '"><span>' + DOW[civil(d).weekday] + '</span><b>' + civil(d).day + '</b><em>' + (dots || '') + '</em></button>';
    }
    var a = ws, b = addDays(ws, 6);
    el.innerHTML = '<div class="wk-head"><button type="button" class="calnav" data-wk="-1" aria-label="Previous week">‹</button><span>' + esc(fmtD(a) + ' to ' + fmtD(b)) + (weekOff === 0 ? ' · this week' : '') + '</span><button type="button" class="calnav" data-wk="1" aria-label="Next week">›</button></div><div class="wk-days">' + cells + '</div>';
    /* Replacing the buttons must not drop keyboard focus back to the page. */
    if (focusDay !== null || focusWeek !== null) {
      var focusTarget = Array.from(el.querySelectorAll('button')).find(function (button) {
        return focusDay !== null ? button.getAttribute('data-day') === focusDay : button.getAttribute('data-wk') === focusWeek;
      });
      if (focusTarget) focusTarget.focus({ preventScroll: true });
    }
    /* Re-rendering resets the scroll: keep the chosen day in view when the strip scrolls (320 px shows about six days). */
    var strip = el.querySelector('.wk-days'), pick = strip && strip.querySelector('.wd.sel');
    if (pick && strip.scrollWidth > strip.clientWidth + 1) { var pr = pick.getBoundingClientRect(), sr = strip.getBoundingClientRect(); if (pr.right > sr.right) strip.scrollLeft += pr.right - sr.right + 8; }
    if (strip) { /* data-more says which edge still has days behind it; the stylesheet fades that edge */
      var edge = function () { var l = strip.scrollLeft > 2, r = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2; strip.setAttribute('data-more', (l ? 'l' : '') + (r ? 'r' : '')); };
      edge(); strip.addEventListener('scroll', edge, { passive: true });
      /* One observer for the life of the page: each render replaces the strip, so release the old one before watching the new one (a fresh observer per render kept every detached strip alive). */
      if (window.ResizeObserver) { if (!stripRO) stripRO = new ResizeObserver(function () { var cur = document.querySelector('#weekstrip .wk-days'); if (cur && cur._edge) cur._edge(); }); stripRO.disconnect(); strip._edge = edge; stripRO.observe(strip); }
    }
  }
  var stripRO = null;
  /* Honest empty week: a past week lists nothing because ended events are not shown; a future week has nothing announced yet. */
  function weekEmptyHtml() {
    var filtered = typeSel !== 'all' && typeSel !== 'soon';
    var msg = weekOff < 0 ? 'This week is over. Ended events are not listed.'
      : filtered ? 'No ' + esc(String((TYPEFILTERS.filter(function (f) { return f[0] === typeSel; })[0] || [0, 'matching'])[1]).toLowerCase()) + ' events listed for this week. Try All.'
      : weekOff > 0 ? 'Nothing announced for this week yet. Events appear here once a source publishes them.'
      : 'Nothing is scheduled for this week.';
    return '<div class="wk-empty" role="status"><p class="empty">' + msg + '</p>' + (weekOff !== 0 ? '<button type="button" class="pill all" data-wkreset="1">Back to this week</button>' : '') + '</div>';
  }
  function drawTimeline() {
    var el = $('evtimeline'); if (!el) return;
    function paint(html) { paintView(el,html); }
    var t = now(), html = '', ws = weekStart(weekOff), we = addDays(ws, 7);
    if (evQ) { // searching: every live and upcoming event that matches, soonest first, whatever week or kind switch is set
      var res = EV.filter(function (e) { return e.end > t && !isHidden(e.id) && matchesQ(e); }).sort(function (a, b) { return a.start - b.start; });
      var regRes = regList().filter(function (e) { return e.end > t && (String(e.name + ' ' + e.place + ' ' + e.area).toLowerCase().indexOf(evQ) >= 0); });
      paint('<div class="dayhead"><h2 class="sec2">' + (res.length + regRes.length) + ((res.length + regRes.length) === 1 ? ' result' : ' results') + '</h2><button type="button" class="pill all" data-clearq="1">Clear search</button></div>'
        + (res.length || regRes.length ? res.slice(0, 60).map(function (e) { return card(e); }).join('') + regRes.map(function (e) { return agendaRow(e, true); }).join('') : '<p class="empty">Nothing live or coming up matches that. Try a Pokémon or part of an event name.</p>')); return;
    }
    if (typeSel === 'soon') { // whatever week is shown, this is about the next 24 hours: what is on now, then what pays out next
      var tn = t.getTime();
      var sn = EV.filter(function (e) { return !isHidden(e.id) && !(kindHidden(e.kind)) && startsSoon(e); }).map(function (e) { return { at: e.start.getTime(), live: phase(e, t) === 'live', ev: e, html: card(e) }; });
      regList().filter(function (e) { return e.start <= t && e.end > t; }).forEach(function (e) { sn.push({ at: e.start.getTime(), live: true, html: agendaRow(e, true) }); });
      if (!kindHidden('person')) VENUE.forEach(function (v) { if (venueLive(v, tn) || venueUp(v, tn)) sn.push({ at: v.ms, live: venueLive(v, tn), html: venueCard(v, venueLive(v, tn)) }); });
      sn.sort(function (a, b) { return a.at - b.at; });
      var lv = sn.filter(function (x) { return x.live; }), up = sn.filter(function (x) { return !x.live; });
      /* Live events follow the Today order (larger first); in-person rows and venue cards stay after them in start order. */
      var lvEv = lv.filter(function (x) { return x.ev; }), lvRest = lv.filter(function (x) { return !x.ev; });
      lv = liveBySize(lvEv.map(function (x) { return x.ev; })).map(function (e) { return lvEv.filter(function (x) { return x.ev === e; })[0]; }).concat(lvRest);
      html = (lv.length ? '<h2 class="sec2">Happening now</h2>' + lv.map(function (x) { return x.html; }).join('') : '') + (up.length ? '<h2 class="sec2 dh">Starting in the next 24 hours</h2>' + up.map(function (x) { return x.html; }).join('') : '');
      paint(html || '<p class="empty">Nothing starts in the next 24 hours.</p>'); return;
    }
    if (selDay) {
      var d = pd(selDay + 'T12:00'), evs = filtered(dayEvents(d)).sort(function (a, b) { return a.start - b.start; });
      var dayRegional = regDay(d).filter(function (e) { return regSel === 'all' || regSel === 'global' || e.area === regSel; });
      html += '<div class="dayhead"><h2 class="sec2">' + esc(fmtD(d)) + '</h2><button type="button" class="pill all" data-clearday="1">Show week</button></div>';
      html += evs.map(function (e) { return card(e); }).join('') + dayRegional.map(function (e) { return agendaRow(e, true); }).join('');
      if (!evs.length && !dayRegional.length) html += '<p class="empty">Nothing listed for this day.</p>';
      paint(html); return;
    }
    /* The week arrows control both the strip and this list. Show every event overlapping
       the selected Monday–Sunday range; selecting an individual date is optional. */
    var all = filtered(EV).filter(function (e) { return e.start < we && e.end > ws; });
    if (weekOff === 0) all = all.filter(function (e) { return phase(e, t) !== 'ended'; });
    all.sort(function (a, b) { return a.start - b.start; });
    var live = weekOff === 0 ? all.filter(function (e) { return phase(e, t) === 'live'; }) : [];
    var regionalLive = weekOff === 0 ? regList().filter(function (e) { return e.start <= t && e.end > t; }) : [];
    var liveShort = liveBySize(live.filter(function (e) { return !e.long; }));
    var liveLong = live.filter(function (e) { return e.long; });
    if (liveShort.length || regionalLive.length) html += '<h2 class="sec2">Happening now</h2>' + liveShort.map(function (e) { return card(e); }).join('') + regionalLive.map(function (e) { return agendaRow(e, true); }).join('');
    if (liveLong.length) html += '<details class="dd" style="margin-top:10px"><summary>Long-running <span class="cnt">' + liveLong.length + '</span></summary><div class="body">' + liveLong.map(function (e) { return card(e, { compact: true }); }).join('') + '</div></details>';
    var rest = all.filter(function (e) { return live.indexOf(e) < 0; });
    var underway = rest.filter(function (e) { return e.start < ws; });
    if (underway.length) html += '<h2 class="sec2 dh">Already underway</h2>' + underway.map(function (e) { return card(e); }).join('');
    var groups = {}, order = [];
    rest.filter(function (e) { return e.start >= ws; }).forEach(function (e) {
      var k = dayKey(e.start);
      if (!groups[k]) { groups[k] = []; order.push(k); }
      groups[k].push(e);
    });
    var today = dayKey(t), tmw = dayKey(addDays(t, 1));
    order.forEach(function (k) {
      var d = pd(k + 'T12:00');
      html += '<h2 class="sec2 dh' + (k === today ? ' dh-today' : '') + '" data-daygroup="' + k + '"' + (k === today ? ' aria-current="date"' : '') + '>' + (k === today ? 'Today · ' : k === tmw ? 'Tomorrow · ' : '') + esc(fmtD(d)) + ' <span class="cnt">' + groups[k].length + '</span></h2>' + groups[k].map(function (e) { return card(e); }).join('');
    });
    if (!html) html = weekEmptyHtml();
    paint(html);
  }

  /* The "Happening now" order on Today (today-logic.js happeningNowSort), reused so Schedule lists the same events in the same order. */
  function liveBySize(list) { var L = window.GOTODAYLOGIC; return L && L.happeningNowSort ? L.happeningNowSort(list) : list; }

  /* ---------- Calendar: month grid, plus a compact Day / Week / Month list, with worldwide in-person events ---------- */
  var REG = [], regSel = 'all', scopeSel = 'month', REGCOL = '#2bb3a3';
  /* Home's first layout must include the world feed (or its definitive failure).
     Otherwise late overseas rows push the supporting panels into the viewport
     and cause a large non-user-initiated layout shift on phones. */
  var WORLD_READY = false;
  var REGIONS = [['all', 'Everything'], ['global', 'In the game'], ['Asia', 'Asia'], ['Americas', 'Americas'], ['Europe', 'Europe'], ['Oceania', 'Oceania']];
  var TRAVEL_REGIONS = [['all', 'All destinations'], ['Asia', 'Asia'], ['Americas', 'Americas'], ['Europe', 'Europe'], ['Oceania', 'Oceania']];
  var travelRegion = 'all', travelQuery = '';
  var UNDATED = [], REGGAZ = {};
  function worldDate(value, endOfDay) {
    var raw = String(value || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return pd(raw + (endOfDay ? 'T23:59' : 'T00:00'));
    /* A timestamp is accepted only with an explicit offset or Z. An unzoned clock is not a venue-local time. */
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(raw)) return new Date(raw);
    return new Date(NaN);
  }
  function loadWorld(j, seed) {
    var list = (j.events || []).map(function (e) {
      var src = seed ? (e.source && typeof e.source === 'object' && e.source.url ? e.source : j.source) : { url: (e.sources && e.sources[0] && e.sources[0].url) || e.url || '#', n: e.sources ? e.sources.length : 1 };
      if (!e.start) return { undated: true, catalogueId:e.id, name: e.name, place: e.place, area: e.area, scope: e.scope, mode: e.mode || '', src: src };
      var startValue = String(e.start), startIsDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(startValue);
      /* A date-only start can safely mean the whole local calendar day. A timed event needs an explicit end. */
      if (!e.end && !startIsDateOnly && !e.ongoing) return { undated: true, catalogueId:e.id, name: e.name, place: e.place, area: e.area, scope: e.scope, mode: e.mode || '', src: src };
      /* Internal validity horizon only. The source-backed record keeps end:"", and every visible date label uses "ongoing" rather than this sentinel. */
      var s0 = worldDate(startValue, false), e0 = e.ongoing && !e.end ? new Date('9999-12-31T23:59:59Z') : worldDate(String(e.end || e.start), !!e.end || startIsDateOnly);
      if (!Number.isFinite(s0.getTime()) || !Number.isFinite(e0.getTime()) || e0 < s0) return { undated: true, catalogueId:e.id, name: e.name, place: e.place, area: e.area, scope: e.scope, mode: e.mode || '', src: src };
      return { id: e.id, catalogueId:e.id, name: e.name, place: e.place || '', area: LIB.isGlobalEvent(e) ? 'In the game' : e.area, scope: LIB.isGlobalEvent(e) ? 'global' : (e.scope || 'regional'), mode: e.mode || '', start: s0, end: e0, sourceStart: startValue, sourceEnd: e.ongoing && !e.end ? '' : String(e.end || e.start), ongoing: !!(e.ongoing && !e.end), long: !!e.ongoing || (e0 - s0) > 14 * 864e5, src: src };
    });
    /* An announcement with no dates of its own (e.g. Gigantamax Duraludon at the Sendai Wild Area) takes the dates of the
       dated event at the same place whose name it shares a distinctive word with. */
    list.forEach(function (x, i) {
      if (!x.undated) return;
      var words = String(x.name).toLowerCase().match(/wild area|go fest|safari|community day|go tour|go park/);
      var host = words && list.filter(function (y) { return !y.undated && y.place === x.place && String(y.name).toLowerCase().indexOf(words[0]) >= 0; })[0];
      if (host) list[i] = { id: 'dated:' + host.id + ':' + i, catalogueId:x.catalogueId, name: x.name, place: x.place, area: host.area, scope: x.scope || 'regional', mode: x.mode || '', start: host.start, end: host.end, long: host.long, src: x.src };
    });
    UNDATED = list.filter(function (x) { return x.undated; });
    REG = list.filter(function (x) { return !x.undated; });
    /* One event, one row: the same event listed twice under different ids or wordings is joined by the shared rule in dedupe.js. */
    REGGAZ = {};
    REG.forEach(function (x) { if (window.GODEDUPE) { var t = GODEDUPE.placeTokens(x.place); for (var k in t) REGGAZ[k] = 1; } });
    if (window.GODEDUPE) {
      var asEv = function (x) { return { id: x.id, name: x.name, place: x.place, start: +x.start, end: +x.end }; };
      var gone = {};
      GODEDUPE.groups(REG.map(asEv), null).forEach(function (g) { g.dupes.forEach(function (d) { gone[d.event.id] = 1; }); });
      REG = REG.filter(function (x) { return !gone[x.id]; });
    }
    renderCalendar(); renderHomeAgenda(); renderTimeline(); renderTravel();
  }
  /* Wait only for the initial, bounded source request before revealing the
     Today agenda. Source failures cannot keep Today blank indefinitely, and
     an expired request must not insert overseas cards after that first paint. */
  var worldExpired = false, worldAbort = typeof AbortController === 'function'
    ? new AbortController() : null;
  var worldOptions = worldAbort ? {signal: worldAbort.signal} : {};
  function finishWorldSource() {
    if (WORLD_READY) return;
    WORLD_READY = true;
    if (EV_READY) renderHomeAgenda();
  }
  var worldDeadline = setTimeout(function () {
    worldExpired = true;
    if (worldAbort) worldAbort.abort();
    finishWorldSource();
  }, 5000);
  fetch('/world-events.json', worldOptions).then(function (r) {
    return r.ok ? r.json() : null;
  }).catch(function () { return null; }).then(function (j) {
    if (worldExpired) return;
    if (j && (j.events || []).length) return loadWorld(j, false);
    return fetch('/regional-events.json', worldOptions).then(function (r) {
      return r.ok ? r.json() : null;
    }).catch(function () { return null; }).then(function (k) {
      if (!worldExpired && k) loadWorld(k, true);
    });
  }).catch(function () { /* Source failure leaves the curated Today usable. */ })
    .finally(function () { clearTimeout(worldDeadline); finishWorldSource(); });
  function words(n) { return String(n).toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(function (w) { return w.length > 4 && !/^(pokemon|event|festival|during|enjoy|bountiful|debut|chance|encounter|storms|fireball|rescue|explore)$/.test(w); }); }
  function regList() { // an announced game event the live feed already shows is not listed twice
    return REG.filter(function (x) {
      if (x.end <= now() || isHidden(x.id)) return false;
      /* Regional listings—physical or region-locked in-game—are never suppressed by a similarly titled game card. */
      if (x.scope !== 'global') return true;
      /* A global/world-list item that is the same event as one of our own cards is not listed twice. */
      if (window.GODEDUPE && EV.some(function (ev) { return GODEDUPE.same({ name: x.name, place: x.place, start: +x.start, end: +x.end }, { name: ev.name, place: '', start: +ev.start, end: +ev.end }, REGGAZ).verdict === 'same'; })) return false;
      var w = words(x.name);
      return !EV.some(function (ev) { return ev.start <= x.end && ev.end >= x.start && words(ev.name).some(function (t) { return w.indexOf(t) >= 0; }); });
    });
  }
  /* Regional entries are in person unless the source-backed mode explicitly marks a regional in-game event. */
  function regInPerson(e) { return LIB.isInPersonWorldEvent(e); }
  function regDay(day) {
    var d0 = startOfDay(day).getTime(), d1 = addDays(startOfDay(day), 1).getTime();
    return regList().filter(function (r) {
      if (r.end.getTime() <= d0 || r.start.getTime() >= d1) return false;
      return !r.long || startOfDay(r.start).getTime() === d0;
    });
  }
  function calItems(day) {
    var g = regSel === 'all' || regSel === 'global' ? dayEvents(day) : [], r = regDay(day).filter(function (x) { return regSel === 'all' || (regSel === 'global' ? x.scope === 'global' : x.scope !== 'global' && x.area === regSel); });
    return { g: g, r: r };
  }
  function agendaRow(it, isReg) {
    var pl = isReg && window.GOPLACES ? GOPLACES.forEvent(it) : [];  // real-life events with sourced venues get a pin button
    var pin = pl.length ? '<button type="button" class="agx agpin" data-places="' + (pl.length === 1 ? esc(pl[0].id) : '') + '" data-placesq="' + (pl.length === 1 ? '' : esc(it.name)) + '" aria-label="Location and coordinates for ' + esc(it.name) + '" title="Location and coordinates">📍<span>Coords</span></button>' : '';
    var ig = isReg ? '<button type="button" class="agx agig" data-igcard="' + esc(it.id) + '" data-infographic="' + esc(it.id) + '" aria-label="Open infographic for ' + esc(it.name) + '"></button>' : '';  // the picture-check state is labelled "Poster" by the stylesheet
    var hide = it.travel ? '' : '<button type="button" class="agx" data-hide="' + esc(it.id) + '" aria-label="Hide ' + esc(it.name) + '" title="Hide this event (show it again from Hidden by you)"><span class="agx-ic" aria-hidden="true">✕</span><span class="agx-cap" aria-hidden="true">Hide</span></button>';
    return '<div class="agw">' + agendaInner(it, isReg) + '<div class="ag-actions">' + pin + ig + hide + '</div></div>';
  }
  function catalogueDetailAttr(it) {
    var model=window.GOEventRegistry&&GOEventRegistry.find(it.catalogueId||it.id);
    return model?' data-open="'+esc(model.eventId)+'"':'';
  }
  function agendaInner(it, isReg) {
    if (isReg) {
      var mult = it.end.getTime() - it.start.getTime() > 864e5;
      var when = it.ongoing ? 'Ongoing · no announced end' : it.travel ? travelDateText(it) : (mult ? fmtRangeD(it.start, it.end) : fmtD(it.start));
      return '<a class="agr reg"'+catalogueDetailAttr(it)+' href="' + esc(it.src.url) + '" target="_blank" rel="noopener noreferrer" style="--k:' + REGCOL + '"><i></i><span class="agt"><b>' + esc(it.name) + '</b><small>' + (it.place ? esc(it.place) + ' · ' : '') + esc(when) + '</small></span><em>' + (regInPerson(it) ? 'In person · ' : '') + esc(it.area) + '</em></a>';
    }
    var k = kindOf(it);
    return '<button type="button" class="agr" data-open="' + esc(it.id) + '" style="--k:' + k[1] + '"><i></i><span class="agt"><b>' + esc(it.name) + '</b><small>' + esc(whenText(it)) + '</small></span><em>' + esc(k[0]) + '</em></button>';
  }
  function travelKey(value) {
    return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  }
  function travelDateLabel(value) {
    var m = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    var month = +m[2] - 1, day = +m[3], year = +m[1];
    if (month < 0 || month > 11 || day < 1 || day > 31) return '';
    return day + ' ' + MON[month] + ' ' + year;
  }
  function travelDateText(it) {
    if (it.ongoing) return 'Ongoing · no announced end';
    var a = travelDateLabel(it.sourceStart), b = travelDateLabel(it.sourceEnd);
    if (a && b) return a === b ? a : a + ' – ' + b;
    return it.start && it.end ? (fmtD(it.start) === fmtD(it.end) ? fmtD(it.start) : fmtD(it.start) + ' – ' + fmtD(it.end)) : 'Dates listed by source';
  }
  function drawTravel() {
    var host = $('travel-results'); if (!host) return;
    /* Only real-world regional listings belong in destination plans; global and regional in-game items stay in the schedule, not Travel. */
    var candidates = REG.filter(function (x) {
      return x.end > now() && LIB.isInPersonWorldEvent(x) && x.place && x.sourceStart && (x.ongoing || x.sourceEnd) &&
        x.src && String(x.src.url || '').indexOf('https://') === 0 && !/^dated:/.test(String(x.id || ''));
    });
    var places = {};
    candidates.forEach(function (x) { var p = String(x.place || '').trim(); if (p) places[p] = 1; });
    var dl = $('travel-destinations');
    if (dl) dl.innerHTML = Object.keys(places).sort(function (a, b) { return a.localeCompare(b); }).map(function (p) {
      return '<option value="' + esc(p) + '"></option>';
    }).join('');
    var regions = $('travel-regions');
    var focusedRegion = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-travel-region');
    if (regions) {
      regions.innerHTML = TRAVEL_REGIONS.map(function (r) {
        return '<button type="button" class="fchip" data-travel-region="' + r[0] + '" aria-pressed="' + (travelRegion === r[0]) + '">' + esc(r[1]) + '</button>';
      }).join('');
      if (focusedRegion) {
        var focusTarget = Array.prototype.filter.call(regions.children, function (button) {
          return button.getAttribute('data-travel-region') === focusedRegion;
        })[0];
        if (focusTarget) focusTarget.focus();
      }
    }
    var q = travelKey(travelQuery), filtered = candidates.filter(function (x) {
      if (travelRegion !== 'all' && x.area !== travelRegion) return false;
      var haystack = travelKey([x.place, x.name, x.area].join(' '));
      return !q || haystack.indexOf(q) >= 0;
    }).sort(function (a, b) { return a.start - b.start || String(a.name).localeCompare(String(b.name)); });
    var shownPlaces = {};
    filtered.forEach(function (x) { shownPlaces[x.place] = 1; });
    var summary = $('travel-summary');
    if (summary) summary.textContent = filtered.length + (filtered.length === 1 ? ' published event' : ' published events') + ' across ' + Object.keys(shownPlaces).length + (Object.keys(shownPlaces).length === 1 ? ' listed place' : ' listed places');
    host.innerHTML = filtered.length
      ? filtered.map(function (x) { return agendaRow(Object.assign({}, x, { travel: true }), true); }).join('')
      : '<p class="empty">No published destination events match. Try a broader place or another region.</p>';
  }
  document.addEventListener('goplaces', function () { renderCalendar(); renderTravel(); });
  document.addEventListener('toggle', function (e) { var d = e.target; if (d && d.matches && d.matches('#calreg details.dd[data-k]')) d.setAttribute('data-was', d.open ? '1' : '0'); }, true);
  function drawCalendar() {
    var g = $('calgrid'); if (!g) return;
    if (!calMonth) { var n = now(); calMonth = atDate(civil(n).year,civil(n).month,1); }
    $('calttl').textContent = MON[civil(calMonth).month] + ' ' + civil(calMonth).year;
    var chips = $('calreg');
    var ddOpen = {}; if (chips) Array.prototype.forEach.call(chips.querySelectorAll('details.dd[data-k]'), function (d) { ddOpen[d.getAttribute('data-k')] = d.open; });
    if (chips) chips.innerHTML = '<div class="rgrow">' + REGIONS.map(function (r) { return '<button type="button" class="fchip" data-creg="' + r[0] + '" aria-pressed="' + (regSel === r[0]) + '">' + esc(r[1]) + '</button>'; }).join('') + '</div>'
      + '<span class="seg" role="group" aria-label="Range">' + [['day', 'Day'], ['week', 'Week'], ['month', 'Month']].map(function (r) { return '<button type="button" class="fchip" data-cscope="' + r[0] + '" aria-pressed="' + (scopeSel === r[0]) + '">' + r[1] + '</button>'; }).join('') + '</span>' + (UNDATED.length && (regSel === 'all' || regSel === 'global') ? '<details class="dd" data-k="undated"><summary>Announced, date not published yet (' + UNDATED.length + ')</summary><div class="body">' + UNDATED.map(function (u) { return '<a class="agr reg"'+catalogueDetailAttr(u)+' href="' + esc(u.src.url) + '" target="_blank" rel="noopener noreferrer" style="--k:' + REGCOL + '"><i></i><span class="agt"><b>' + esc(u.name) + '</b><small>' + esc(u.place || 'Dates to be announced') + '</small></span><em>' + esc(u.area || '') + '</em></a>'; }).join('') + '</div></details>' : '');
    var hl = hiddenList().map(function (id) { var e = EV.filter(function (x) { return x.id === id || (x.aliasIds || []).indexOf(id) >= 0; })[0] || REG.filter(function (x) { return x.id === id; })[0]; return e && e.end > now() ? { id: id, name: e.name } : null; }).filter(Boolean);
    if (chips && hl.length) chips.innerHTML += '<details class="dd" data-k="hidden"><summary>Hidden by you (' + hl.length + ')</summary><div class="body">' + hl.map(function (h) { return '<div class="hid"><span>' + esc(h.name) + '</span><button type="button" class="more" data-unhide="' + esc(h.id) + '">Show again</button></div>'; }).join('') + '</div></details>';
    if (chips) Array.prototype.forEach.call(chips.querySelectorAll('details.dd[data-k]'), function (d) { if (ddOpen[d.getAttribute('data-k')]) d.open = true; });
    var first = (civil(calMonth).weekday + 6) % 7, days = civil(atDate(civil(calMonth).year, civil(calMonth).month + 1, 0)).day, today = dayKey(now());
    var h = [['Mon', 'Monday'], ['Tue', 'Tuesday'], ['Wed', 'Wednesday'], ['Thu', 'Thursday'], ['Fri', 'Friday'], ['Sat', 'Saturday'], ['Sun', 'Sunday']].map(function (x) { return '<span class="ch"><span class="ch-short">' + x[0] + '</span><span class="ch-long" aria-hidden="true">' + x[1] + '</span></span>'; }).join('');
    for (var i = 0; i < first; i++) h += '<span class="cc empty"></span>';
    for (var d = 1; d <= days; d++) {
      var dt = atDate(civil(calMonth).year, civil(calMonth).month, d), k = dayKey(dt), it = calItems(dt), cnt = it.g.length + it.r.length;
      var dots = it.g.slice(0, 3).map(function (e) { return '<i style="background:' + kindOf(e)[1] + '"></i>'; }).join('') + it.r.slice(0, 2).map(function () { return '<i class="rg" style="background:' + REGCOL + '"></i>'; }).join('');
      h += '<button type="button" class="cc' + (k === today ? ' today' : '') + (k === calSel ? ' sel' : '') + '" data-cday="' + k + '" aria-label="' + esc(fmtD(dt)) + ', ' + cnt + ' events"><b>' + d + '</b><em>' + dots + '</em></button>';
    }
    g.innerHTML = h;
    // Compact list for the chosen range
    var anchor = calSel ? pd(calSel + 'T12:00') : (dayKey(now()).slice(0, 7) === dayKey(calMonth).slice(0, 7) ? startOfDay(now()) : calMonth);
    var r0, r1, ttl;
    if (scopeSel === 'day') { r0 = startOfDay(anchor); r1 = addDays(r0, 1); ttl = fmtD(r0); }
    else if (scopeSel === 'week') { var dow = (civil(anchor).weekday + 6) % 7; r0 = addDays(startOfDay(anchor), -dow); r1 = addDays(r0, 7); ttl = 'Week of ' + fmtD(r0); }
    else { r0 = atDate(civil(calMonth).year, civil(calMonth).month, 1); r1 = atDate(civil(calMonth).year, civil(calMonth).month + 1, 1); ttl = MON[civil(calMonth).month] + ' ' + civil(calMonth).year; }
    var seen = {}, rows = [];
    for (var t = new Date(r0); t < r1; t = addDays(t, 1)) {
      var x = calItems(t);
      x.g.forEach(function (e) { if (!seen[e.id]) { seen[e.id] = 1; rows.push({ at: e.start, e: e, html: agendaRow(e, false) }); } });
      x.r.forEach(function (e) { if (!seen[e.id]) { seen[e.id] = 1; rows.push({ at: e.start, e: e, html: agendaRow(e, true) }); } });
    }
    regList().forEach(function (e) { if (e.long && !seen[e.id] && e.end > r0 && e.start < r1 && (regSel === 'all' || (regSel === 'global' ? e.scope === 'global' : e.scope !== 'global' && e.area === regSel))) { seen[e.id] = 1; rows.push({ at: e.start, e: e, html: agendaRow(e, true) }); } });
    rows.sort(function (a, b) { return a.at - b.at; });
    /* Thin dividers: ongoing (month-long) first, then one rule per week, so the weeks are easy to tell apart. */
    function groupRows(list) {
      if (scopeSel === 'day') return list.map(function (r) { return r.html; }).join('');
      var ong = list.filter(function (r) { return r.e && (r.e.long || (r.e.end - r.e.start) > 10 * 864e5); }), rest = list.filter(function (r) { return ong.indexOf(r) < 0; });
      var html = '', lastWk = null;
      if (ong.length) html += '<div class="agenda-div"><span>Ongoing</span></div>' + ong.map(function (r) { return r.html; }).join('');
      rest.forEach(function (r) {
        var d0 = startOfDay(new Date(Math.max(r.at, r0))), wk = addDays(d0, -((civil(d0).weekday + 6) % 7)), key = dayKey(wk);
        if (key !== lastWk) { lastWk = key; html += '<div class="agenda-div"><span>Week of ' + esc(fmtD(wk)) + '</span></div>'; }
        html += r.html;
      });
      return html;
    }
    var out = $('calday');
    out.innerHTML = '<h2 class="sec2" style="margin-top:6px">' + esc(ttl) + ' <span class="m">' + rows.length + (rows.length === 1 ? ' event' : ' events') + '</span></h2>'
      + (rows.length ? '<div class="agenda">' + groupRows(rows) + '</div>' : '<p class="empty">Nothing listed for this ' + scopeSel + ' with this filter.</p>')
      + '<p class="note">Teal dots and rows are in-person and regional events around the world. Dates come from the linked source; local start times are on the event\'s own page.</p>';
  }

  /* ---------- Unified weekly raid + Max Battle rotation ---------- */
  var rotWeekTab = 'this';
  /* Each rotating 5-star, Mega and Shadow boss is linkable like an event (infographics, guides). Same ids as scripts/g47ix-publish.mjs. */
  function slug(n) { return String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
  function raidSlots() {
    var out = [], seen = {};
    function canonicalBoss(value) {
      return String(value || '').replace(/, to .*/, '').trim()
        .replace(/^Origin Forme Giratina$/i, 'Giratina (Origin Forme)')
        .replace(/^Altered Forme Giratina$/i, 'Giratina (Altered Forme)')
        .replace(/^Giratina Origin Forme$/i, 'Giratina (Origin Forme)')
        .replace(/^Giratina Altered Forme$/i, 'Giratina (Altered Forme)');
    }
    ((D.rotation) || []).forEach(function (r) {
      [['five', '5-star raids'], ['mega', 'Mega raids'], ['shadow', 'Shadow raids']].forEach(function (k) {
        var names=GOLIB.raidBossNames(r[k[0]]);
        names.concat(names.length>1?[r[k[0]]]:[]).forEach(function(value){
        var boss = canonicalBoss(value); if (!boss) return;
        var start = pd(r.s), end = pd(r.e);
        if (!Number.isFinite(+start) || !Number.isFinite(+end)) return;
        var name = boss + (k[0] === 'five' ? ' 5-star raids' : ' raids');
        var key = slug(boss) + ':' + +start + ':' + +end + ':' + k[0];
        if (seen[key]) return;
        seen[key] = 1;
        out.push({ id: 'raid:' + slug(boss) + ':' + String(r.s).slice(0, 10), name: name, kind: 'raid', start: start, end: end, featured: [{ name: boss }], bonuses: [], notes: [], tags: [], source: 'Raid rotation', rotationBoss: boss });
        });
      });
    });
    return out;
  }
  function raidSlotFor(boss, r) { var id = 'raid:' + slug(String(boss || '').replace(/, to .*/, '').trim()) + ':' + String(r.s).slice(0, 10); return raidSlots().filter(function (x) { return x.id === id; })[0]; }
  function drawRot() {
    var el = $('rotnow'); if (!el || !D.rotation) return;
    var t = now(), rot = D.rotation, max = D.maxBattles || [];
    var day = startOfDay(t);
    var monday = addDays(day,-((civil(day).weekday + 6) % 7));
    function addDay(d,n){return addDays(d,n);}
    function key(d){return dayKey(d);}
    function range(a,b) { return fmtD(a) + ' – ' + fmtD(b); }
    // Use interval overlap, not weekday samples: short and weekend rotations matter too.
    function weekRotations(a, end) {
      return rot.filter(function(r){return pd(r.s)<end&&pd(r.e)>a&&pd(r.e)>t;})
        .sort(function(x,y){return pd(x.s)-pd(y.s);});
    }
    function maxEvents(a,end){
      if(!window.GOEventRegistry)return [];
      return GOEventRegistry.events().filter(function(model){return model.schedule&&model.lifecycle!=='cancelled'&&model.groups&&model.groups.max&&model.groups.max.length;}).map(function(model){return GOEventRegistry.display(model);}).filter(function(event){return event.instantKnown&&event.start<end&&event.end>a&&event.end>t;});
    }
    /* No weekly Power Spot rotation yet: show the Max Battle roster the dated event itself publishes (same catalogue record as Today and Details). */
    function cpChip(cp, label) {
      if (!Array.isArray(cp) && typeof cp !== 'number') return '';
      var txt = Array.isArray(cp) ? cp[0].toLocaleString('en-AU') + '–' + cp[1].toLocaleString('en-AU') : cp.toLocaleString('en-AU');
      return '<span class="rc-cp" title="' + esc(label) + '">CP ' + esc(txt) + '</span>';
    }

    /* A verified source CP pair takes precedence; when the source has no CP,
       reuse our existing Game Master 15/15/15 calculation. Never fabricate a
       boosted value, change the catch form or claim an actual weather boost. */
    function raidCatchValues(cp,boss) {
      var p=hundoPair({kind:'raid'}, {name:boss});
      var good=function(n){return Number.isSafeInteger(n)&&n>=10&&n<=10000;};
      if(Array.isArray(cp)&&cp.length===2&&good(cp[0])&&good(cp[1])&&cp[1]>=cp[0])
        return {normal:cp[0],boosted:cp[1],source:'published'};
      if(good(cp))return {normal:cp,boosted:p&&p.n===cp?p.b:null,source:'published'};
      return p?{normal:p.n,boosted:p.b,source:'game-master'}:null;
    }
    function raidTierCorner(tier) {
      var label=String(tier||'').trim();
      if(!/^(?:[1-9]★|Mega|Primal|Elite|Shadow(?: [1-9]★)?)$/.test(label))return '';
      var readable=label.replace(/([1-9])★/g,'$1 star');
      return '<span class="rc-tier rc-tier-corner" aria-label="'+esc(readable+' raid tier')+'"><img src="/ico/g/raid.webp" alt="" loading="lazy" decoding="async" width="12" height="12">'+esc(label)+'</span>';
    }
    function raidCatchChips(cp,boss) {
      var p=raidCatchValues(cp,boss);if(!p)return '';
      return '<span class="rc-iv-catch" role="text" aria-label="'+esc('100% IV raid catch CP '+p.normal+(p.boosted?', weather boosted '+p.boosted:''))+'"><span class="rc-cp rc-perfect" title="Perfect 15/15/15 raid catch at Level 20"><small>100% IV</small> '+p.normal.toLocaleString('en-AU')+'</span>'+(p.boosted?'<span class="rc-cp rc-weather" title="Possible weather-boosted perfect 15/15/15 raid catch at Level 25"><small>Weather</small> '+p.boosted.toLocaleString('en-AU')+'</span>':'')+'</span>';
    }
    function eventLink(name) {
      var model = name && window.GOEventRegistry && GOEventRegistry.events().filter(function (m) { return m && m.title && GOLIB.norm(m.title) === GOLIB.norm(name); })[0];
      var ev = model && GOEventRegistry.display(model);
      return ev ? '<button type="button" class="rc-chip rc-event" data-open="' + esc(ev.id) + '" aria-label="Open event details for ' + esc(name) + '">Part of ' + esc(name) + ' ›</button>' : '';
    }
    function windowChip(startMs, endMs) {
      var st = GOLIB.raidWindowState(startMs, endMs, now().getTime());
      return st.text ? '<span class="rw-count rw-count-' + st.phase + '" role="text">' + esc(st.text) + '</span>' : '';
    }
    /* A curated per-tier roster (data.json maxRosters) when the source published one; otherwise the catalogue roster; otherwise an honest empty state. */
    function tieredRoster(events){
      var out=[];
      events.forEach(function(event){
        var roster=GOLIB.maxRosterFor(D.maxRosters,event.name,+event.start,+event.end);if(!roster)return;
        var rows=roster.tiers.map(function(tier){
          var day=tier.day?fmtD(pd(tier.day+'T12:00')):'';
          var mons=(tier.names||[]).map(function(n){
            return '<div class="rw-max-pokemon" data-max-boss="'+esc(n)+'">'+monArt({kind:'max',tags:[],name:''},{name:n},'ea')+'<div class="rw-max-txt"><span class="rc-tier">'+esc(tier.tier)+'</span><b>Dynamax '+esc(n)+'</b>'+
              ((window.GOTYPES&&GOTYPES.facts(n))?'<span class="rtype">'+GOTYPES.facts(n).types.map(function(t){return tico(t);}).join('')+'</span>':'')+
              '<span class="rc-meta">'+cpChip(tier.cp&&tier.cp[n],'Level 20 perfect IV')+(tier.debut?'<span class="rc-chip rc-debut">Dynamax debut</span>':'')+'</span></div></div>';
          }).join('');
          return '<div class="rw-max-tier"><p class="rw-tier-head"><b>'+esc(tier.tier)+' Max Battles</b>'+(day?'<span>'+esc(day)+' · 6–7 pm local</span>':'<span>All event</span>')+'</p>'+mons+'</div>';
        }).join('');
        out.push('<div class="rw-max rw-max-roster"><span class="rw-label">Max Battles · '+esc(event.name)+'</span><p class="rw-window">'+esc(roster.note||'')+'</p>'+windowChip(+event.start,+event.end)+rows+
          (/^https:\/\/leekduck\.com\/events\/[a-z0-9-]+\/?$/i.test(roster.sourceUrl||'')?'<a class="rw-source" href="'+esc(roster.sourceUrl)+'" target="_blank" rel="noopener noreferrer" aria-label="Max Battle source on Leek Duck">Leek Duck source ↗</a>':'')+'</div>');
      });
      return out.join('');
    }
    function eventMaxRoster(events){
      var tiered=tieredRoster(events);if(tiered)return tiered;
      var rows=[];
      events.forEach(function(event){
        var model=window.GOEventRegistry&&GOEventRegistry.find(event.id);if(!model||!model.groups||!model.groups.max)return;
        var seen={};model.groups.max.forEach(function(entry){
          var mon=(model.pokemon||[]).filter(function(p){return p.key===entry.identityKey;})[0];if(!mon||seen[mon.key])return;seen[mon.key]=1;
          rows.push('<div class="rw-max-pokemon">'+monArt({kind:'max',tags:[],name:''},{name:mon.name.replace(/^Dynamax\s+/i,''),shiny:mon.shiny==='yes'?'yes':undefined},'ea')+'<div class="rw-max-txt"><b>'+esc(mon.name)+'</b><small>'+esc(event.name)+'</small></div></div>');
        });
      });
      return '<div class="rw-max"><span class="rw-label">Max Battles</span>'+(rows.length?'<p class="rw-window">Published roster · day-by-day schedule in the event details</p>'+rows.join(''):'<p class="muted rw-empty">Max Battles not announced for this week yet.</p>')+'</div>';
    }
    function tico(t, ttl) { return '<img class="ti" src="/ico/g/type-' + String(t).toLowerCase() + '.webp" alt="' + esc(t) + '" title="' + esc(t) + '" loading="lazy" decoding="async">'; }
    function raidEvent(name, r) { return raidSlotFor(name, r) || null; }
    function cell(label, name, r) {
      if (!name) return '';
      /* One Pokémon per row. A slot naming both Mega Charizard forms becomes two rows, each with full-size art. */
      var names = GOLIB.raidBossNames(name);
      return names.map(function (n) {
        var f = window.GOTYPES && GOTYPES.facts(n), real = window.GOLIB && GOLIB.raidEventFor(EV, n, label, pd(r.s).getTime(), pd(r.e).getTime()), ev = real || raidEvent(n, r);
        var ib = ev ? '<button type="button" class="info-open rc-info" data-infographic="' + esc(ev.id) + '" aria-label="Open infographic for ' + esc(n) + '">▧ Infographic</button>' : '';
        if (real) ib += '<button type="button" class="rc-info rc-details" data-open="' + esc(real.id) + '" aria-label="Open event details for ' + esc(n) + '">ⓘ Details</button>';
        var shareValue = label === '5★' ? r.five : label === 'Mega' ? r.mega : label === 'Shadow' ? r.shadow : '';
        var shareWindow = shareValue && !/,\s*to\s/i.test(String(shareValue)) ? { start: r.s || '', end: r.e || '' } : { start: '', end: '' };
        var share = '<button type="button" class="rc-info rc-share" data-raid-share data-raid-boss="' + esc(n) + '" data-raid-kind="' + esc(label) + '" data-raid-start="' + esc(shareWindow.start) + '" data-raid-end="' + esc(shareWindow.end) + '" aria-label="Share ' + esc(n) + ' ' + esc(label) + ' raid details">↗ Share</button>';
        var cpv = r.cp && r.cp[n], shinyOk = Array.isArray(r.shiny) && r.shiny.indexOf(n) >= 0;
        var chips = raidCatchChips(cpv, n) + (shinyOk ? '<span class="rc-chip rc-shiny">✦ Shiny available</span>' : '');
        return '<div class="rc" data-boss="' + esc(n) + '"' + (label === '5★' || label === 'Mega' ? ' data-guide="' + esc(n) + '"' : '') + '><div class="rc-form"><span class="rc-raid-art">' + art(n, 'ea') + raidTierCorner(label) + '</span><div class="rc-txt"><b>' + esc(n) + '</b>' +
          (f ? '<span class="rtype">' + f.types.map(function (t) { return tico(t); }).join('') + '</span><span class="rweak" title="Weak to">▾ ' + f.weak.map(function (t) { return tico(t); }).join('') + '</span>' : '') + (chips ? '<span class="rc-meta">' + chips + '</span>' : '') + '</div></div>' + ib + share + '</div>';
      }).join('');
    }
    function lowSourceLink(l) {
      var url = String(l && l.sourceUrl || ''), source = '';
      if (/^https:\/\/pokemongohub\.net\/post\/guide\/current-go-raids\/?$/i.test(url)) source = 'Pokémon GO Hub source';
      if (/^https:\/\/leekduck\.com\/raid-bosses\/?$/i.test(url)) source = 'Leek Duck source';
      return source ? '<a class="rw-source" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" aria-label="Lower-tier raid bosses · ' + source + '">' + source + ' ↗</a>' : '';
    }
    function lowTier(r, weekStart, weekEnd) {
      var l = r && r.low;
      var empty = '<p class="muted rw-low rw-low-empty">No verified 1★, 3★ or Shadow 1–3★ roster is available for this rotation window.</p>';
      if (!l) return empty;
      function group(scope, tiers) {
        var scopeWindow = l.windows && l.windows[scope];
        var start = scopeWindow ? pd(scopeWindow.start) : pd(r.s), end = scopeWindow ? pd(scopeWindow.end) : pd(r.e);
        if (!(start < end && start < weekEnd && end > weekStart && end > t)) return '';
        var cards = tiers.map(function (tier) {
          return (l[tier[1]] || []).map(function (n) { return cell(tier[0], n, r); }).join('');
        }).join('');
        if (!cards) return '';
        var heading = scope === 'shadow' ? 'Shadow 1–3★ raids' : '1–3★ raids';
        return '<span class="rw-label">' + heading + '</span>' +
          (scopeWindow ? '<p class="rw-window">' + esc(fmtD(start) + ', ' + fmtT(start) + ' – ' + fmtD(end) + ', ' + fmtT(end)) + ' · local time</p>' : '') +
          '<div class="rcs rcs-low">' + cards + '</div>';
      }
      var groups = group('regular', [['1★', 'one'], ['3★', 'three']]) +
        group('shadow', [['Shadow 1★', 'shadowOne'], ['Shadow 3★', 'shadowThree']]);
      if (!groups) return empty;
      return '<details class="rw-low"><summary>1–3★ raid bosses</summary>' +
        (l.observed ? '<p class="rw-window">Observed ' + esc(fmtD(pd(l.observed + 'T12:00'))) + '</p>' : '') +
        lowSourceLink(l) + groups + '</details>';
    }
    function raidSourceLink(r) {
      var url = String(r && r.sourceUrl || '');
      if (!/^https:\/\/leekduck\.com\/events\/[a-z0-9-]+\/?$/i.test(url)) return '';
      return '<a class="rw-source" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" aria-label="Source schedule on Leek Duck">Leek Duck source ↗</a>';
    }
    function weekCard(offset) {
      var a = addDay(monday, offset * 7), b = addDay(a, 6), end = addDay(a, 7);
      var battles = max.filter(function(m){ return m[0] < key(end) && m[1] >= key(a); });
      var body = '';
      var rotationRows = weekRotations(a,end).map(function(r){
        var active=pd(r.s)<=t&&t<pd(r.e);
        var upcoming='From '+fmtD(pd(r.s))+', '+fmtT(pd(r.s));
        var label=active?'Current raid rotation':offset===0?'Next raid rotation · '+fmtD(pd(r.s))+', '+fmtT(pd(r.s)):pd(r.s)<=a?'At start of week':upcoming;
        return {r:r,label:label,cls:active?'rw-current':'rw-next'};
      });
      var hasEventRaidDays=(D.events||[]).some(function(ev){return (ev.raidDays||[]).some(function(slot){var start=pd(slot.date+'T00:00');return start<end&&addDays(start,1)>a&&addDays(start,1)>t;});});
      if (!rotationRows.length && !hasEventRaidDays) body += '<p class="empty">No raid rotation published for this week yet.</p>';
      rotationRows.forEach(function (row) {
        var r = row.r;
        body += '<div class="rw-raid ' + row.cls + '"><span class="rw-label">' + esc(row.label) + '</span><p class="rw-window">' + esc(fmtD(pd(r.s)) + ', ' + fmtT(pd(r.s)) + ' – ' + fmtD(pd(r.e)) + ', ' + fmtT(pd(r.e))) + ' · local time</p>' + '<div class="rw-rel">' + windowChip(+pd(r.s), +pd(r.e)) + eventLink(r.event) + '</div>' + raidSourceLink(r) + '<div class="rcs">' +
          cell('5★', r.five, r) + cell('Mega', r.mega, r) + cell('Shadow', String(r.shadow || '').replace(/, to .*/, ''), r) + '</div>' + lowTier(r,a,end) + '<p class="evc-when">Raid Hour: ' + esc(r.rh || 'Not listed') + '</p></div>';
      });
      // Event-specific raid days are not ordinary continuous rotations. Keep each
      // published day's five-star raids and Max Battles visible in Battle.
      (D.events || []).forEach(function(event){
        if(!Array.isArray(event.raidDays))return;
        event.raidDays.forEach(function(slot){
          var start=pd(slot.date+'T00:00'), finish=addDays(start,1);
          if(!(start<end&&finish>a&&finish>t))return;
          var source=/^https:\/\/(?:pokemongo\.com|www\.pokemongo\.com)\//.test(event.sourceUrl||'')
            ? '<a class="rw-source" href="'+esc(event.sourceUrl)+'" target="_blank" rel="noopener noreferrer">Official event source ↗</a>':'';
          var raidRows=(slot.five||[]).map(function(name){
            return cell('5★',name,{s:slot.date+'T00:00',e:slot.date+'T23:59',five:name});
          }).join('');
          var maxRows=(slot.max||[]).map(function(name){
            return '<div class="rw-max-pokemon" data-max-boss="'+esc(name)+'">'+monArt({kind:'max',tags:[],name:''},{name:name},'ea')+'<div class="rw-max-txt"><b>'+esc(name)+'</b><small>Event Max Battle</small></div></div>';
          }).join('');
          body+='<div class="rw-raid rw-event-day" data-event-raid-day="'+esc(slot.date)+'"><span class="rw-label">'+esc(event.t)+' · '+esc(fmtD(start))+'</span>'+
            '<p class="rw-window">Event-specific schedule · local date</p><div class="rw-rel">'+eventLink(event.t)+'</div>'+source+
            (raidRows?'<div class="rcs">'+raidRows+'</div>':'')+
            (maxRows?'<div class="rw-max"><span class="rw-label">Max Battles</span>'+maxRows+'</div>':'')+'</div>';
        });
      });
      body += battles.length ? battles.map(function(mb){
        var label='Max Battle rotation';
        return '<div class="rw-max"><span class="rw-label">'+label+'</span><p class="rw-window">'+esc(fmtD(pd(mb[0]+'T12:00'))+' – '+fmtD(pd(mb[1]+'T12:00')))+' · local dates</p><div class="rw-max-pokemon">'+monArt({kind:'max',tags:[],name:''},{name:mb[2]},'ea')+'<div><b>'+esc(mb[2])+'</b><small>Featured at Power Spots</small></div></div>'+(civil(pd(mb[0]+'T12:00')).weekday===1?'<p class="muted">Max Monday spotlight · '+esc(fmtD(pd(mb[0]+'T12:00')))+' · 6 am–9 pm local time</p>':'')+'</div>';
      }).join('') : '';
      var related=maxEvents(a,end);
      if(!battles.length){var publishedMaxRoster=eventMaxRoster(related);if(!hasEventRaidDays||publishedMaxRoster.indexOf('rw-empty')===-1)body+=publishedMaxRoster;}
      if(related.length)body+='<section class="rw-event-links"><h3>Max Battle events</h3>'+related.map(function(event){return '<button type="button" class="rw-max-event" data-open="'+esc(event.id)+'"><b>'+esc(event.name)+'</b><span>'+esc(timeMeta(event))+'</span>'+(event.region?'<small>'+esc(event.region)+'</small>':'')+'</button>';}).join('')+'</section>';
      return '<article class="rotc rw-card"><div class="rw-week-head"><span class="kind">' + esc(offset === 0 ? 'This week' : 'Week of ' + fmtD(a)) + '</span><b>' + esc(range(a,b)) + '</b></div>' + body + '</article>';
    }
    var labels = [{id:'this',text:'This week'},{id:'next',text:'Next week'},{id:'following',text:'Following week'},{id:'future',text:'Future'}];
    var offsets = rotWeekTab === 'this' ? [0] : rotWeekTab === 'next' ? [1] : rotWeekTab === 'following' ? [2] : [3,4,5];
    var knownOffsets = offsets.filter(function(off){
      var a = addDay(monday, off * 7), end = addDay(a, 7);
      return weekRotations(a,end).length || maxEvents(a,end).length || (D.events||[]).some(function(ev){return (ev.raidDays||[]).some(function(slot){var day=pd(slot.date+'T00:00');return day<end&&addDays(day,1)>a&&addDays(day,1)>t;});}) || max.some(function(m){ return m[0] < key(end) && m[1] >= key(a); });
    });
    var tabs = '<div class="rw-tabs" role="tablist" aria-label="Rotation week">' + labels.map(function(x){
      var selected = rotWeekTab === x.id;
      return '<button type="button" class="pill' + (selected ? ' now' : '') + '" data-rotweek="' + x.id + '" role="tab" aria-selected="' + selected + '">' + x.text + '</button>';
    }).join('') + '</div>';
    var cards = knownOffsets.map(weekCard).join('');
    el.innerHTML = '<div class="prio-head"><h2 class="sec2">Raid & Max Battle rotation</h2></div>' + tabs +
      (cards ? '<div class="rw-list">' + cards + '</div>' : '<p class="empty">No further rotations are published yet.</p>') +
      '<p class="note">Raid rotation windows follow their published local times; use the Leek Duck source link where provided. Max Monday spotlights run 6 am–9 pm local time. Shadow legendary raids are available on weekends within the listed rotation. Future weeks appear only where schedule data is available.</p>';
    addGuideLinks(el);
  }
  /* A "Counters guide" button on each 5-star and Mega boss, shown only when /api/guide finds the guide (so it never links to a missing page). */
  var guideCache = {};
  function addGuideLinks(root) {
    Array.prototype.forEach.call(root.querySelectorAll('.rc[data-boss]'), function (row) {
      var boss = row.getAttribute('data-boss');
      if (!boss) return;
      var facts = window.GOTYPES && GOTYPES.facts(boss), weak = facts && Array.isArray(facts.weak) ? facts.weak.filter(function (t, i, a) { return typeof t === 'string' && a.indexOf(t) === i; }) : [];
      if (weak.length && window.GOBEST && !row.querySelector('.rc-best')) {
        var best = document.createElement('button'); best.type = 'button'; best.className = 'rc-info rc-best';
        best.textContent = 'Best attackers'; best.setAttribute('data-best-types', weak.join('|'));
        best.setAttribute('aria-label', 'Best attackers for ' + boss + ' (weak to ' + weak.join(', ') + ')');
        row.appendChild(best);
      }
      if (!row.hasAttribute('data-guide')) return;
      var put = function (d) {
        if (!d || !d.page || !row.isConnected || row.querySelector('.rc-guide')) return;
        var a = document.createElement('a'); a.className = 'rc-info rc-guide'; a.href = d.page; a.target = '_blank'; a.rel = 'noopener noreferrer';
        a.textContent = '⚔ Counters guide'; a.setAttribute('aria-label', 'Counters guide for ' + boss + ' on Pokebattler, by CaptGoldfish');
        row.appendChild(a);
      };
      if (guideCache[boss] !== undefined) return put(guideCache[boss]);
      guideCache[boss] = null;
      fetch('/api/guide?boss=' + encodeURIComponent(boss)).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
        guideCache[boss] = d && d.url && /^https:\/\/www\.pokebattler\.com\//.test(d.page || '') ? d : null; put(guideCache[boss]);
      }).catch(function () { guideCache[boss] = null; });
    });
  }
  document.addEventListener('click', function(e) {
    var b = e.target.closest && e.target.closest('[data-best-types]');
    if (!b) return;
    var types = (b.getAttribute('data-best-types') || '').split('|').filter(Boolean);
    if (!types.length) return;
    if (window.GO && GO.showTab) GO.showTab('collect', 'guides', 'best');
    if (window.GOBEST && GOBEST.showTypes) GOBEST.showTypes(types);
    var target = document.getElementById('tab-best');
    if (target) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  document.addEventListener('click', function(e) {
    var b = e.target.closest && e.target.closest('[data-rotweek]');
    if (!b) return;
    rotWeekTab = b.getAttribute('data-rotweek');
    renderRot();
  });

  var todayTypesReady = !!(window.GOTYPES && window.GOTYPES.ready === true), todayTypesFailed = false;
  document.addEventListener('gotypes', function () { try { todayTypesReady = true; todayTypesFailed = false; renderRot(); var t = now(); renderTodayRaidPrep(todayRotationFor(t)); renderTonight(t, dayKey(t)); } catch (e) {} });
  document.addEventListener('gofn-dex-ready', function () { try { renderRot(); var t = now(); renderTodayRaidPrep(todayRotationFor(t)); renderTonight(t, dayKey(t)); } catch (e) {} });
  document.addEventListener('gobest-ready', function () { try { var t = now(); renderTodayRaidPrep(todayRotationFor(t)); renderTonight(t, dayKey(t)); } catch (e) {} });
  document.addEventListener('gofn-marks', function () { try { var t = now(); renderTonight(t, dayKey(t)); } catch (e) {} });
  setTimeout(function () { if (!todayTypesReady) { todayTypesFailed = true; var t = now(); renderTodayRaidPrep(todayRotationFor(t)); } }, 10000);


  /* ---------- Collection: what I know about your Dex ---------- */
  function renderCoverage() {
    var tab = $('tab-dex'); if (!tab || !Object.keys(DEXGEN).length) return;
    var host = $('gencov');
    if (!host) { host = document.createElement('div'); host.id = 'gencov'; host.className = 'gencov'; var summary=tab.querySelector('.prog'); if(summary&&summary.parentElement===tab)summary.insertAdjacentElement('afterend',host); else tab.insertBefore(host,tab.firstChild); host.addEventListener('click', function (e) { var b = e.target.closest('[data-gen]'); if (!b) return; setGenConfirmed(+b.dataset.gen, b.getAttribute('aria-pressed') !== 'true'); renderCoverage(); renderAll(); if (window.GO && GO.refreshDex) GO.refreshDex(); }); }
    var d = marks(), own = (d.m && d.m.own) || {}, gens = {}, total = 0, owned = 0, conf = [], auto = [];
    Object.keys(DEXGEN).forEach(function (id) { var g = DEXGEN[id]; gens[g] = (gens[g] || 0) + 1; if (genConfirmed(g)) { total++; if (own[id]) owned++; } });
    Object.keys(gens).sort(function (a, b) { return a - b; }).forEach(function (g) { if (genConfirmed(+g)) { conf.push(g); if (genAutoComplete(+g) && usGet('pref:gen:' + g) !== true) auto.push(g); } });
    var all = Object.keys(DEXGEN).length, rest = all - total;
    var open = host.querySelector('details') && host.querySelector('details').open;
    host.innerHTML = '<details class="dd"' + (open ? ' open' : '') + '><summary>Which generations count as Need? <span class="cnt">' + (total ? conf.length + ' of ' + Object.keys(gens).length : 'none yet') + '</span></summary><div class="body">'
      + '<p class="note">' + (total ? 'Gen ' + conf.join(', ') + ' confirmed. Anything unticked there counts as Need; the other generations are left alone.' : 'Pick a generation once you have ticked everything you own in it. Unticked Pokémon there then show as Need on events. Until then nothing is called Need.') + '</p>'
      + '<div class="gc-grid" role="group" aria-label="Confirm generations">' + Object.keys(gens).sort(function (a, b) { return a - b; }).map(function (g) {
        var on = genConfirmed(+g);
        return '<button type="button" class="gc ' + (on ? 'ok' : 'un') + '" data-gen="' + g + '" aria-pressed="' + on + '">' + (on ? '✓ ' : '') + 'Gen ' + g + (genAutoComplete(+g) ? ' · complete' : on ? ' · confirmed' : '') + '</button>';
      }).join('') + '</div></div></details>';
  }
  document.addEventListener('gofn-state', function () { try { renderCoverage(); } catch (e) { } });
  document.addEventListener('gofn-view', function () { try { renderCoverage(); } catch (e) { } });
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('#dexlist')) setTimeout(function () { try { renderCoverage(); } catch (x) { } }, 0); });

  /* ---------- Mega collection + future preparation ---------- */
  /* Only officially released Mega forms are listed. Do not present speculative species as future releases. */
  var EXTRA_MOVE = ['Beedrill','Houndoom','Victreebel','Dragonite','Malamar','Falinks','Skarmory','Raichu X','Raichu Y','Starmie','Chesnaught','Delphox','Greninja','Staraptor','Mewtwo X','Mewtwo Y'];
  var UPCOMING_EXTRA_MOVE = { Manectric: '2026-10-13', Sableye: '2026-11-01' };
  var MEGAS=[
    'Venusaur','Charizard X','Charizard Y','Blastoise','Beedrill','Pidgeot','Alakazam','Slowbro','Gengar','Kangaskhan','Pinsir','Gyarados','Aerodactyl','Mewtwo X','Mewtwo Y','Ampharos','Steelix','Scizor','Heracross','Houndoom','Tyranitar','Sceptile','Blaziken','Swampert','Gardevoir','Sableye','Mawile','Aggron','Medicham','Manectric','Sharpedo','Camerupt','Altaria','Banette','Absol','Glalie','Salamence','Metagross','Latias','Latios','Rayquaza','Lopunny','Garchomp','Lucario','Abomasnow','Gallade','Audino','Diancie','Victreebel','Dragonite','Malamar','Falinks','Skarmory','Raichu X','Raichu Y','Starmie','Chesnaught','Delphox','Greninja','Staraptor'
  ].map(function(name){return [name,'released',EXTRA_MOVE.indexOf(name)>-1,UPCOMING_EXTRA_MOVE[name]||''];});
  /* Extra Charged Attack names as listed by Leek Duck (Mega updates); Manectric's is from the event page. Blank = eligible, name not yet published. */
  var EXTRA_NAME = {'Raichu X':'Volt Tackle+','Raichu Y':'Zap Cannon+','Skarmory':'Drill Peck+','Falinks':'Brick Break+','Starmie':'Liquidation+','Victreebel':'Acid Spray+','Malamar':'Psybeam+','Dragonite':'Outrage+','Chesnaught':'Seed Bomb+','Delphox':'Mystical Fire+','Greninja':'Surf+','Manectric':'Discharge+','Mewtwo X':'Dynamic Punch+','Mewtwo Y':'Future Sight+'};
  /* Megas announced for GO but not out yet come from release-status.json. */
  var MEGA_FUTURE = ['Meganium','Feraligatr','Clefable','Hawlucha','Dragalge','Barbaracle','Pyroar','Scolipede','Excadrill','Chandelure','Emboar','Eelektross','Scrafty','Froslass','Drampa','Zygarde','Chimecho','Absol Z','Garchomp Z','Lucario Z','Heatran','Golurk','Meowstic','Crabominable','Golisopod','Zeraora','Scovillain','Glimmora','Tatsugiri','Baxcalibur','Magearna','Floette','Darkrai'].map(function (n) { return [n, 'future', false, '']; });
  var MEGA_ANN = {}; /* names Niantic has announced; the rest of the list is from Serebii's roster and is not announced for GO */
  try { window.GOLIB.jsonOrNull('/release-status.json').then(function (R) { if (!R || !R.unreleased) return; R.unreleased.forEach(function (u) { var m = /^Mega\s+(.+)$/i.exec(u.name || ''); if (m) MEGA_ANN[m[1]] = 1; if (m && MEGAS.every(function (x) { return x[0] !== m[1]; }) && MEGA_FUTURE.every(function (x) { return x[0] !== m[1]; })) MEGA_FUTURE.push([m[1], 'future', false, '']); }); try { renderMegas(); } catch (e) { } }).catch(function () { }); } catch (e) { }
  function megaKey(name,field){return 'mega:'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-')+':'+field;}
  function megaVal(name,field){return usGet(megaKey(name,field))===true;}
  function renderMegas(){
    var host=$('mega-list'); if(!host)return;
    var q=String(($('mega-search')||{}).value||'').toLowerCase().trim(), filter=($('mega-filter')||{}).value||'all';
    var goal=(document.querySelector('input[name="mega-goal"]:checked')||{}).value||'hundo';
    var rows=MEGAS.concat(MEGA_FUTURE).filter(function(m){
      var n=m[0],released=m[1]==='released',h=megaVal(n,'hundo'),sh=megaVal(n,'shundo'),sm=megaVal(n,'supermax'),mv=m[2]===true,upcoming=m[3];
      if(q&&!n.toLowerCase().includes(q))return false;
      if(filter==='released'&&!released)return false;if(filter==='future'&&released)return false;
      if(filter==='supermax'&&!sm)return false;if(filter==='move'&&!mv&&!upcoming)return false;
      if(filter==='maxlevel'&&!megaVal(n,'maxlevel'))return false;if(filter==='nomax'&&megaVal(n,'maxlevel'))return false;if(filter==='hundo'&&!h)return false;if(filter==='shundo'&&!sh)return false;
      if(filter==='unprepared'&&(goal==='hundo'?h:goal==='shundo'?sh:h&&sh))return false;
      return true;
    });
    var releasedCount=MEGAS.length;
    var cnt=function(f){return MEGAS.filter(function(m){return megaVal(m[0],f)}).length};
    var hc=cnt('hundo'),shc=cnt('shundo'),mlc=cnt('maxlevel');
    var ready=MEGAS.filter(function(m){return megaVal(m[0],'hundo')&&megaVal(m[0],'maxlevel')}).length;
    var none=MEGAS.filter(function(m){return !megaVal(m[0],'hundo')&&!megaVal(m[0],'shundo')}).length;
    var maxed=MEGAS.filter(function(m){return megaVal(m[0],'supermax')}).length;
    var moveCount=MEGAS.filter(function(m){return m[2]===true}).length;
    var upcomingCount=MEGAS.filter(function(m){return !!m[3]}).length;
    var tile=function(n,l,of){return '<div class="mega-stat"><b>'+n+(of?'<small>/'+of+'</small>':'')+'</b><span>'+l+'</span></div>'};
    $('mega-summary').innerHTML=tile(hc,'Hundo ready',releasedCount)+tile(shc,'Shundo ready',releasedCount)+tile(mlc,'Maxed out',releasedCount)+tile(maxed,'Super Max achieved',releasedCount)+tile(ready,'Hundo and max level',releasedCount)+tile(none,'No hundo or shundo yet',releasedCount)+tile(moveCount,'Extra-move eligible',releasedCount);
    host.innerHTML=rows.length?rows.map(function(m){
      var n=m[0],released=m[1]==='released',h=megaVal(n,'hundo'),sh=megaVal(n,'shundo'),sm=megaVal(n,'supermax'),mv=m[2]===true,upcoming=m[3];
      var full='Mega '+n, en=EXTRA_NAME[n];
      return '<article class="mega-row"><div class="mega-mon"><div class="mega-pair">'+art(full,'ea')+'</div><div class="mega-name"><h3>'+esc(full)+'</h3><span class="mega-status '+(released?'is-released':'is-future')+'">'+(released?'Released in GO':MEGA_ANN[n]?'Announced, not released in GO yet':'Not released in GO yet, not announced')+'</span>'+(mv&&en?'<span class="mega-move">Extra Charged Attack: <b>'+esc(en)+'</b></span>':mv?'<span class="mega-move">Extra Charged Attack: name not published yet</span>':'')+'</div><div class="mega-shiny" title="Shiny '+esc(full)+'">'+art({n:full,shiny:true},'ea')+'</div></div>'
       +'<div class="mega-checks"><label><input type="checkbox" data-mega="'+esc(n)+'" data-field="hundo" aria-label="Hundo ready: '+esc(n)+'" '+(h?'checked':'')+'> Hundo ready</label><label><input type="checkbox" data-mega="'+esc(n)+'" data-field="shundo" aria-label="Shundo ready: '+esc(n)+'" '+(sh?'checked':'')+'> Shundo ready</label>'
       +'<label><input type="checkbox" data-mega="'+esc(n)+'" data-field="maxlevel" aria-label="Maxed out: '+esc(n)+'" '+(megaVal(n,'maxlevel')?'checked':'')+'> Maxed out</label>'+(released&&(mv||upcoming)?'<label><input type="checkbox" data-mega="'+esc(n)+'" data-field="supermax" aria-label="Super Max achieved: '+esc(n)+'" '+(sm?'checked':'')+'> Super Max achieved</label><span class="mega-eligibility" aria-label="Additional Charged Attack eligibility">'+(mv?'Extra Charged Attack eligible'+(en?' · '+esc(en):''):'Extra Charged Attack announced · '+upcoming+(en?' · '+esc(en):''))+'</span>':'<span class="mega-pill-red">Super Max not released yet</span>')+'</div></article>';
    }).join(''):(filter==='future'?'<p class="empty">No officially announced unreleased Mega forms are listed yet. Speculative forms are intentionally excluded.</p>':'<p class="empty">No Mega forms match these filters.</p>');
  }
  document.addEventListener('change',function(e){
    var el=e.target;
    if(el.matches&&el.matches('[data-mega][data-field]')){usSet(megaKey(el.dataset.mega,el.dataset.field),el.checked);renderMegas();}
    if(el.name==='mega-goal'||el.id==='mega-filter')renderMegas();
  });
  var mq=$('mega-search');if(mq)mq.addEventListener('input',renderMegas);
  document.addEventListener('gofn-state',function(){try{renderMegas();}catch(e){}});
  document.addEventListener('gofn-view',function(e){if(e.detail&&e.detail.tab==='collect'&&e.detail.sub==='megas')renderMegas();});
  renderMegas();

  /* ---------- Collect: opportunities ---------- */
  function opportunities() {
    var t = now(), by = {};
    EV.forEach(function (ev) {
      if (phase(ev, t) === 'ended' || !announced(ev) || ev.long || ev.start > addDays(t, 28)) return;
      ev.featured.forEach(function (f) {
        if (f.role === 'shiny_form') return;
        var o = ownState(f.name, f.costume, f.identity), spec = o.tk || o.state === 'form' || LIB.parseForm(f.name).special, key = (spec ? f.name : o.base).toLowerCase();
        if (!by[key]) by[key] = { name: spec ? f.name : o.base, o: o, evs: [], costume: !!f.costume, label: f.label };
        if (by[key].evs.indexOf(ev) < 0) by[key].evs.push(ev);
      });
    });
    var out = Object.keys(by).map(function (k) { by[k].evs.sort(function (a, b) { return a.start - b.start; }); return by[k]; });
    out.sort(function (a, b) { return a.evs[0].start - b.evs[0].start; });
    return out;
  }
  function markBtns(tk, label) {
    var v = usGet(tk);
    return '<div class="mk" role="group" aria-label="Mark ' + esc(label) + '"><button type="button" data-mark="' + esc(tk) + '" data-val="1" aria-pressed="' + (v === 1) + '" aria-label="Have: ' + esc(label) + '">Have</button><button type="button" data-mark="' + esc(tk) + '" data-val="0" aria-pressed="' + (v === 0) + '" aria-label="Need: ' + esc(label) + '">Need</button>'
      + (v !== undefined ? '<button type="button" data-mark="' + esc(tk) + '" data-val="" class="mk-clear" aria-label="Clear mark: ' + esc(label) + '">Clear</button>' : '') + '</div>';
  }
  function opportunityEventRow(e) {
    return '<li><button type="button" class="opp-event" data-open="' + esc(e.id) + '" aria-label="Event details: ' + esc(e.name) + '"><b>' + esc(e.name) + '</b><span>' + esc(timeMeta(e)) + ' · ' + esc(countdown(e)) + '</span></button></li>';
  }
  function oppCard(x) {
    var o = x.o, evs = x.evs.slice(0, 3), chip = { missing: '<span class="st st-need">Need</span>', have: '<span class="st st-n">Have</span>', form: '<span class="st st-d">Not collectible</span>', unknown: '<span class="st st-n">Not tracked</span>', unreleased: '<span class="st st-n">Not released yet</span>' }[o.state];
    var fol = isFollowed(x.name);
    return '<article class="opp ' + o.state + '"><div class="opp-art">' + art({ n: o.base, costume: x.costume, label: x.label }, 'ea') + '</div><div class="opp-main">'
      + '<div class="opp-top"><h3>' + esc(x.name) + '</h3>' + chip + '<button type="button" class="fbtn" data-follow="' + esc(x.name) + '" aria-pressed="' + fol + '" aria-label="Follow ' + esc(x.name) + '">' + (fol ? '★' : '☆') + '</button></div>'
      + (o.why ? '<p class="muted opp-why">' + esc(o.why) + '</p>' : '')
      + (o.tk ? markBtns(o.tk, x.name) : '')
      + '<ul class="opp-evs">' + evs.map(opportunityEventRow).join('') + '</ul>'
      + (x.evs.length > 3 ? '<details class="opp-more"><summary>' + (x.evs.length - 3) + ' more events</summary><ul class="opp-evs">' + x.evs.slice(3).map(opportunityEventRow).join('') + '</ul></details>' : '') + '</div></article>';
  }
  function drawOpps() {
    var el = $('opps'); if (!el) return;
    var active = document.activeElement, focusAttr = active && el.contains(active) ? ['data-follow', 'data-mark', 'data-open'].filter(function (key) { return active.hasAttribute(key); })[0] : '';
    var expanded = Array.from(el.querySelectorAll('.opp-more[open]')).map(function (more) { return more.closest('.opp').querySelector('[data-follow]').getAttribute('data-follow'); });
    var focusCard = active && active.closest('.opp');
    var focusName = focusCard && focusCard.querySelector('[data-follow]').getAttribute('data-follow');
    var focusValue = focusAttr ? active.getAttribute(focusAttr) : '', focusMark = focusAttr === 'data-mark' ? active.getAttribute('data-val') : '';
    var all = opportunities(), query = $('opp-search') ? $('opp-search').value : '', mode = $('opp-filter') ? $('opp-filter').value : 'all';
    var list = LIB.filterOpportunities(all, query, mode, isFollowed), known = Object.keys(DEXGEN).some(function (id) { return genConfirmed(DEXGEN[id]); }) || usKeys('form:').length > 0;
    var need = list.filter(function (x) { return x.o.state === 'missing'; });
    var debut = list.filter(function (x) { return (x.o.state === 'unknown' || x.o.state === 'form' || x.o.state === 'unreleased') && x.evs.some(function (ev) { return ev.kind === 'debut'; }); });
    var debutKeys = {};
    debut.forEach(function (x) { debutKeys[(x.name || '').toLowerCase()] = true; });
    var unk = list.filter(function (x) { return (x.o.state === 'unknown' || x.o.state === 'form' || x.o.state === 'unreleased') && !debutKeys[(x.name || '').toLowerCase()]; });
    var have = list.filter(function (x) { return x.o.state === 'have'; });
    var html = '';
    if ($('opp-status')) $('opp-status').textContent = list.length + ' of ' + all.length + ' Pokémon opportunities in the next four weeks. ' + (mode === 'following' ? 'Showing Pokémon you follow.' : mode === 'need' ? 'Showing only Pokémon marked Need.' : 'Showing all collection states.');
    if (!known) html += '<div class="notice"><b>Nothing is counted as Need yet.</b> In My Dex, tick what you own and confirm a generation as complete. Until then everything is shown as not tracked, never as missing.</div>';
    if (need.length) html += '<h2 class="sec2">You still need</h2><div class="opps">' + need.map(oppCard).join('') + '</div>';
    else if (known && mode === 'all' && !query) html += '<div class="prio-empty"><b>No Pokémon are currently marked Need for the next four weeks.</b><span>Upcoming debuts are shown separately below, even if your Dex is not tracking them yet.</span></div>';
    if (debut.length) html += '<h2 class="sec2 dh">Upcoming Pokémon debuts</h2><p class="note" style="margin-bottom:8px">New Pokémon arriving in announced events. Mark each one Have or Need once you know your collection status.</p><div class="opps">' + debut.map(oppCard).join('') + '</div>';
    if (unk.length) html += '<h2 class="sec2 dh">' + (known ? 'Not tracked yet' : 'Featured soon') + '</h2><p class="note" style="margin-bottom:8px">' + (known ? 'Pokémon in generations you have not confirmed, and forms and costumes you have not marked. Nothing here is assumed missing.' : 'Nothing is assumed missing until you mark something.') + '</p><div class="opps">' + unk.map(oppCard).join('') + '</div>';
    if (have.length) html += '<details class="dd"' + (query || mode !== 'all' ? ' open' : '') + ' style="margin-top:10px"><summary>Already in your collection <span class="cnt">' + have.length + '</span></summary><div class="body"><div class="opps">' + have.map(oppCard).join('') + '</div></div></details>';
    if (!list.length) html += '<p class="empty">' + (!all.length ? 'No featured Pokémon in the next four weeks.' : mode === 'following' && !query ? 'None of the Pokémon you follow have a scheduled opportunity in the next four weeks. Follow a Pokémon from All opportunities to include it here.' : 'No opportunities match these filters. Try another Pokémon or event, or clear the filters.') + '</p>';
    el.innerHTML = html;
    Array.from(el.querySelectorAll('.opp')).forEach(function (card) {
      var more = card.querySelector('.opp-more'), follow = card.querySelector('[data-follow]');
      if (more && follow && expanded.indexOf(follow.getAttribute('data-follow')) >= 0) more.open = true;
    });
    if (focusAttr) {
      var replacement = Array.prototype.filter.call(el.querySelectorAll('[' + focusAttr + ']'), function (node) { return node.getClientRects().length && node.getAttribute(focusAttr) === focusValue && (!focusName || node.closest('.opp').querySelector('[data-follow]').getAttribute('data-follow') === focusName) && (focusAttr !== 'data-mark' || node.getAttribute('data-val') === focusMark); })[0];
      (replacement || $('opp-search')).focus({ preventScroll: true });
    }
  }

  if ($('opp-search')) $('opp-search').addEventListener('input', renderOpps);
  if ($('opp-filter')) $('opp-filter').addEventListener('change', renderOpps);
  if ($('opp-clear')) $('opp-clear').addEventListener('click', function () {
    $('opp-search').value = ''; $('opp-filter').value = 'all'; renderOpps(); $('opp-search').focus();
  });

  /* ---------- Saved and followed ---------- */
  function drawSaved() {
    var fl = $('followed'), sv = $('savedev'); if (!fl || !sv) return;
    var opps = opportunities(), byBase = {};
    opps.forEach(function (x) { byBase[x.o.base.toLowerCase()] = x; });
    fl.innerHTML = followList().length ? '<div class="opps">' + followList().map(function (n) {
      var x = byBase[n.toLowerCase()], o = ownState(n);
      return x ? oppCard(x) : '<article class="opp ' + o.state + '"><div class="opp-art">' + art(n, 'ea') + '</div><div class="opp-main"><div class="opp-top"><h3>' + esc(n) + '</h3><button type="button" class="fbtn" data-follow="' + esc(n) + '" aria-pressed="true" aria-label="Follow ' + esc(n) + '">★</button></div><p class="muted opp-why">Not in any scheduled event in the next four weeks.</p></div></article>';
    }).join('') + '</div>' : '<p class="empty">You are not following any Pokémon yet. Add one above and events featuring it get a highlight.</p>';
    var byId=new Map(EV.map(function(e){return [e.id,e];})),shown=new Set(),saved=savedList();
    sv.innerHTML = saved.length ? saved.map(function (id) {
      var event=savedKeysFor(id).map(function(key){return byId.get(key);}).find(Boolean),model=window.GOEventRegistry&&GOEventRegistry.find(id);
      if(!event&&model&&model.schedule)event=GOEventRegistry.display(model);
      var entry=model?model.eventId:id;
      if(shown.has(entry))return '';
      shown.add(entry);
      return event ? card(event) : '<article class="evc ended"><div class="evc-main"><h3>No longer listed</h3><p class="evc-when">' + esc(id) + '</p><div class="evc-foot"><button type="button" class="star on" data-save="' + esc(id) + '" aria-label="Remove saved event that is no longer listed">★ Remove</button></div></div></article>';
    }).join('') : '<p class="empty">No saved events. Tap ☆ Save on an event.</p>';
  }

  /* ---------- wiring ---------- */
  function renderTonight(t, dateKey) {
    var tonight = $('today-tonight'), tonightSummary = $('today-tonight-summary'), tonightList = $('today-tonight-list');
    if (tonight && tonightSummary && tonightList) {
      var tonightItems = [];
      function addTonight(kind, name, time, detail, boss, startHour, endHour) {
        var start = pd(dateKey + 'T' + (startHour < 10 ? '0' : '') + startHour + ':00');
        var end = pd(dateKey + 'T' + (endHour < 10 ? '0' : '') + endHour + ':00');
        if (!name || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) ||
            end.getTime() <= start.getTime() || t.getTime() >= end.getTime()) return;
        tonightItems.push({ kind: kind, name: name, time: time, detail: detail || '', boss: boss || '', start: start, end: end });
      }
      (D.spotlight || []).forEach(function (x) {
        if (x && x.d === dateKey) addTonight('Spotlight Hour', x.n, '6–7 pm local', x.b || '', '', 18, 19);
      });
      (D.raidHour || []).forEach(function (x) {
        if (x && x.d === dateKey) addTonight('Raid Hour', x.n, '6–7 pm local', '', x.n, 18, 19);
      });
      (D.maxBattles || []).forEach(function (x) {
        if (x && x.length >= 3 && x[0] === dateKey) addTonight('Max Monday', x[2], '6 am–9 pm local', '', x[2], 6, 21);
      });
      tonightItems.sort(function (a, b) { return a.start - b.start || a.kind.localeCompare(b.kind); });
      if (!tonight.dataset.toggleBound) {
        tonight.addEventListener('toggle', function () { tonightList.hidden = !tonight.open; });
        tonight.dataset.toggleBound = 'true';
      }
      tonight.hidden = !tonightItems.length;
      if (tonightItems.length) {
        var liveCount = 0, upcomingCount = 0;
        tonightItems.forEach(function (item) {
          if (t >= item.start && t < item.end) liveCount++;
          else if (t < item.start) upcomingCount++;
        });
        var summaryParts = [];
        if (liveCount) summaryParts.push(liveCount + ' live');
        if (upcomingCount) summaryParts.push(upcomingCount + ' upcoming');
        tonightSummary.textContent = "Today's game plan · " + summaryParts.join(' · ');
        tonightList.innerHTML = tonightItems.map(function (item) {
          var live = t >= item.start && t < item.end;
          var until = live ? item.end.getTime() - t.getTime() : item.start.getTime() - t.getTime();
          var status = live ? 'Live now · ends in ' + dur(until) : (until <= 60000 ? 'Starting now' : 'Starts in ' + dur(until));
          var facts = item.boss && window.GOTYPES && GOTYPES.facts(item.boss);
          var weak = facts && Array.isArray(facts.weak) ? facts.weak.filter(function (type, i, all) { return typeof type === 'string' && all.indexOf(type) === i; }) : [];
          var weakness = weak.length ? '<small>Weak to: ' + esc(weak.join(', ')) + '</small>' : '';
          /* A loading or failed top-ten feed is not evidence of zero owned counters. */
          var owned = weak.length && window.GOBEST && window.GOBEST.dataReady === true && typeof GOBEST.ownedSummary === 'function' ? GOBEST.ownedSummary(weak, 3) : null;
          var ownedNames = owned && owned.count ? owned.names.join(', ') + (owned.count > owned.names.length ? ' +' + (owned.count - owned.names.length) + ' more' : '') : 'none in current top-ten lists';
          var ownedLine = owned ? '<small>Marked top counters (' + owned.count + '): ' + esc(ownedNames) + '</small>' : '';
          var best = weak.length && window.GOBEST && typeof GOBEST.showTypes === 'function'
            ? '<button type="button" class="today-tonight-best" data-best-types="' + esc(weak.join('|')) + '" aria-label="Best attackers for ' + esc(item.boss) + ' (weak to ' + esc(weak.join(', ')) + ')">Best attackers</button>'
            : '';
          return '<li class="today-tonight-item"><div class="today-tonight-head"><b>' + esc(item.kind) + '</b><span>' + esc(item.time) + '</span></div><strong>' + esc(item.name) + '</strong>' +
            '<small class="today-tonight-state">' + esc(status) + '</small>' +
            (item.detail ? '<small>' + esc(item.detail) + '</small>' : '') + weakness + ownedLine + best + '</li>';
        }).join('');
        tonightList.hidden = !tonight.open;
      } else {
        tonight.open = false;
        tonightList.hidden = true;
        tonightList.textContent = '';
      }
    }
  }
  function todayRotationFor(t) {
    var endDay = addDays(startOfDay(t), 1);
    var candidates = (D.rotation || []).map(function (r) {
      return { rotation: r, from: pd(r.s), to: pd(r.e) };
    }).filter(function (item) {
      return Number.isFinite(item.from.getTime()) && Number.isFinite(item.to.getTime()) &&
        item.from < endDay && item.to > t;
    }).sort(function (a, b) { return a.from - b.from; });
    var active = candidates.filter(function (item) { return item.from <= t && t < item.to; })[0];
    return (active || candidates.filter(function (item) { return item.from > t; })[0] || {}).rotation || null;
  }

  function renderTodayRaidPrep(rotation) {
    var host = $('today-focus-raid-actions'); if (!host) return;
    var bosses = [{ label: '5★', boss: rotation && rotation.five }, { label: 'Mega', boss: rotation && rotation.mega }].filter(function (item) { return !!item.boss; });
    if (!bosses.length) { host.innerHTML = '<small class="today-focus-raid-note">No published raid counter links today.</small>'; return; }
    if (!todayTypesReady) {
      host.innerHTML = '<small class="today-focus-raid-note">' + (todayTypesFailed ? 'Weakness data unavailable.' : 'Loading weakness data…') + '</small>';
      return;
    }
    var supported = bosses.map(function (item) {
      var facts = window.GOTYPES && GOTYPES.facts(item.boss);
      var weak = facts && Array.isArray(facts.weak) ? facts.weak.filter(function (type, i, all) { return typeof type === 'string' && all.indexOf(type) === i; }) : [];
      return { label: item.label, boss: item.boss, weak: weak };
    }).filter(function (item) { return item.weak.length; });
    if (!supported.length) { host.innerHTML = '<small class="today-focus-raid-note">Weakness data unavailable for this rotation.</small>'; return; }
    if (!window.GOBEST || window.GOBEST.dataReady !== true || typeof GOBEST.showTypes !== 'function') {
      var unavailable = window.GOBEST && window.GOBEST.ready === true;
      host.innerHTML = '<small class="today-focus-raid-note">' + (unavailable ? 'Curated attackers unavailable.' : 'Loading curated attackers…') + '</small>';
      return;
    }
    host.innerHTML = supported.map(function (item) {
      return '<button type="button" class="today-tonight-best today-focus-raid-best" data-best-types="' + esc(item.weak.join('|')) + '" aria-label="Best attackers for ' + esc(item.label + ' ' + item.boss) + ' (weak to ' + esc(item.weak.join(', ')) + ')">' + esc(item.label) + ' attackers</button>';
    }).join('');
  }

  function renderTodayStrip(t, today, activity) {
    var root = $('today-focus-strip'); if (!root) return;
    var dayStart = startOfDay(t), endDay = addDays(dayStart, 1);
    var regionalToday = regList().filter(function (e) { return e.start < endDay && e.end > dayStart; });
    var nextItems = [];
    (today || []).forEach(function (e) { if (e.start > t) nextItems.push({ event: e, regional: false }); });
    regionalToday.forEach(function (e) { if (e.start > t) nextItems.push({ event: e, regional: true }); });
    if (!nextItems.length) {
      EV.filter(function (e) { return e.start > t && !e.long && !isHidden(e.id) && !kindHidden(e.kind); }).forEach(function (e) { nextItems.push({ event: e, regional: false }); });
      regList().filter(function (e) { return e.start > t; }).forEach(function (e) { nextItems.push({ event: e, regional: true }); });
    }
    nextItems.sort(function (a, b) { return a.event.start - b.event.start; });
    var next = nextItems[0], nextName = 'Nothing scheduled next', nextMeta = 'Check the schedule for updates.';
    if (next) {
      var ev = next.event, person = next.regional || kindOf(ev)[0].toLowerCase().indexOf('person') >= 0;
      nextName = ev.name || 'Upcoming event';
      if (next.regional) nextMeta = [ev.place, fmtD(ev.start)].filter(Boolean).join(' · ');
      else if (person) nextMeta = [ev.place || ev.location || ev.venue, fmtD(ev.start)].filter(Boolean).join(' · ');
      else nextMeta = fmtD(ev.start) + ((!ev.allDay && !(ev.region && ev.sourceStart && !ev.utc)) ? ' · ' + fmtT(ev.start) : '');
    }
    var setText = function (id, value) { var el = $(id); if (el) el.textContent = value; };
    setText('today-focus-next', nextName);
    setText('today-focus-next-meta', nextMeta);

    var dateKey = dayKey(t);
    var rotation = todayRotationFor(t);
    var maxBattle = (D.maxBattles || []).filter(function (r) { return r && r.length >= 3 && r[0] <= dateKey && dateKey <= r[1]; })[0];
    var raidSummary = rotation ? [rotation.five ? '5★ ' + rotation.five : '', rotation.mega ? 'Mega ' + rotation.mega : '', rotation.shadow ? 'Shadow ' + rotation.shadow : ''].filter(Boolean).join(' · ') : '';
    var raidMeta = maxBattle ? 'Max Battle · ' + maxBattle[2] : 'No Max Battle schedule listed';
    setText('today-focus-raids', raidSummary || (maxBattle ? 'No raid bosses listed for today' : 'No raid rotation listed for today'));
    setText('today-focus-raids-meta', raidMeta);
    renderTodayRaidPrep(rotation);

    renderTonight(t, dateKey);

    var sixHours = t.getTime() + 6 * 60 * 60 * 1000;
    var ending = (today || []).filter(function (e) {
      var label = kindOf(e)[0].toLowerCase();
      return phase(e, t) === 'live' && !e.long && !e.allDay && label.indexOf('person') < 0 &&
        !(e.region && e.sourceStart && !e.utc) && e.end > t && e.end.getTime() <= sixHours;
    }).sort(function (a, b) { return a.end - b.end; });

    /* Build a bounded, source-backed deadline list. Never parse dates from free text. */
    var periodLimit = t.getTime() + 48 * 60 * 60 * 1000;
    var trayLimit = t.getTime() + 7 * 24 * 60 * 60 * 1000;
    var periodCandidates = [], trayCandidates = [], trayKeys = Object.create(null);
    function addTrayCandidate(candidate) {
      if (!candidate || !(candidate.end instanceof Date)) return;
      var endMs = candidate.end.getTime();
      if (!Number.isFinite(endMs) || endMs <= t.getTime() || endMs > trayLimit) return;
      var key = String(candidate.id || ((candidate.name || '') + '|' + endMs));
      if (trayKeys[key]) return;
      trayKeys[key] = true;
      trayCandidates.push(candidate);
    }
    if (window.GOSEASON && typeof window.GOSEASON.events === 'function') {
      window.GOSEASON.events().forEach(function (e) {
        var label = e && e.season && e.season.label;
        var endMs = e && e.end ? e.end.getTime() : NaN;
        if ((label === 'GO Pass' || label === 'Season') && e.start && e.start <= t &&
            Number.isFinite(endMs) && endMs > t.getTime()) {
          var candidate = {
            id: 'period:' + e.id, name: e.name, end: e.end, title: label + ' ends', action: 'ends',
            source: e.season.img_credit || 'Leek Duck', url: e.season.url || '', priority: 0
          };
          addTrayCandidate(candidate);
          if (endMs <= periodLimit) periodCandidates.push(candidate);
        }
      });
    }
    if (window.GOSEASON && typeof window.GOSEASON.deadlines === 'function') {
      window.GOSEASON.deadlines().forEach(function (d) {
        var endMs = d && d.end ? d.end.getTime() : NaN;
        if (d && d.start <= t && Number.isFinite(endMs) && endMs > t.getTime()) {
          var candidate = {
            id: d.id || ('deadline:' + d.name + '|' + endMs), name: d.name, end: d.end,
            title: d.title, action: d.action, source: d.source || '', url: d.url || '',
            qualifier: d.qualifier || '', priority: 1
          };
          addTrayCandidate(candidate);
          if (endMs <= periodLimit) periodCandidates.push(candidate);
        }
      });
    }
    ending.forEach(function (e) {
      addTrayCandidate({
        id: 'event:' + e.id, name: e.name, end: e.end, title: 'Event ends', action: 'ends',
        source: e.source || '', url: e.link || '', priority: 0
      });
    });
    trayCandidates.sort(function (a, b) {
      return a.end - b.end || (b.priority || 0) - (a.priority || 0);
    });
    var periodEnding = periodCandidates.sort(function (a, b) {
      return a.end - b.end || b.priority - a.priority;
    })[0] || null;
    var upcoming = trayCandidates[0] || null;
    function etaFor(end) {
      var hoursLeft = (end.getTime() - t.getTime()) / 36e5;
      return hoursLeft < 1 ? 'under an hour' : hoursLeft < 24 ? Math.ceil(hoursLeft) + ' hours' : Math.ceil(hoursLeft / 24) + ' days';
    }
    if (periodEnding && (!ending.length || periodEnding.end < ending[0].end)) {
      setText('today-focus-ending', periodEnding.title + ' in ' + etaFor(periodEnding.end));
      setText('today-focus-ending-meta', [
        periodEnding.name,
        periodEnding.action + ' ' + fmtD(periodEnding.end) + ' · ' + fmtT(periodEnding.end),
        periodEnding.source,
        periodEnding.qualifier
      ].filter(Boolean).join(' · '));
    } else if (ending.length) {
      setText('today-focus-ending', ending.length + ' ending within 6h');
      setText('today-focus-ending-meta', ending[0].name + ' · ends ' + fmtT(ending[0].end));
    } else if (upcoming) {
      setText('today-focus-ending', upcoming.title + ' in ' + etaFor(upcoming.end));
      setText('today-focus-ending-meta', [
        upcoming.name,
        upcoming.action + ' ' + fmtD(upcoming.end) + ' · ' + fmtT(upcoming.end),
        upcoming.source
      ].filter(Boolean).join(' · '));
    } else {
      setText('today-focus-ending', 'Nothing timed in the next 6h');
      setText('today-focus-ending-meta', 'Timed in-game events or published deadlines');
    }

    var tray = $('today-deadlines'), traySummary = $('today-deadlines-summary'), trayList = $('today-deadlines-list');
    if (tray && traySummary && trayList) {
      if (!tray.dataset.toggleBound) {
        tray.addEventListener('toggle', function () { trayList.hidden = !tray.open; });
        tray.dataset.toggleBound = 'true';
      }
      trayList.hidden = !tray.open;
      var visibleCandidates = trayCandidates.slice(0, 8);
      var showTray = trayCandidates.length > 1 ||
        (trayCandidates.length === 1 && trayCandidates[0].end.getTime() > periodLimit);
      tray.hidden = !showTray;
      if (showTray) {
        traySummary.textContent = trayCandidates.length > visibleCandidates.length
          ? 'View next ' + visibleCandidates.length + ' of ' + trayCandidates.length + ' deadlines'
          : visibleCandidates.length === 1 ? 'View 1 upcoming deadline' : 'View all ' + visibleCandidates.length + ' deadlines';
        trayList.innerHTML = visibleCandidates.map(function (d) {
          var sourceUrl = safeUrl(d.url || '');
          var source = d.source
            ? (sourceUrl.indexOf('https://') === 0 ? '<a href="' + esc(sourceUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(d.source) + '</a>' : esc(d.source))
            : '';
          var when = (d.action || 'ends') + ' ' + fmtD(d.end) + ' · ' + fmtT(d.end);
          return '<li class="today-deadline-item"><strong>' + esc(d.title || 'Deadline') + '</strong>' +
            '<span>' + esc(d.name || 'Upcoming item') + '</span>' +
            (d.qualifier ? '<small class="today-deadline-qualifier">' + esc(d.qualifier) + '</small>' : '') +
            '<small>' + esc(when) + (source ? ' · Source: ' + source : '') + '</small></li>';
        }).join('');
        trayList.hidden = !tray.open;
      } else {
        tray.open = false;
        trayList.hidden = true;
        trayList.textContent = '';
      }
    }
  }
    /* Source-backed shiny activity for Today. Only explicit boost/debut/availability signals are shown;
     date-specific sub-windows need a structured window before they can be called live. */
  function shinySource(ev) {
    var url = safeUrl(ev && ev.link); if (!url) return null;
    try {
      var host = new URL(url).hostname.toLowerCase();
      if (host === 'pokemongo.com' || /\.pokemongo\.com$/.test(host)) return { name: 'Official Pokémon GO', kind: 'official', url: url };
      if (host === 'leekduck.com' || /\.leekduck\.com$/.test(host)) return { name: 'Leek Duck', kind: 'community', url: url };
      if (host === 'pokemongohub.net' || /\.pokemongohub\.net$/.test(host)) return { name: 'Pokémon GO Hub', kind: 'community', url: url };
    } catch (err) {}
    return null;
  }
  function shinyWindowActive(item, t) {
    var w = item && (item.window || item.activeWindow);
    if (w) {
      function parse(v, inclusiveEnd) {
        var s = String(v || '');
        return /^\d{4}-\d{2}-\d{2}$/.test(s) ? pd(s + (inclusiveEnd ? 'T23:59:59.999' : 'T00:00:00')) : pd(s);
      }
      var start = parse(w.start || w.s, false), end = parse(w.end || w.e, true);
      return Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && end > start && start <= t && t < end;
    }
    var label = String(item && item.label || '');
    var month = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
    var range = new RegExp('\\b' + month + '\\s*\\d{1,2}\\s*[–-]\\s*(?:' + month + '\\s*)?\\d{1,2}\\b', 'i');
    var starts = new RegExp('\\b(?:from|starting|starts|until|through)\\s+(?:\\d{1,2}\\s+)?' + month + '\\b', 'i');
    return !range.test(label) && !starts.test(label);
  }
  function shinyDate(value) {
    var m = /^(\d{4}-\d{2}-\d{2})/.exec(String(value || ''));
    if (!m) return '';
    var d = new Date(m[1] + 'T12:00:00');
    return isNaN(d) ? '' : d.getDate() + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear();
  }
  function shinyWindowText(ev) {
    var a = shinyDate(ev && ev.sourceStart), b = shinyDate(ev && ev.sourceEnd);
    if (!a || !b) return 'Active event window';
    var ma = /^(\d+) (\w+) (\d{4})$/.exec(a), mb = /^(\d+) (\w+) (\d{4})$/.exec(b);
    if (ma && mb && ma[2] === mb[2] && ma[3] === mb[3]) return ma[1] + '–' + mb[1] + ' ' + mb[2] + ' ' + mb[3];
    return a === b ? a : a + ' – ' + b;
  }
  function shinyFreshness(ev) {
    var v = ev && (ev.seen || ev.checkedAt || ev.sourceChecked);
    if (!v) return 'Source check date not recorded';
    var raw = typeof v === 'number' ? new Date(v) : new Date(String(v).slice(0, 10) + 'T12:00:00');
    return isNaN(raw) ? 'Source check date not recorded' : 'Source checked ' + raw.getDate() + ' ' + MON[raw.getMonth()] + ' ' + raw.getFullYear();
  }
  var TODAY_SHINY_HTML = null;
  function renderTodayShiny(t) {
    var root = $('today-shiny'), host = $('today-shiny-list'), empty = $('today-shiny-empty'), count = $('today-shiny-count');
    if (!root || !host || !empty || !count || !EV_READY) return;
    t = t || now();
    var records = [], seen = Object.create(null);
    function add(ev, name, type, artItem) {
      name = String(name || '').replace(/\s+/g, ' ').trim();
      if (!name || name.length > 72 || ev.status === 'conflicting' || ev.status === 'datamined') return;
      var source = shinySource(ev); if (!source) return;
      var key = ev.id + '|' + name.toLowerCase() + '|' + type;
      if (seen[key]) return;
      seen[key] = true;
      records.push({ event: ev, name: name, type: type, source: source, art: Object.assign({}, artItem || {}, { name: name, shiny: true }) });
    }
    EV.filter(function (ev) { return phase(ev, t) === 'live' && ev.end > t; }).forEach(function (ev) {
      (ev.highlights || []).forEach(function (h) {
        if (!h || h.type !== 'boosted-shiny' || !shinyWindowActive(h, t)) return;
        var label = String(h.label || '');
        var name = label.replace(/^BOOSTED SHINY\s*[·:–-]\s*/i, '').trim() || h.pokemon || h.name || '';
        var match = (ev.featured || []).filter(function (f) { return f && String(f.name || '').toLowerCase() === String(name).toLowerCase(); })[0];
        add(ev, name, 'boosted', match);
      });
      (ev.featured || []).forEach(function (f) {
        if (!f || !(f.shiny || f.canBeShiny) || !shinyWindowActive(f, t)) return;
        var label = String(f.label || '');
        var type = /boost/i.test(label) ? 'boosted' : /debut|new shiny/i.test(label) ? 'debut' : 'available';
        add(ev, f.name, type, f);
      });
    });
    var order = { boosted: 0, debut: 1, available: 2 };
    records.sort(function (a, b) { return order[a.type] - order[b.type] || a.event.start - b.event.start || a.name.localeCompare(b.name); });
    var shinyActive = records.length > 0;
    var brief = root.closest ? root.closest('.day-brief') : null;
    var todayTop = root.closest ? root.closest('.today-top') : null;
    if (brief) brief.toggleAttribute('data-shiny-active', shinyActive);
    if (todayTop) todayTop.toggleAttribute('data-shiny-active', shinyActive);
    root.setAttribute('aria-busy', 'false');
    if (!records.length) {
      host.hidden = true; host.innerHTML = ''; TODAY_SHINY_HTML = '';
      count.hidden = true; count.textContent = '0';
      empty.hidden = false;
      empty.textContent = 'No source-confirmed shiny boosts, debuts or shiny availability are active right now.';
      return;
    }
    var visible = records.slice(0, 8);
    count.hidden = false; count.textContent = String(records.length);
    count.setAttribute('aria-label', records.length + ' active shiny highlights');
    empty.hidden = true; host.hidden = false;
    var html = visible.map(function (r) {
      var badge = r.type === 'boosted' ? 'Boosted odds' : r.type === 'debut' ? 'New shiny' : 'Shiny available';
      var sourceKind = r.source.kind === 'official' ? 'Official' : 'Community';
      var freshness = shinyFreshness(r.event).replace('Source check date not recorded', 'Check date not recorded').replace('Source checked ', 'Checked ');
      var eventName = r.event.name || 'Event';
      var artHtml = monArt(r.event, r.art, 'today-shiny-sprite');
      return '<article class="today-shiny-card" role="listitem" data-shiny-kind="' + r.type + '">'
        + '<button type="button" class="today-shiny-open" data-open="' + esc(r.event.id) + '" aria-label="' + esc('View ' + r.name + ' in ' + eventName) + '">'
        + '<span class="today-shiny-art">' + artHtml + '</span>'
        + '<span class="today-shiny-content"><span class="today-shiny-topline"><span class="today-shiny-badge today-shiny-badge--' + r.type + '">' + esc(badge) + '</span>'
        + '<strong class="today-shiny-name">' + esc(r.name) + '</strong></span>'
        + '<span class="today-shiny-event">' + esc(eventName + ' · ' + shinyWindowText(r.event)) + '</span>'
        + '<small class="today-shiny-meta">' + esc(sourceKind + ' · ' + r.source.name + ' · ' + freshness) + '</small></span></button>'
        + '<a class="today-shiny-source" href="' + esc(r.source.url) + '" target="_blank" rel="noopener noreferrer" aria-label="' + esc('Open source: ' + r.source.name) + '" title="' + esc(r.source.name) + '">Source</a>'
        + '</article>';
    }).join('');
    if (TODAY_SHINY_HTML !== html) { host.innerHTML = html; TODAY_SHINY_HTML = html; }
  }

function renderHomeBrief(t) {
    if (!EV_READY) return;
    t = t || now();
    renderTodayShiny(t);
    var endDay = addDays(startOfDay(t), 1);
    var liveEvents = EV.filter(function (e) { return phase(e, t) === 'live' && !e.long && !isHidden(e.id) && !kindHidden(e.kind); });
    var today = EV.filter(function (e) { var ph = phase(e, t); return !e.long && !isHidden(e.id) && !kindHidden(e.kind) && (ph === 'live' || (ph === 'soon' && e.start < endDay)); });
    var regionalToday = regList().filter(function (e) { return e.start <= t && e.end > t; });
    var activity = LIB.liveActivityCounts(liveEvents, []);
    regionalToday.forEach(function (e) { if (regInPerson(e)) activity.inPerson++; else activity.inGame++; activity.total++; });
    var liveCount = activity.total;
    var todayCount = today.filter(function (e) { return e.start > t; }).length;
    var briefTitle = $('day-brief-title'), brief = $('day-brief');
    if (brief) { brief.setAttribute('data-ready', ''); brief.removeAttribute('data-state'); }
    var quiet = !activity.inGame && !activity.inPerson && !todayCount;
    if ($('day-brief-stats')) $('day-brief-stats').hidden = quiet;
    if ($('day-brief-empty')) $('day-brief-empty').hidden = !quiet;
    if ($('day-live-count')) $('day-live-count').textContent = String(activity.inGame);
    if ($('day-inperson-count')) $('day-inperson-count').textContent = String(activity.inPerson);
    if ($('day-upcoming-count')) $('day-upcoming-count').textContent = String(todayCount);
    if (briefTitle) briefTitle.textContent = 'Today';
    renderTodayStrip(t, today, activity);
  }
  document.addEventListener('gofn-season-ready', function () { renderHomeBrief(now()); });
  /* Refresh only today's list when its visible event phases change. This keeps the rest of the agenda and focused controls intact. */
  function renderHomeToday(t, force) {
    if (!EV_READY || !WORLD_READY) return;
    t = t || now();
    renderTodayShiny(t);
    var endDay = addDays(startOfDay(t), 1);
    var today = EV.filter(function (e) {
      var ph = phase(e, t);
      return !e.long && !isHidden(e.id) && !kindHidden(e.kind) && (ph === 'live' || (ph === 'soon' && e.start < endDay));
    }).sort(function (a, b) { return a.start - b.start; });
    var dayStart = startOfDay(t);
    var todayRegional = regList().filter(function (e) { return e.start < endDay && e.end > dayStart; });
    var nextUp = EV.filter(function (e) { return phase(e, t) === 'soon' && e.start >= endDay && !e.long && !isHidden(e.id) && !kindHidden(e.kind); }).sort(function (a, b) { return a.start - b.start; })[0];
    var tdEl = $('home-now'); if (!tdEl) return;
    /* While the event sheet is open its opener card must stay in the page (closing returns focus to it): render once the sheet closes. */
    var sheet = $('evd'); if (sheet && !sheet.hidden) { homeNowDeferred = true; homeNowForce = homeNowForce || !!force; return; }
    var signature = JSON.stringify({
      day: dayKey(t),
      events: today.map(function (e) { return [e.id, phase(e, t)]; }),
      regional: todayRegional.map(function (e) { return [e.id, e.start, e.end, e.mode || '', phase(e, t)]; }),
      next: nextUp ? [nextUp.id, nextUp.start.getTime()] : null
    });
    if (!force && tdEl.getAttribute('data-render-key') === signature) return;
    /* Preserve keyboard focus across every Today refresh, not only the first Retry replacement. */
    var activeBefore = document.activeElement;
    var focusWithin = !!activeBefore && (activeBefore === tdEl || tdEl.contains(activeBefore));
    var focusWasRetry = focusWithin && activeBefore.id === 'today-retry';
    var focusDescriptor = null;
    if (focusWithin && !focusWasRetry && activeBefore !== tdEl) {
      var focusAttrs = ['id', 'data-open', 'data-save', 'data-hide', 'data-unhide', 'data-follow', 'data-mark', 'data-val', 'data-type', 'data-kindtog', 'data-day', 'data-wk', 'data-cday', 'data-creg', 'data-cscope', 'data-travel-region', 'data-places', 'data-placesq', 'data-igcard', 'data-infographic', 'href', 'aria-label', 'title'];
      var focusIdentity = focusAttrs.map(function (name) { return [name, activeBefore.getAttribute(name)]; }).filter(function (pair) { return pair[1] !== null; });
      focusDescriptor = { tag: activeBefore.tagName, identity: focusIdentity };
    }
    tdEl.setAttribute('data-render-key', signature);
    tdEl.removeAttribute('data-state'); tdEl.removeAttribute('aria-busy');
    var liveToday = today.filter(function (e) { return phase(e, t) === 'live'; });
    var laterToday = today.filter(function (e) { return phase(e, t) === 'soon'; });
    var liveRegional = todayRegional.filter(function (e) { return e.start <= t && e.end > t; });
    var laterRegional = todayRegional.filter(function (e) { return e.start > t; });
    function phaseGroup(label, count, html) {
      if (!count) return '';
      return '<section class="today-phase-group"><div class="today-phase-head"><span>' + label + '</span><span class="today-phase-count">' + count + '</span></div><div class="today-phase-cards">' + html + '</div></section>';
    }
    /* In-person events (overseas ones included, never filtered by country) sit under one quiet "In person" label, the same way in every group. */
    function subHead(label, n) { return '<div class="today-phase-head today-sub"><span>' + label + '</span><span class="today-phase-count">' + n + '</span></div>'; }
    function inPerson(list) {
      var rows = list.filter(regInPerson);
      return rows.length ? subHead('In person', rows.length) + rows.map(function (e) { return agendaRow(e, true); }).join('') : '';
    }
    function inGameRegional(list) {
      var rows = list.filter(LIB.isRegionalInGameEvent);
      return rows.length ? subHead('In-game (regional)', rows.length) + rows.map(function (e) { return agendaRow(e, true); }).join('') : '';
    }
    /* Global play-from-anywhere events remain under their own Global label. */
    function online(list) {
      var rows = list.filter(function (e) { return e.scope === 'global'; });
      return rows.length ? subHead('Global', rows.length) + rows.map(function (e) { return agendaRow(e, true); }).join('') : '';
    }
    var todayHTML = today.length || todayRegional.length
      ? phaseGroup('Happening now', liveToday.length + liveRegional.length, liveToday.map(function (e) { return card(e, {today:true}); }).join('') + inPerson(liveRegional) + inGameRegional(liveRegional) + online(liveRegional)) +
        phaseGroup('Later today', laterToday.length + laterRegional.length, laterToday.map(function (e) { return card(e, {today:true}); }).join('') + inPerson(laterRegional) + inGameRegional(laterRegional) + online(laterRegional))
      : '<div class="today-empty"><p class="empty">Nothing is scheduled for today.</p>' +
        (nextUp
          ? '<button type="button" class="today-next-up" data-open="' + esc(nextUp.id) + '" aria-label="Open details for ' + esc(nextUp.name) + '"><span class="today-next-kicker">NEXT UP</span><b>' + esc(nextUp.name) + '</b><span class="today-next-time">' + esc(fmtD(nextUp.start) + ' · ' + fmtT(nextUp.start)) + '</span><span class="today-next-action">View event details <span aria-hidden="true">→</span></span></button>'
          : '<p class="today-empty-note">Check the schedule for upcoming events.</p>') + '</div>';
    if(!paintView(tdEl,todayHTML))return;
    if (focusWithin) {
      /* Retry has no equivalent in the loaded agenda; other controls should retain their event/action identity. */
      var again = activeBefore === tdEl ? tdEl : null;
      if (!again && focusDescriptor && focusDescriptor.identity.length) {
        var candidates = tdEl.querySelectorAll(focusDescriptor.tag.toLowerCase());
        for (var i = 0; i < candidates.length; i++) {
          var candidate = candidates[i], same = true;
          for (var j = 0; j < focusDescriptor.identity.length; j++) {
            var pair = focusDescriptor.identity[j];
            if (candidate.getAttribute(pair[0]) !== pair[1]) { same = false; break; }
          }
          if (same) { again = candidate; break; }
        }
      }
      if (!again) again = tdEl.querySelector('[data-open]');
      if (!again) again = tdEl.querySelector('button, a[href], input, select, textarea');
      if (!again) { tdEl.setAttribute('tabindex', '-1'); again = tdEl; }
      if (again && typeof again.focus === 'function') again.focus({ preventScroll: true });
    }
  }
  var homeNowDeferred = false, homeNowForce = false;
  document.addEventListener('gofn-detail-closed', function () { if (homeNowDeferred) { var f = homeNowForce; homeNowDeferred = false; homeNowForce = false; renderHomeToday(now(), f); } });
  function renderWeekGroups(list, t) {
    t = t || now();
    var groups = [], byDay = {};
    list.forEach(function (e) {
      var key = dayKey(e.start), group = byDay[key];
      if (!group) { group = byDay[key] = { key: key, start: e.start, events: [] }; groups.push(group); }
      group.events.push(e);
    });
    var tomorrowKey = dayKey(addDays(startOfDay(t), 1));
    return groups.map(function (group) {
      var tomorrow = group.key === tomorrowKey;
      return '<section class="week-day-group" data-week-day="' + esc(group.key) + '"><div class="week-day-head"><span class="week-day-label">' + (tomorrow ? 'Tomorrow' : esc(fmtD(group.start))) + '</span>'
        + (tomorrow ? '<time datetime="' + esc(group.key) + '">' + esc(fmtD(group.start)) + '</time>' : '')
        + '<span class="week-day-count">' + group.events.length + ' ' + (group.events.length === 1 ? 'event' : 'events') + '</span></div><div class="week-day-events">'
        + group.events.map(function (e) { return card(e, { week: true }); }).join('') + '</div></section>';
    }).join('');
  }
  function renderHomeAgenda() {
    if (!EV_READY) return;
    var t = now(), start = startOfDay(t), endDay = addDays(start, 1), endWeek = addDays(start, 7), endNext = addDays(start, 14);
    var endMonth = atDate(civil(t).year,civil(t).month+1,1);
    var thisWeek = EV.filter(function (e) { return phase(e, t) === 'soon' && e.start >= endDay && e.start < endWeek && !isHidden(e.id) && !kindHidden(e.kind); }).sort(function (a, b) { return a.start - b.start; });
    var nextWeek = EV.filter(function (e) { return phase(e, t) === 'soon' && e.start >= endWeek && e.start < endNext && !isHidden(e.id) && !kindHidden(e.kind); }).sort(function (a, b) { return a.start - b.start; });
    var later = EV.filter(function (e) { return phase(e, t) === 'soon' && e.start >= endNext && e.start < endMonth && !isHidden(e.id) && !kindHidden(e.kind); }).sort(function (a, b) { return a.start - b.start; });
    function fill(id, list, empty, countId) {
      var el = $(id); list = list.filter(function (e) { return !fyIds[e.id]; });
      if (el) paintView(el,list.length ? (id === 'week' ? renderWeekGroups(list, t) : list.map(function (e) { return card(e); }).join('')) : '<p class="empty">' + empty + '</p>');
      var count = countId && $(countId);
      if (count) count.textContent = list.length + (list.length === 1 ? ' event' : ' events');
    }
    var fy = EV.filter(function (e) { var ph = phase(e, t); return !isHidden(e.id) && (ph === 'live' || (ph === 'soon' && e.start < endNext)) && reasonsFor(e).some(function (w) { return /^You (need|follow)/.test(w); }); }).sort(function (a, b) { var al = phase(a, t) === 'live' ? 0 : 1, bl = phase(b, t) === 'live' ? 0 : 1; return al - bl || a.start - b.start; }).slice(0, 4);
    var fys = $('foryou-sec'); if (fys) { fys.hidden = true; }
    if ($('foryou')) $('foryou').innerHTML = fy.map(function (e) { return card(e); }).join('');
    var fyIds = {}; fy.forEach(function (e) { fyIds[e.id] = 1; });
    renderHomeBrief(t);
    renderHomeToday(t, true);
    renderTodayV1(t, false);
    fill('week', thisWeek, 'No further events are scheduled in the next seven days.');
    fill('spot', nextWeek, 'No events are scheduled for next week yet.', 'agenda-next-count');
    fill('home-later', later, 'No later events are scheduled for the rest of this month yet.', 'agenda-later-count');
  }
  /* ---------- Today v1 (Release 1): glance, confirmed shiny boosts, Happening now, Starting soon, Next 7 days, Season / GO Pass ---------- */
  var T1 = window.GOTODAY, TL = window.GOTODAYLOGIC;
  function t1Storage() { try { return window.localStorage; } catch (e) { return null; } }
  function t1Done() { var s = t1Storage(); return s ? TL.readDone(s) : {}; }
  function t1Hidden() { var s = t1Storage(); return s ? TL.readHidden(s) : {}; }
  function t1IsDone(map, id, start) { return TL.isDone(map, id, start); }
  function t1IsHidden(map, id, start) { return TL.isHiddenToday(map, id, start); }
  /* Explicit boosts only: a boosted-shiny highlight, a label that says the odds are boosted, or boostedShiny === true. Ordinary shiny availability is never promoted. */
  function t1BoostRecords(t) {
    var hide = t1Hidden();
    var live = [], upcoming = [], seen = Object.create(null), horizon = addDays(startOfDay(t), 7);
    function add(list, ev, name, artItem, kindKey) {
      name = String(name || '').replace(/\s+/g, ' ').trim();
      if (!name || name.length > 72 || ev.status === 'conflicting' || ev.status === 'datamined' || !shinySource(ev)) return;
      TL.splitNames(name).forEach(function (n) {
        var key = kindKey + '|' + n.toLowerCase(); if (seen[key]) return; seen[key] = 1;
        list.push({ live: list === live, event: ev, eventId: ev.id, eventName: ev.name, name: n, art: Object.assign({}, artItem || {}, { shiny: true }) });
      });
    }
    EV.forEach(function (ev) {
      var ph = phase(ev, t);
      if (ph === 'ended' || ev.long || kindHidden(ev.kind) || isHidden(ev.id) || t1StateKey(hide, ev, t1IsHidden) || !announced(ev)) return;
      if (ph === 'soon' && ev.start >= horizon) return;
      var target = ph === 'live' ? live : upcoming, kindKey = ph === 'live' ? 'l' : 'u';
      (ev.highlights || []).forEach(function (h) {
        if (!h || TL.shinyKind(h) !== 'boosted' || (ph === 'live' && !shinyWindowActive(h, t))) return;
        var name = String(h.label || '').replace(/^BOOSTED SHINY\s*[·:–-]\s*/i, '').replace(/\s*\(.*\)\s*$/, '').trim() || h.pokemon || h.name || '';
        var match = (ev.featured || []).filter(function (f) { return f && String(f.name || '').toLowerCase() === name.toLowerCase(); })[0];
        add(target, ev, name, match, kindKey);
      });
      (ev.featured || []).forEach(function (f) {
        if (!f || TL.shinyKind(f) !== 'boosted' || (ph === 'live' && !shinyWindowActive(f, t))) return;
        add(target, ev, f.name, f, kindKey);
      });
    });
    return { live: live.slice(0, 12), upcoming: upcoming.slice(0, 8) };
  }
  function t1Overseas(place) { return !!place && !/australia|melbourne|victoria|sydney|brisbane|perth|adelaide/i.test(place); }
  /* Overseas in-person listings stay visible but sit below Australian and global (worldwide / in-game) ones.
     A stable partition: nothing is added, dropped or recounted, and the existing order is kept inside each group.
     "Overseas" is the row's own t1Overseas() flag (the one behind the Overseas chip); a global listing is never demoted. */
  function t1OverseasLast(items) {
    var near = [], far = [];
    items.forEach(function (it) { (it.overseas && !it.global ? far : near).push(it); });
    return near.concat(far);
  }
  function t1PlaceKey(place) { return String(place || '').toLowerCase().split(/[,(]/)[0].trim(); }
  /* Two listings are the same *visible* Today occurrence only with matching
     event titles, place and overlapping dates. Name-only, fuzzy city-only or
     hidden/Done source records must never erase an overseas in-person event. */
  function t1SameRegionalOccurrence(r, ev) {
    if (!r || !ev || !r.name || !ev.name || !r.place) return false;
    function norm(v) { return String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
    var rs = +r.start, re = +r.end, es = +ev.start, ee = +ev.end;
    if (!(Number.isFinite(rs) && Number.isFinite(re) && Number.isFinite(es) &&
      Number.isFinite(ee) && rs < re && es < ee)) return false;
    // Compare complete first place component; never just its first word.
    var cityR = norm(t1PlaceKey(r.place)), cityE = norm(t1PlaceKey(ev.region));
    if (!cityR) return false;
    var dedupe = window.GODEDUPE, titleOf = dedupe && dedupe.titleKey;
    var rn = titleOf ? titleOf(r.name) : norm(r.name);
    var en = titleOf ? titleOf(ev.name) : norm(ev.name);
    if (ev.region) {
      if (!rn || rn !== en || !cityE || cityR !== cityE) return false;
      // An otherwise equal title/city in different countries is not one stop.
      function country(v) { var parts = String(v || '').split(','); return parts.length < 2 ? '' : norm(parts.slice(1).join(',').split('(')[0]); }
      var cr = country(r.place), ce = country(ev.region);
      if (cr && ce && cr !== ce) return false;
      return rs < ee && es < re;
    }
    // Some official/Leek Duck copies supply no EV.region but explicitly name
    // the same city in their titles (e.g. Night Out 2026 - London).
    // Require complete city + canonical title tokens; never fuzzy words alone.
    // a generic similarly titled EV cannot hide a separate regional stop.
    if ((' ' + norm(ev.name) + ' ').indexOf(' ' + cityR + ' ') < 0) return false;
    // Day-level sources may differ by hours across zones, but widely separated
    // times are insufficient evidence of one real-world occurrence.
    var gap = Math.max(0, Math.max(rs, es) - Math.min(re, ee));
    if (gap > 12 * 3600e3) return false;
    if (!dedupe || typeof dedupe.tokens !== 'function') return false;
    var ra = Object.keys(dedupe.tokens(r.name)).sort();
    var ea = Object.keys(dedupe.tokens(ev.name)).sort();
    // Require the same *complete* distinctive title tokens. Fuzzy similarity
    // can hide a different activity even when the city and day also match.
    return ra.length >= 2 && ra.join('|') === ea.join('|');
  }
  /* Saved Done/Hidden keys are id@start. A merged card also answers to the ids (and start times) of the records it absorbed. Returns the stored key that matches, or ''. */
  function t1StateKey(map, ev, test) {
    var tries = [[ev.id, ev.start]];
    (ev.aliasStarts || []).forEach(function (a) { tries.push([a.id, a.start]); });
    (ev.aliasIds || []).forEach(function (id) { tries.push([id, ev.start]); });
    for (var i = 0; i < tries.length; i++) if (test(map, tries[i][0], tries[i][1])) return TL.doneKey(tries[i][0], tries[i][1]);
    return '';
  }
  function t1Ctx(t) {
    var done = t1Done(), hide = t1Hidden(), tn = +t, soonEnd = tn + 864e5, weekEnd = tn + 7 * 864e5;
    function visible(ev) { return announced(ev) && !ev.long && !isHidden(ev.id) && !kindHidden(ev.kind); }
    var live = [], soon = [], week = [], hiddenDone = [], hiddenByYou = [];
    EV.forEach(function (ev) {
      if (!visible(ev)) return;
      var ph = phase(ev, t);
      if (ph === 'ended') return;
      var doneKeyNow = t1StateKey(done, ev, t1IsDone);
      if (doneKeyNow) { if (ph === 'live' || +ev.start - tn < 7 * 864e5) hiddenDone.push({ key: doneKeyNow, name: ev.name, when: ph === 'live' ? 'Live now' : fmtD(ev.start) }); return; }
      var hideKeyNow = t1StateKey(hide, ev, t1IsHidden);
      if (hideKeyNow) { if (ph === 'live' || +ev.start - tn < 7 * 864e5) hiddenByYou.push({ key: hideKeyNow, name: ev.name, when: ph === 'live' ? 'Live now' : fmtD(ev.start) }); return; }
      if (ph === 'live') live.push(ev); else if (ev.start <= soonEnd) soon.push(ev); else if (ev.start <= weekEnd) week.push(ev);
    });
    soon.sort(function (a, b) { return a.start - b.start; }); week.sort(function (a, b) { return a.start - b.start; });
    function covered(r) {
      if (/worldwide|anywhere|global|in the game/i.test(String(r.place || '') + ' ' + String(r.area || ''))) return true;
      // Only a card actually shown in the main Today feed may replace its
      // identical regional listing; hidden/Done/long/unannounced EV may not.
      return live.concat(soon, week).some(function (ev) { return t1SameRegionalOccurrence(r, ev); });
    }
    var regLive = [], regSoon = [], regWeek = [];
    regList().forEach(function (r) {
      if ((r.long && !r.ongoing) || (!r.ongoing && covered(r))) return; // a permanent city activity is distinct from a similarly named finite event
      var item = { id: r.id, name: r.name, place: r.place || r.area || '', start: r.start, end: r.end, url: (r.src && r.src.url) || '#', ongoing: !!r.ongoing, overseas: t1Overseas(r.place), inPerson: regInPerson(r), global: LIB.isGlobalEvent(r), openId: '' };
      if (!/^https:\/\//.test(item.url)) item.url = '';
      try { var model = window.GOEventRegistry && GOEventRegistry.find(r.catalogueId || r.id); if (model) item.openId = model.eventId; } catch (e) { }
      if (!item.openId && !item.url) return;
      if (t1IsDone(done, r.id, r.start)) { hiddenDone.push({ key: TL.doneKey(r.id, r.start), name: r.name, when: 'In person' }); return; }
      if (t1IsHidden(hide, r.id, r.start)) { hiddenByYou.push({ key: TL.doneKey(r.id, r.start), name: r.name, when: 'In person' }); return; }
      if (r.start <= t && r.end > t) regLive.push(item); else if (r.start > t && +r.start <= soonEnd) regSoon.push(item); else if (+r.start > soonEnd && +r.start <= weekEnd) regWeek.push(item);
    });
    regLive = t1OverseasLast(regLive); regSoon = t1OverseasLast(regSoon); regWeek = t1OverseasLast(regWeek);
    var seasons = [];
    try {
      (window.GOSEASON ? GOSEASON.events() : []).forEach(function (s) {
        if (!(s.start <= t && t < s.end) || !s.season) return;
        seasons.push({ id: s.id, label: s.season.label || 'Season', name: s.name, days: Math.max(0, Math.ceil((+s.end - tn) / 864e5)) });
      });
    } catch (e) { }
    var ending = [], weekMs = tn + 7 * 864e5;
    try {
      (window.GOSEASON && GOSEASON.deadlines ? GOSEASON.deadlines() : []).forEach(function (x) {
        var endMs = x && x.end ? +x.end : NaN;
        if (x && x.start <= t && Number.isFinite(endMs) && endMs > tn && endMs <= weekMs) ending.push({ id: x.id || (x.name + '|' + endMs), name: x.name, title: x.title, qualifier: x.qualifier || '', end: x.end, source: x.source || '', url: x.url || '' });
      });
      ending.sort(function (a, b) { return a.end - b.end; });
    } catch (e) { }
    return { now: t, ending: ending, live: live, soon: soon, week: week, regLive: regLive, regSoon: regSoon, regWeek: regWeek, boosts: t1BoostRecords(t), seasons: seasons, done: hiddenDone, hidden: hiddenByYou,
      kindOf: kindOf, monArt: monArt, specialArt: specialArt, fallbackArt: placeholderArt, overseas: function (ev) { return t1Overseas(ev.region); }, dayLabel: function (d) { return fmtD(d); } };
  }
  var t1Signature = '';
  function sigEv(e) { return [e.id, e.name, e.region || '', +e.start || 0, +e.end || 0, e.img || '', e.artPageUrl || '', (e.featured || []).length, (e.tags || []).join(',')].join('|'); }
  function renderTodayV1(t, force) {
    var host = $('today-v1'); if (!host || !T1 || !TL || !EV_READY) return;
    t = t || now();
    var sheet = $('evd'); if (sheet && !sheet.hidden) return;
    var ctx = t1Ctx(t);
    var sig = JSON.stringify([dayKey(t), ctx.live.map(sigEv), ctx.soon.map(sigEv), ctx.week.map(sigEv),
      ctx.regLive.map(function (e) { return e.id + '|' + e.openId + '|' + (+e.start) + '|' + (+e.end); }), ctx.ending.map(function (e) { return [e.id, e.name, +e.end || 0, e.title || '', e.url || ''].join('|'); }), ctx.regSoon.map(function (e) { return e.id + '|' + e.openId + '|' + (+e.start) + '|' + (+e.end); }), ctx.regWeek.map(function (e) { return e.id + '|' + e.openId + '|' + (+e.start) + '|' + (+e.end); }),
      ctx.boosts.live.map(function (r) { return r.eventId + r.name; }), ctx.boosts.upcoming.map(function (r) { return r.eventId + r.name; }), ctx.seasons, ctx.done.map(function (d) { return d.key; }), ctx.hidden.map(function (d) { return d.key; })]);
    if (!force && sig === t1Signature && host.firstChild) { T1.patchCountdowns(host, +t); return; }
    var open = host.querySelector('.t1-menu'); if (open && !force) { T1.patchCountdowns(host, +t); return; }
    var focusKey = null, a = document.activeElement;
    if (a && host.contains(a)) focusKey = a.getAttribute('data-t1-menu') ? 'menu:' + a.getAttribute('data-t1-menu') : a.getAttribute('data-t1-unhide') ? 'unhide:' + a.getAttribute('data-t1-unhide') : a.getAttribute('data-t1-undo') ? 'undo:' + a.getAttribute('data-t1-undo') : a.getAttribute('data-open') ? 'open:' + a.getAttribute('data-open') : null;
    var expanded = {}; host.querySelectorAll('[data-t1-toggle][aria-expanded="true"]').forEach(function (b) { expanded[b.getAttribute('data-t1-toggle')] = 1; });
    t1Signature = sig; host.innerHTML = T1.render(ctx); host.removeAttribute('aria-busy');
    Object.keys(expanded).forEach(function (id) { t1Toggle(host, id, true); });
    if (focusKey) {
      var sel = focusKey.indexOf('menu:') === 0 ? '[data-t1-menu="' + focusKey.slice(5) + '"]' : focusKey.indexOf('unhide:') === 0 ? '[data-t1-unhide="' + focusKey.slice(7) + '"]' : focusKey.indexOf('undo:') === 0 ? '[data-t1-undo="' + focusKey.slice(5) + '"]' : '[data-open="' + focusKey.slice(5) + '"]';
      var again = null; try { again = host.querySelector(sel.replace(/\\/g, '\\\\')); } catch (e) { }
      if (again) again.focus({ preventScroll: true });
    }
  }
  function t1Toggle(host, id, on) {
    var btn = host.querySelector('[data-t1-toggle="' + id + '"]'), wrap = host.querySelector('[data-t1-capped="' + id + '"]'); if (!btn || !wrap) return;
    if (on === undefined) on = btn.getAttribute('aria-expanded') !== 'true';
    wrap.hidden = !on; btn.setAttribute('aria-expanded', String(on));
    var n = wrap.children.length; btn.textContent = on ? 'Show fewer' : 'Show ' + wrap.querySelectorAll('.t1-card,.t1-week').length + ' more';
  }
  /* Menu, Done and Undo. Done keys one occurrence (event id + start). Nothing is deleted: the event stays in Schedule and every Collection key is untouched. */
  var t1MenuOpener = null;
  function t1CloseMenu(restoreFocus) {
    var m = document.querySelector('.t1-menu'); if (!m) return;
    var owner = m.parentNode && m.parentNode.querySelector('[data-t1-menu]'); m.remove();
    if (owner) { owner.setAttribute('aria-expanded', 'false'); if (restoreFocus) owner.focus(); }
  }
  var T1_SAVE_ERROR = 'Couldn\u2019t save \u2014 storage is full or unavailable', t1Retry = null;
  function t1Toast(message, undoKey, retry, hidden) {
    var t = $('t1-toast');
    if (!t) { t = document.createElement('div'); t.id = 't1-toast'; t.className = 't1-toast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); document.body.appendChild(t); }
    t.innerHTML = ''; var span = document.createElement('span'); span.textContent = message; t.appendChild(span);
    t.classList.toggle('t1-toast-error', !!retry);
    if (undoKey) { var b = document.createElement('button'); b.type = 'button'; b.className = 't1-toast-undo'; b.setAttribute(hidden ? 'data-t1-unhide' : 'data-t1-undo', undoKey); b.textContent = 'Undo'; t.appendChild(b); }
    if (retry) { t1Retry = retry; var r = document.createElement('button'); r.type = 'button'; r.className = 't1-toast-undo t1-toast-retry'; r.setAttribute('data-t1-retry', '1'); r.textContent = 'Try again'; t.appendChild(r); }
    var al = document.getElementById('gofn-storage-alert'); if (al && retry) al.hidden = true; // never stack two save errors
    t.hidden = false; clearTimeout(t._h); t._h = setTimeout(function () { t.hidden = true; }, retry ? 10000 : 7000);
  }
  /* Marks one occurrence done. The card is hidden only when the value was really written; on a storage failure nothing changes on screen and the toast offers a retry. */
  function t1Mark(p) {
    var store = t1Storage(), res = store ? TL.tryMarkDone(store, p.id, p.startIso, p.end, Date.now()) : { ok: false };
    if (!res.ok) { t1Toast(T1_SAVE_ERROR, null, function () { t1Mark(p); }); return false; }
    t1Retry = null; renderTodayV1(now(), true); t1Toast(p.name + ' marked done', res.key); return true;
  }
  function t1Hide(p) {
    var s = t1Storage(), res = s ? TL.tryHideToday(s,p.id,p.startIso,p.end,Date.now()) : {ok:false};
    if(!res.ok){t1Toast(T1_SAVE_ERROR,null,function(){t1Hide(p);});return false;}
    t1Retry=null;renderTodayV1(now(),true);t1Toast(p.name+' hidden from Today',res.key,null,true);return true;
  }
  function t1Restore(key) {
    var s=t1Storage(), res=s?TL.tryRestoreHidden(s,key):{ok:false};
    if(!res.ok){t1Toast(T1_SAVE_ERROR,null,function(){t1Restore(key);});return false;}
    t1Retry=null;var t=$('t1-toast');if(t)t.hidden=true;renderTodayV1(now(),true);return true;
  }
  function t1Unmark(key) {
    var store = t1Storage(), res = store ? TL.tryUndoDone(store, key) : { ok: false };
    if (!res.ok) { t1Toast(T1_SAVE_ERROR, null, function () { t1Unmark(key); }); return false; }
    t1Retry = null; var tt = $('t1-toast'); if (tt) tt.hidden = true;
    renderTodayV1(now(), true); return true;
  }
  document.addEventListener('click', function (e) {
    var target = e.target, host = $('today-v1'); if (!target || !target.closest) return;
    var menuBtn = target.closest('[data-t1-menu]');
    if (menuBtn) {
      var wasOpen = menuBtn.getAttribute('aria-expanded') === 'true'; t1CloseMenu(false);
      if (wasOpen) return;
      var cardEl = menuBtn.closest('[data-id]'); if (!cardEl) return;
      var menu = document.createElement('div'); menu.className = 't1-menu'; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', 'Actions');
      menu.innerHTML = '<button type="button" role="menuitem" class="t1-menuitem" data-t1-hide="1">Hide from Today <small>Only this occurrence</small></button>'
        + '<button type="button" role="menuitem" class="t1-menuitem" data-t1-done="1">Mark done <small>Mark this occurrence complete</small></button>'
        + (cardEl.querySelector('[data-open]') ? '<button type="button" role="menuitem" class="t1-menuitem" data-t1-details="' + esc(cardEl.getAttribute('data-id')) + '">Open details</button>' : '');
      menuBtn.parentNode.appendChild(menu); menuBtn.setAttribute('aria-expanded', 'true'); t1MenuOpener = menuBtn;
      var first = menu.querySelector('[role=menuitem]'); if (first) first.focus();
      return;
    }
    var doneBtn = target.closest('[data-t1-done],[data-t1-hide]');
    if (doneBtn) {
      var c = doneBtn.closest('[data-id]'), id = c && c.getAttribute('data-id'), s = c && c.getAttribute('data-start'), en = c && c.getAttribute('data-end');
      t1CloseMenu(false);
      if (!id) return;
      var store = t1Storage(), startIso = s || (c.getAttribute('data-id') && ''), name = (c.querySelector('.t1-title') || {}).textContent || 'Event';
      if (!s) { var r = null; /* regional rows carry no start attribute: key them by their listed start */ regList().forEach(function (x) { if (x.id === id) r = x; }); if (r) { startIso = new Date(+r.start).toISOString(); en = new Date(+r.end).toISOString(); } }
      if (!store || !startIso) { t1Toast(T1_SAVE_ERROR); return; }
      var payload={id:id,startIso:startIso,end:Date.parse(en),name:name};
      if(doneBtn.hasAttribute('data-t1-hide'))t1Hide(payload);else t1Mark(payload);
      return;
    }
    var det = target.closest('[data-t1-details]');
    if (det) { var id2 = det.getAttribute('data-t1-details'), op = document.querySelector('#today-v1 [data-id="' + id2.replace(/"/g, '') + '"] [data-open]'); t1CloseMenu(false); if (op) op.click(); return; }
    var unhide=target.closest('[data-t1-unhide]');if(unhide){t1Restore(unhide.getAttribute('data-t1-unhide'));return;}
    var undo = target.closest('[data-t1-undo]');
    if (undo) {
      t1Unmark(undo.getAttribute('data-t1-undo')); return;
    }
    var retryBtn = target.closest('[data-t1-retry]');
    if (retryBtn) { var again = t1Retry; if (again) again(); return; }
    var tg = target.closest('[data-t1-toggle]'); if (tg && host) { t1Toggle(host, tg.getAttribute('data-t1-toggle')); return; }
    if (!target.closest('.t1-menu')) t1CloseMenu(false);
  });
  document.addEventListener('keydown', function (e) {
    var menu = document.querySelector('.t1-menu'); if (!menu) return;
    var items = [].slice.call(menu.querySelectorAll('[role=menuitem]')), i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); t1CloseMenu(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
    else if (e.key === 'Tab') t1CloseMenu(false);
  });
  document.addEventListener('gofn-season-ready', function () { renderTodayV1(now(), false); });
  document.addEventListener('gofn-today-done', function () { renderTodayV1(now(), true); });
  window.addEventListener('storage', function (e) { if (e.key === TL.DONE_KEY || e.key === TL.HIDE_KEY) renderTodayV1(now(), true); });
  function renderActionCentre() {
    var wrap = $('action-centre'), items = $('action-centre-items'); if (!wrap || !items) return;
    var next24 = EV.filter(function (e) { return !isHidden(e.id) && !kindHidden(e.kind) && startsSoon(e); }).length;
    var saved = savedList().length;
    var cards = [];
    if (next24) cards.push({key:'events',icon:'◷',title:'Live & starting soon',detail:next24 + ' events live or starting in the next 24 hours',count:next24,tab:'events'});
    if (saved) cards.push({key:'saved',icon:'☆',title:'Your saved events',detail:saved + ' events in your watchlist',count:saved,tab:'saved'});
    var review = $('igcount');
    if (review && !review.hidden && parseInt(review.textContent,10) > 0) cards.unshift({key:'review',icon:'▤',title:'Infographics to review',detail:review.textContent + ' waiting for your approval',count:parseInt(review.textContent,10),tab:'review'});
    wrap.hidden = !cards.length;
    // Recompute on the minute, but preserve keyboard focus when the summary has not changed.
    var signature = JSON.stringify(cards.map(function (c) { return [c.key, c.title, c.detail, c.count]; }));
    if (items.getAttribute('data-render-key') === signature) return;
    items.setAttribute('data-render-key', signature);
    items.innerHTML = cards.map(function (c) {
      return '<button type="button" class="action-item" data-quick-go="'+c.key+'"><span class="action-icon" aria-hidden="true">'+c.icon+'</span><span class="action-copy"><b>'+esc(c.title)+'</b><small>'+esc(c.detail)+'</small></span><span class="action-count">'+c.count+'</span><span class="action-arrow" aria-hidden="true">›</span></button>';
    }).join('');
  }
  /* Secondary views are built only while their panel is visible. Today and its This Week list stay eager. */
  function panelIsVisible(id) {
    var el = $(id);
    return !!el && !el.hidden && !el.closest('[hidden]');
  }
  function isTimelineVisible() { return panelIsVisible('tab-events') && panelIsVisible('sub-timeline'); }
  function isCalendarVisible() { return panelIsVisible('tab-events') && panelIsVisible('sub-calendar'); }
  function isTravelVisible() { return panelIsVisible('tab-events') && panelIsVisible('sub-travel'); }
  function isRaidsVisible() { return panelIsVisible('tab-raids'); }
  function isOppsVisible() { return panelIsVisible('tab-collect') && panelIsVisible('sub-opps'); }
  function isSavedVisible() { return panelIsVisible('tab-saved') && (panelIsVisible('sub-watch') || panelIsVisible('sub-menu')); }
  function renderTypes() { if (isTimelineVisible()) drawTypes(); }
  function renderStrip() { if (isTimelineVisible()) drawStrip(); }
  function renderTimeline() { if (isTimelineVisible()) drawTimeline(); }
  function renderCalendar() { if (isCalendarVisible()) drawCalendar(); }
  function renderTravel() { if (isTravelVisible()) drawTravel(); }
  function renderRot() { if (isRaidsVisible()) drawRot(); }
  function renderOpps() { if (isOppsVisible()) drawOpps(); }
  function renderSaved() { if (isSavedVisible()) drawSaved(); }
  function savedCount() { return followList().length + savedList().length; }
  function renderActiveSecondaryView() {
    if (isTimelineVisible()) { renderTypes(); renderStrip(); renderTimeline(); }
    else if (isCalendarVisible()) renderCalendar();
    else if (isTravelVisible()) renderTravel();
    else if (isRaidsVisible()) renderRot();
    else if (isOppsVisible()) renderOpps();
    else if (isSavedVisible()) renderSaved();
  }
  document.addEventListener('gofn-view', renderActiveSecondaryView);
  /* Today remains eager; only the currently visible secondary view is rendered or refreshed. */
  function renderAll() { syncUniversalCatalogue(); renderKinds(); renderPrio(); renderHomeAgenda(); renderActionCentre(); renderActiveSecondaryView(); }
  document.addEventListener('gofn-catalogue-ready', function () { if(EV_READY)renderAll(); });
  function tick() { // keep countdowns honest without re-rendering whole views
    var t = now(), byId = {}; EV.forEach(function (e) { byId[e.id] = e; });
    Array.prototype.forEach.call(document.querySelectorAll('.cdn[data-id]'), function (n) { var e = byId[n.getAttribute('data-id')]; if (e) n.textContent = countdown(e, t); });
    Array.prototype.forEach.call(document.querySelectorAll('.cdn[data-rot]'), function (n) { var ms = new Date(n.getAttribute('data-rot')) - t; n.textContent = ms > 0 ? 'Changes in ' + dur(ms) : 'Changed'; });
    renderHomeBrief(t);
    renderHomeToday(t);
    renderTodayV1(t, false);
    renderActionCentre();
  }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-mark],[data-save],[data-hide],[data-unhide],[data-follow],[data-type],[data-kindtog],[data-day],[data-wk],[data-wkreset],[data-clearday],[data-cday],[data-creg],[data-cscope],[data-travel-region]'); if (!b) return;
    if (b.hasAttribute('data-mark')) { var mv = b.getAttribute('data-val'); var cur = usGet(b.getAttribute('data-mark')); var nv = mv === '' ? null : +mv; if (nv === cur) nv = null; setMark(b.getAttribute('data-mark'), nv); }
    else if (b.hasAttribute('data-hide')) toggleHide(b.getAttribute('data-hide'));
    else if (b.hasAttribute('data-unhide')) toggleHide(b.getAttribute('data-unhide'));
    else if (b.hasAttribute('data-save')) toggleSave(b.getAttribute('data-save'));
    else if (b.hasAttribute('data-follow')) toggleFollow(b.getAttribute('data-follow'));
    else if (b.hasAttribute('data-kindtog')) { var kk = b.getAttribute('data-kindtog'); usSet('hidekind:' + kk, !kindHidden(kk)); renderAll(); }
    else if (b.hasAttribute('data-type')) { typeSel = b.getAttribute('data-type'); renderTypes(); renderStrip(); renderTimeline(); }
    else if (b.hasAttribute('data-day')) { var k = b.getAttribute('data-day'); selDay = selDay === k ? '' : k; renderStrip(); renderTimeline(); }
    else if (b.hasAttribute('data-wkreset')) { weekOff = 0; selDay = ''; renderStrip(); renderTimeline(); }
    else if (b.hasAttribute('data-wk')) { weekOff += +b.getAttribute('data-wk'); selDay = ''; renderStrip(); renderTimeline(); }
    else if (b.hasAttribute('data-clearday')) { selDay = ''; renderStrip(); renderTimeline(); }
    else if (b.hasAttribute('data-cday')) { calSel = b.getAttribute('data-cday'); renderCalendar(); }
    else if (b.hasAttribute('data-creg')) { regSel = b.getAttribute('data-creg'); renderCalendar(); }
    else if (b.hasAttribute('data-cscope')) { scopeSel = b.getAttribute('data-cscope'); renderCalendar(); }
    else if (b.hasAttribute('data-travel-region')) { travelRegion = b.getAttribute('data-travel-region'); renderTravel(); }
  });
  $('calprev').addEventListener('click', function () { calMonth = atDate(civil(calMonth).year, civil(calMonth).month - 1, 1); calSel = ''; renderCalendar(); });
  $('calnext').addEventListener('click', function () { calMonth = atDate(civil(calMonth).year, civil(calMonth).month + 1, 1); calSel = ''; renderCalendar(); });
  $('followform').addEventListener('submit', function (e) {
    e.preventDefault();
    var v = $('followq').value.trim(), id = DEXBY[baseOf(v).base.toLowerCase()];
    if (!id) { $('followq').setCustomValidity('Pick a Pokémon from the list'); $('followq').reportValidity(); $('followq').setCustomValidity(''); return; }
    if (!isFollowed(v)) toggleFollow(v);
    $('followq').value = '';
  });
  document.addEventListener('click', function (e) {
    if (!(e.target.closest && e.target.closest('[data-gosoon]'))) return;
    var q = document.querySelector('[data-clearq]'); if (q) q.click();
    typeSel = 'soon'; selDay = ''; evQ = '';
    var tab = document.querySelector('nav.tabs button[data-tab="events"]'); if (tab) tab.click();
    var sub = document.querySelector('#subnav-events button[data-sub="timeline"]'); if (sub) sub.click();
    renderTypes(); renderStrip(); renderTimeline(); window.scrollTo(0, 0);
  });
  document.addEventListener('gofn-marks', function () { renderPrio(); renderTimeline(); renderOpps(); renderSaved(); renderActionCentre(); });
  document.addEventListener('gofn-review-updated', renderActionCentre);
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-quick-go]'); if (!b) return;
    var key = b.getAttribute('data-quick-go');
    if (key === 'review') { var saved = document.querySelector('nav.tabs button[data-tab="saved"]'); if (saved) saved.click(); setTimeout(function () { var menu = document.querySelector('#subnav-saved [data-sub="menu"]'); if (menu) menu.click(); setTimeout(function () { var target = $('igreview'); if (target && !target.hidden) target.scrollIntoView({ block: 'start' }); }, 150); }, 80); return; }
    var tab = document.querySelector('nav.tabs button[data-tab="' + key + '"]'); if (tab) tab.click();
    if (key === 'events') { typeSel = 'soon'; selDay = ''; evQ = ''; var sub = document.querySelector('#subnav-events button[data-sub="timeline"]'); if (sub) sub.click(); renderTypes(); renderStrip(); renderTimeline(); }
    if (key === 'collect') { var subc = document.querySelector('#subnav-collect button[data-sub="opps"]'); if (subc) subc.click(); }
    window.scrollTo(0, 0);
  });
  setInterval(tick, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) usSync(); });

  /* ---------- start ---------- */
  function envBanner() {
    window.GOLIB.getJson('/api/sources').then(function (j) {
      var b = $('envbar'); if (!b || !j || j.environment !== 'preview') return;
      b.hidden = false; b.innerHTML = '<b>' + (j.database ? 'PREVIEW — STAGING DATABASE' : 'PREVIEW — NO DATABASE') + '</b><span>Test copy of the app. Not your live app.</span>';
      document.title = 'PREVIEW · ' + document.title;
    }).catch(function () { /* banner is optional */ });
  }
  function setSource() {
    var el = $('evsource'); if (el) el.textContent = usingApi ? (usingReadOnly ? 'Live Leek Duck events with curated details where available. Read-only preview; nothing is stored and the background pipeline remains off.' : 'Events come from the source pipeline. Each card shows how far its source can be trusted.') : 'Events come from the curated schedule. Times are in your own time zone.';
  }
  function applyCp(cpData) {
    if (cpData && cpData.pokemon && cpData.cpms) {
      cpData.pokemon.forEach(function (p) {
        if (!p || !p.name || !Number.isFinite(p.attack) || !Number.isFinite(p.defense) || !Number.isFinite(p.stamina)) return;
        CP_STATS[cpKey(p.name)] = p;
      });
      CPMS = cpData.cpms;
      CP_READY = CPMS.length >= 49 && Object.keys(CP_STATS).length > 1000;
    }
  }
  function applyDex(dexList) {
    (dexList || []).forEach(function (p) { DEXBY[String(p[1]).toLowerCase()] = p[0]; DEXNAME[p[0]] = p[1]; DEXGEN[p[0]] = p[2]; });
    var dl = $('followdl'); if (dl) dl.innerHTML = (dexList || []).slice(0, 1025).map(function (p) { return '<option value="' + esc(p[1]) + '">'; }).join('');
  }
  function start(dexList, cpData) {
    applyCp(cpData);
    applyDex(dexList);
    EV = EV.length ? EV : fromData();
    EV_READY = true;
    setSource();
    renderAll();
    renderCoverage();
    if (window.GO && GO.refreshDex) GO.refreshDex();
    usSync();
    var inf = document.createElement('script'); inf.src = '/infographic.js?v=20261202a-season-attach'; document.body.appendChild(inf); var x = document.createElement('script'); x.src = '/extra.js?v=20261102c'; document.body.appendChild(x); var z = document.createElement('script'); z.src = '/places.js?v=20261103b'; window.GOPLACES_READY = new Promise(function (resolve) { z.onload = function () { resolve(window.GOPLACES || null); }; z.onerror = function () { resolve(null); }; }); var y = document.createElement('script'); y.src = '/detail.js?v=20261206a-announced'; document.body.appendChild(y); document.body.appendChild(z); var w = document.createElement('script'); w.src = '/fresh.js?v=20261206b'; document.body.appendChild(w); var nv = document.createElement('script'); nv.src = '/nudge.js?v=20261102a'; document.body.appendChild(nv); var rv = document.createElement('script'); rv.src = '/review.js?v=20261202a-season-attach'; document.body.appendChild(rv); var by = document.createElement('script'); by.src = '/buy.js?v=20261103a'; document.body.appendChild(by);
  }
  envBanner();
  /* Bounded waits: a request that never answers must not leave Today blank. After FEED_TIMEOUT_MS the page renders from the curated list
     (the same fallback as a 500 or a network error) and a stale-copy notice; if the live feed still arrives later it is applied then. */
  var FEED_TIMEOUT_MS = 8000, TIMED_OUT = {}, feedState = 'pending'; // pending | live | curated (feed intentionally off) | degraded (fallback because the feed failed or stalled)
  var WAIT_T0 = Date.now(), CP_GRACE_MS = 1500;
  function within(p, fallback, ms) { return Promise.race([p, new Promise(function (resolve) { setTimeout(function () { resolve(fallback); }, ms == null ? FEED_TIMEOUT_MS : ms); })]); }
  function setFeedState(s) { feedState = s; document.dispatchEvent(new Event('gofn-events-state')); }
  function applyLive(api) {
    if (!(api && api.enabled && api.events && api.events.length >= 10)) return false;
    var m = dedupeLive(fromApi(api.events)); if (m.length < 10) return false;
    EV = mergeLiveAndCurated(m, fromData()); usingApi = true; usingReadOnly = api.readOnly === true; return true;
  }
  function applyFeedAnswer(answer) {
    if(!answer)return;
    if(!applyLive(answer)&&feedState==='live')return;
    setSource(); renderAll(); renderCoverage();
    if(window.GONET)window.GONET.clear();
    setFeedState(usingApi?'live':'curated');
  }
  var reconnectFeed=null;
  function resumeFeed(event){
    if(!EV_READY||reconnectFeed||(event.type!=='online'&&(document.hidden||feedState!=='degraded')))return;
    reconnectFeed=window.GOLIB.jsonOrNull('/api/events',{timeout:FEED_TIMEOUT_MS,init:{cache:'no-cache'}})
      .then(applyFeedAnswer).finally(function(){reconnectFeed=null;});
  }
  window.addEventListener('online',resumeFeed);
  // An installed app can return to the foreground after its network changed
  // without receiving an online event while it was suspended.
  document.addEventListener('visibilitychange',resumeFeed);
  window.addEventListener('focus',resumeFeed);
  var dexP = window.GOLIB.getJson('/dex.json').catch(function () { return []; });
  var apiP = fetch('/api/events').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  var cpP = Promise.all([
    fetch('/data/cp/pokemon.json').then(function (r) { return r.ok ? r.json() : null; }),
    fetch('/data/cp/cp-multipliers.json').then(function (r) { return r.ok ? r.json() : null; })
  ]).then(function (a) { return a[0] && a[1] ? { pokemon: a[0], cpms: a[1] } : null; }).catch(function () { return null; });
  /* The CP table (215 KB) is only a garnish on raid cards: once the dex and the feed have answered it gets a short grace period (never past the 8 s total), then Today draws without it and it is applied when it lands. */
  Promise.all([within(dexP, TIMED_OUT), within(apiP, TIMED_OUT)]).then(function (R) {
    return within(cpP, TIMED_OUT, Math.max(0, Math.min(CP_GRACE_MS, FEED_TIMEOUT_MS - (Date.now() - WAIT_T0)))).then(function (cp) { R.push(cp); return R; });
  }).then(function (R) {
    var api = R[1], stalled = api === TIMED_OUT; if (stalled) api = null;
    var dexLate = R[0] === TIMED_OUT, cpLate = R[2] === TIMED_OUT;
    if (!api && window.GONET && navigator.onLine !== false) window.GONET.fail('Latest events did not load.', 'Showing the saved copy' + (window.GO && GO.D && GO.D.asOf ? ' from ' + GO.esc(GO.D.asOf) : '') + '.');
    applyLive(api);
    start(dexLate ? [] : R[0], cpLate ? null : R[2]);
    setFeedState(!api ? 'degraded' : (usingApi ? 'live' : 'curated'));
    /* Late answers are applied when they arrive: Have/Need, CP and the follow list fill in without a reload. Nothing the person has done is reset (the state lives in module variables). */
    function refreshLate() { renderAll(); renderCoverage(); if (window.GO && GO.refreshDex) GO.refreshDex(); }
    if (dexLate) dexP.then(function (late) { if (late && late.length) { applyDex(late); refreshLate(); } });
    if (cpLate) cpP.then(function (late) { if (late) { applyCp(late); refreshLate(); } });
    if (stalled) apiP.then(function (late) { if(feedState==='degraded'&&!reconnectFeed)applyFeedAnswer(late); });
  });
  (function () { var q = document.getElementById('evq'), tm; if (!q) return;
    q.addEventListener('input', function () { clearTimeout(tm); tm = setTimeout(function () { evQ = q.value.trim().toLowerCase(); renderStrip(); renderTimeline(); }, 150); });
    document.addEventListener('click', function (e) { if (e.target.closest('[data-clearq]')) { q.value = ''; evQ = ''; renderStrip(); renderTimeline(); q.focus(); } });
  })();
  (function () {
    var q = $('travel-q'); if (!q) return;
    q.addEventListener('input', function () { travelQuery = q.value.trim(); renderTravel(); });
  })();
  window.GODASH = { catalogueSynced: function () { return catalogueSynced; }, regionalEvents: function () { return REG.filter(function (x) { return x.scope !== 'global' && x.end > now(); }).map(function (x) { return Object.assign({ world: true, kind: 'event' }, x); }); }, worldEvents: function () { return REG.filter(function (x) { return x.scope === 'global' && x.end > now(); }).map(function (x) { return Object.assign({ world: true, kind: 'event' }, x); }); }, mkEvent: mkEvent, raidSlots: raidSlots, usGet: usGet, usSet: usSet, usStatus: function () { return usStatus; }, renderAll: renderAll, DEXBY: DEXBY, DEXNAME: DEXNAME, art: art, baseOf: baseOf, countdown: countdown, priority: function () { return priority(now()); }, events: function () { return EV; }, eventsState: function () { return feedState; }, mergeLiveAndCurated: mergeLiveAndCurated, ownState: ownState, markBtns: markBtns, isFollowed: isFollowed, whenText: whenText, timeMeta: timeMeta, signalTags: signalTags, statusChip: statusChip, kindOf: kindOf, kindHidden: kindHidden, isSaved: isSaved, featArts: featArts, monArt: monArt, signalChips: signalChips, cpRows: cpRows, hundoPair: hundoPair, specialArt: specialArt, hasTag: hasTag, IMG_PARTICLE: IMG_PARTICLE, IMG_POWERSPOT: IMG_POWERSPOT, cpSpecies: cpSpecies, hundoLabels: hundoLabels, genConfirmed: genConfirmed, setGenConfirmed: setGenConfirmed, DEXGEN: DEXGEN, savedCount: savedCount };
  document.dispatchEvent(new Event('gofn-saved-count'));
})();
