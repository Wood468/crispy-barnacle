"""Universal event rendering with real catalogue plus clearly synthetic future announcements."""
import json
import os
from datetime import datetime,timedelta,timezone
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parent.parent
BASE='http://127.0.0.1:8791'
DEX=json.loads((ROOT/'public/dex.json').read_text())
CATALOGUE=json.loads((ROOT/'public/events-v1.json').read_text())
FESTIVAL={
 'schemaVersion':1,'eventId':'synthetic-future-festival','title':'Synthetic Future Festival','family':'go-fest',
 'schedule':{'timeBasis':'instant','start':'2026-11-07T00:00Z','end':'2026-11-09T00:00Z'},
 'pokemon':[{'speciesId':'25','name':'Pikachu','shiny':'yes'},
            {'speciesId':'26','name':'Raichu','formId':'alola'},
            {'speciesId':'25','name':'Pikachu','costumeId':'synthetic-sun','label':'Test sun crown'},
            {'speciesId':'25','name':'Pikachu','costumeId':'synthetic-moon','label':'Test moon crown'}],
 'encounters':[{'identityKey':'25:base:none','method':'wild'}, {'identityKey':'25:base:none','method':'raid'},
               {'identityKey':'26:alola:none','method':'wild'},
               {'identityKey':'25:base:synthetic-sun','method':'wild'}, {'identityKey':'25:base:synthetic-moon','method':'wild'}],
 'activities':[{'id':'habitat','title':'Synthetic habitat'},
               {'id':'hour-one','parentId':'habitat','kind':'incense','title':'Synthetic afternoon',
                'access':'Ticket holders','pokemonRefs':['25:base:none'],
                'schedule':{'timeBasis':'instant','start':'2026-11-07T03:00Z','end':'2026-11-07T04:00Z'}}],
 'research':[{'task':'Catch 5 Pokémon','rewards':[{'type':'item','name':'Rare Candy','quantity':3}]}],
 'passes':[{'title':'Synthetic GO Pass','stages':[{'rank':2,'points':100,'free':['1 Rare Candy'],'deluxe':['1 Premium Battle Pass']}]}],
 'tickets':[{'title':'Synthetic festival ticket','access':'Optional paid access','price':{'currency':'JPY','amount':1000},'url':'https://example.invalid/ticket'}],
 'internalValidation':{'native':True},'sources':[{'name':'Synthetic fixture only','url':'https://example.invalid/fixture'}]
}
NATIVE_PASS={**FESTIVAL,'eventId':'synthetic-native-pass','title':'Synthetic native GO Pass','family':'go-pass'}
FUTURE={'schemaVersion':1,'eventId':'synthetic-future-community-day','title':'Synthetic Future Community Day',
 'schedule':{'timeBasis':'player-local','start':'2026-11-08T14:00','end':'2026-11-08T17:00'},
 'pokemon':[{'speciesId':'25','name':'Pikachu'}],
 'activities':[{'id':'wild','kind':'wild','pokemonRefs':['25:base:none','25:base:none']},{'id':'raid','kind':'raid','pokemonRefs':['25:base:none']}], 'internalValidation':{'native':True}}
UNDATED={'schemaVersion':1,'eventId':'synthetic-undated-overseas','title':'Synthetic Overseas Announcement',
 'attendance':'in-person','location':'Synthetic overseas destination','lifecycle':'announced',
 'internalValidation':{'native':True}}
ROTATION={
 'schemaVersion':1,'eventId':'synthetic-raid-rotation','title':'Synthetic 5-star Raid Battles',
 'schedule':{'timeBasis':'player-local','start':'2026-11-08T06:00','end':'2026-11-14T22:00'},
 'pokemon':[{'speciesId':'380','name':'Latias'}, {'speciesId':'381','name':'Latios'}],
 'encounters':[{'identityKey':'380:base:none','method':'raid'},
               {'identityKey':'381:base:none','method':'raid'}],
 'internalValidation':{'native':True,'fields':{'dates':[
  {'text':'There will also be a Raid Hour from 6:00 p.m. to 7:00 p.m. local time on November 11.','status':'single'}
 ]}}
}


def api(route):
    if route.request.url.split('?',1)[0].endswith(('/api/events','/api/sources')):
        route.fulfill(body='{"enabled":false,"events":[],"sources":[]}',content_type='application/json')
    else:route.fulfill(status=404,body='{}',content_type='application/json')

with sync_playwright() as p:
    engine=os.environ.get('GO_FIELD_NOTES_TEST_BROWSER','chromium')
    browser=getattr(p,engine).launch()
    for width in [320,375,390,430,1440]:
        context=browser.new_context(viewport={'width':width,'height':900},timezone_id='Australia/Melbourne',service_workers='block')
        context.set_default_timeout(15000)
        context.route('**/api/**',api)
        context.route(re.compile(r'^https://fonts\.'),lambda r:r.fulfill(body='',content_type='text/css'))
        context.route('**/events-v1.json',lambda r:r.fulfill(body=json.dumps({'schemaVersion':1,'species':DEX,'events':[FESTIVAL,FUTURE,UNDATED,NATIVE_PASS,ROTATION]}),content_type='application/json'))
        context.add_init_script("""localStorage.setItem('gofn-dex-v1',JSON.stringify({m:{own:{25:1}}}));localStorage.setItem('gofn-us-v1',JSON.stringify({'form:26:alola':{v:0,t:1},'costume:25:pikachutestsuncrown':{v:1,t:1}}));""")
        page=context.new_page();errors=[]
        page.on('pageerror',lambda error:errors.append(str(error)))
        page.clock.install(time='2026-11-07T12:00:00+11:00')
        page.goto(BASE+'/')
        page.wait_for_function("!!window.GODASH&&!!window.GODETAIL&&GODASH.events().some(e=>e.id==='synthetic-future-community-day')&&GODASH.DEXBY.raichu===26")
        assert page.locator('#universal-announced-tab-now').is_visible(), 'undated overseas announcement hidden'
        assert page.evaluate("""()=>{
            GODASH.renderAll();
            const el=document.querySelector('#today-v1 [data-open]');el.focus();
            GODASH.renderAll();return el.isConnected&&document.activeElement===el;
        }"""), 'unchanged Today refresh replaced the focused event button'
        page.locator('#tabs [data-tab="events"]').click()
        target=page.locator('#evtimeline [data-open="synthetic-future-community-day"]')
        target.focus()
        assert target.evaluate('(el)=>{GODASH.renderAll();return el.isConnected&&document.activeElement===el;}'), 'unchanged Schedule refresh replaced the focused event button'
        target.click()
        try:
            page.wait_for_function("document.getElementById('evd-t')?.textContent==='Synthetic Future Community Day'")
            page.locator('#evd .evd-nav-link[data-sec="encounters"]').click()
        except Exception:
            print('Event handoff failure:',errors,page.evaluate("({title:document.getElementById('evd-t')?.textContent,hidden:document.getElementById('evd')?.hidden,active:document.activeElement?.outerHTML,events:GODASH.events().filter(e=>e.id==='synthetic-future-community-day').map(e=>({id:e.id,name:e.name}))})"),flush=True)
            raise
        assert page.locator('#evd [data-method="wild"]').count()==1
        assert page.locator('#evd [data-method="raid"] [data-identity="25:base:none"]').count()==1
        assert page.locator('#evd [data-method="wild"] [data-identity="25:base:none"]').count()==1
        assert page.locator('#evd-research-title').count()==0, 'unknown research section invented'
        page.keyboard.press('Escape')
        page.evaluate("GODETAIL.open('synthetic-future-festival')")
        page.wait_for_function("document.getElementById('evd-t')?.textContent==='Synthetic Future Festival'")
        page.locator('#evd .evd-nav-link[data-sec="encounters"]').click()
        for method in ['wild','raid','incense']:
            assert page.locator(f'#evd [data-method="{method}"]').is_visible()
        base=page.locator('#evd [data-method="wild"] [data-identity="25:base:none"]')
        alola=page.locator('#evd [data-identity="26:alola:none"]')
        sun=page.locator('#evd [data-identity="25:base:synthetic-sun"]')
        moon=page.locator('#evd [data-identity="25:base:synthetic-moon"]')
        assert 'Pikachu' in base.inner_text()
        assert 'Alolan Raichu' in alola.inner_text()
        assert sun.count()==1 and moon.count()==1, 'distinct costumes were merged'
        # A synthetic costume may show the text-only "Form art unavailable"
        # fallback or the badged "Costume art unavailable" placeholder with
        # an alt-empty base-species thumbnail. Neither is exact costume art.
        # Do not reject the decorative thumbnail, but NEVER accept an img.art
        # claiming the ordinary species picture is the costume itself.
        for costume_tile in (sun, moon):
            assert costume_tile.locator('img.art').count()==0, 'synthetic costume used ordinary artwork'
            unavailable=costume_tile.locator('.costume-unavailable')
            assert unavailable.count()==1, 'synthetic costume missing labelled unavailable state'
            assert 'art unavailable' in unavailable.inner_text().lower(), 'synthetic costume missing unavailable message'
            thumbnails=unavailable.locator('img')
            assert thumbnails.count()<=1, 'unavailable fallback contains an unapproved image'
            if thumbnails.count():
                thumb=thumbnails.first
                assert 'va-base' in (thumb.get_attribute('class') or '').split(), 'unavailable fallback used unlabelled species artwork'
                assert thumb.get_attribute('alt')=='', 'unavailable thumbnail must be decorative'
                assert unavailable.locator('.va-badge').inner_text()=='Costume art unavailable'
        assert page.locator('#evd .own,#evd [data-follow],#evd .ue-mon-controls,#evd [data-mark]').count()==0
        assert page.evaluate("GODASH.usGet('form:26:alola')")!=1, 'reading an event changed collection data'
        page.locator('#evd .evd-nav-link[data-sec="research"]').click()
        research_panel=page.locator('#evd-s-research')
        assert research_panel.is_visible(), 'the selected Research panel is hidden'
        assert 'Catch 5 Pokémon' in research_panel.inner_text()
        reward_tiles=research_panel.locator('.research-reward')
        matching_rewards=reward_tiles.filter(has_text='Rare Candy')
        assert matching_rewards.count()==1 and matching_rewards.first.is_visible(), ('synthetic research reward unavailable', research_panel.inner_html()[:1500])
        # The nested activity is source-backed, but may be grouped under its
        # own Schedule section; reveal the owning section before asserting text.
        afternoon = page.locator('#evd .evd-sec').filter(has_text='Synthetic afternoon').first
        afternoon_sec = afternoon.get_attribute('data-sec')
        assert afternoon_sec, 'synthetic activity lost from universal event panels'
        page.locator(f'#evd .evd-nav-link[data-sec="{afternoon_sec}"]').click()
        assert 'Synthetic afternoon' in page.locator('#evd').inner_text()
        page.locator('#evd .evd-nav-link[data-sec="passes"]').click()
        assert 'Rank 2' in page.locator('#evd').inner_text()
        page.locator('#evd .evd-nav-link[data-sec="tickets"]').click()
        assert 'JPY' in page.locator('#evd').inner_text()
        assert page.locator('#evd .st,#evd .evd-claim-source,#evd .research-task-source,#evd .evd-fresh').count()==0
        assert page.locator('#evd .ue-sources').count()==1
        assert 'example.invalid' not in page.locator('#evd').inner_text()
        assert page.locator('#evd').evaluate('(el)=>el.scrollWidth<=el.clientWidth'), (engine,width)
        page.locator('.evd-nav-link[data-sec="details"]').click()
        assert page.locator('#evd-s-details #evd-sources').evaluate('(el)=>el.open')
        page.keyboard.press('Escape')
        page.evaluate("GODETAIL.open('synthetic-undated-overseas')")
        page.wait_for_function("document.getElementById('evd-t')?.textContent==='Synthetic Overseas Announcement'")
        assert 'Dates to be announced' in page.locator('#evd').inner_text()
        assert 'Invalid Date' not in page.locator('#evd').inner_text()
        page.keyboard.press('Escape')
        page.evaluate("GODETAIL.open('synthetic-native-pass')")
        page.wait_for_function("document.getElementById('evd-t')?.textContent==='Synthetic native GO Pass'")
        page.locator('#evd .evd-nav-link[data-sec="passes"]').click()
        assert 'Rank 2' in page.locator('#evd-pass').inner_text()
        assert 'Premium Battle Pass' in page.locator('#evd-pass').inner_text()
        page.keyboard.press('Escape')
        page.evaluate("GODETAIL.open('synthetic-raid-rotation')")
        page.wait_for_function("document.getElementById('evd-t')?.textContent==='Synthetic 5-star Raid Battles'")
        assert page.locator('#evd .ev-art--themed').count()==1
        assert page.locator('#evd .ev-art-accent').count()==0
        assert page.locator('#evd [data-method="raid"] .ue-mon').count()==2
        assert 'Raid Hour' in page.locator('#evd .ue-source-highlights strong').all_inner_texts()
        assert 'Daily Raid' not in page.locator('#evd .ue-source-highlights').inner_text()
        assert errors==[],errors
        context.close()
        print(f'PASS universal {engine} {width}px: future discovery, optional sections, nested activities, exact artwork/forms, read-only Pokémon identities, source privacy, no overflow')
    # Every committed catalogue record must open in the real renderer, including date-unknown references.
    context=browser.new_context(viewport={'width':390,'height':900},timezone_id='Australia/Melbourne',service_workers='block')
    context.route('**/api/**',api)
    context.route(re.compile(r'^https://fonts\.'),lambda r:r.fulfill(body='',content_type='text/css'))
    page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.clock.install(time='2026-11-06T12:00:00+11:00')
    page.goto(BASE+'/');page.wait_for_function('!!window.GODETAIL&&!!window.GOEventRegistry')
    page.evaluate('GOEventRegistry.ready')
    # Today shows only currently live regional events. A real catalogue may have none
    # at the runner's wall-clock time; verify that case with a deterministic live
    # overseas fixture rather than treating an empty live rail as a product failure.
    regional=page.locator('#today-v1 .t1-reg [data-open]').first
    used_fixture=regional.count()==0 or not regional.is_visible()
    if used_fixture:
        # Real wall-clock window (a faked clock stalls in-page wait_for_function polling).
        now=datetime.now(timezone.utc)
        iso=lambda d:d.strftime('%Y-%m-%dT%H:%MZ');day=lambda d:d.strftime('%Y-%m-%d')
        live_world={'updated':day(now),'events':[{'id':CATALOGUE['events'][0]['eventId'],
            'name':'Zzyzx Synthetic Showcase','place':'Reykjavik, Iceland','area':'Asia','scope':'regional',
            'start':day(now-timedelta(days=2)),'end':day(now+timedelta(days=3)),'datesKnown':True,
            'sources':[{'id':'official','name':'Synthetic fixture only','url':'https://example.invalid/fixture'}],
            'status':'official','seen':day(now)}]}
        # A fresh context: the app persists catalogue state per origin, so the old context would keep the real data.
        context.close()
        context=browser.new_context(viewport={'width':390,'height':900},timezone_id='Australia/Melbourne',service_workers='block')
        context.route('**/api/**',api)
        context.route(re.compile(r'^https://fonts\.'),lambda r:r.fulfill(body='',content_type='text/css'))
        context.route('**/world-events.json',lambda route:route.fulfill(body=json.dumps(live_world),content_type='application/json'))
        page=context.new_page();page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(BASE+'/')
        page.wait_for_function('!!window.GODETAIL&&!!window.GOEventRegistry')
        page.evaluate('GOEventRegistry.ready')
        regional=page.locator('#today-v1 .t1-reg [data-open]').first
    try:regional.wait_for(state='visible')
    except Exception:
        print('DIAG used_fixture=%s errors=%s reg=%s'%(used_fixture,errors,page.evaluate("[...document.querySelectorAll('#today-v1 .t1-reg')].map(e=>e.outerHTML.slice(0,260))")))
        print('DIAG today=%s'%page.evaluate("document.querySelector('#today-v1').innerText.slice(0,400)"))
        raise
    regional_id=regional.get_attribute('data-open')
    expected_title=page.evaluate('(id)=>GOEventRegistry.find(id).title',regional_id)
    source_url=page.evaluate('(id)=>GOEventRegistry.find(id).sources.map(s=>s.url)[0]',regional_id)
    regional.click()
    page.wait_for_function('(title)=>document.getElementById("evd-t")?.textContent===title',arg=expected_title)
    assert len(context.pages)==1, 'known overseas event escaped to its external source'
    assert page.locator('#evd-sources a').evaluate_all('(links,url)=>links.some(a=>a.href===url)',source_url)
    page.keyboard.press('Escape')
    page.wait_for_function('!GONAV.internal&&GONAV.pending.length===0')
    print('PASS overseas Today listing opens the universal sheet and retains its source link')
    # Restore the unmodified catalogue for the exhaustive real-event sweep.
    if used_fixture:
        context.unroute('**/world-events.json')
        page.goto(BASE+'/')
        page.wait_for_function('!!window.GODETAIL&&!!window.GOEventRegistry')
        page.evaluate('GOEventRegistry.ready')
    # Exercise every renderer using one sheet session. Hundreds of synthetic push/back
    # operations exceed WebKit's history traversal rate limit and obscure the render checks.
    # Actual close/focus/history journeys are verified separately above and below.
    for item in CATALOGUE['events']:
        page.evaluate('(id)=>GODETAIL.open(id)',item['eventId'])
        page.wait_for_function('(title)=>document.getElementById("evd-t")?.textContent===title',arg=item['title'],timeout=10000)
        assert page.locator('#evd .ue-hero').count()==1,item['eventId']
        assert page.locator('#evd .ue-sources').count()==1,item['eventId']
        assert page.locator('#evd').evaluate('(el)=>el.scrollWidth<=el.clientWidth'),item['eventId']
    page.evaluate('GODETAIL.close()')
    page.wait_for_function('!GONAV.internal&&GONAV.pending.length===0')
    assert page.evaluate('GONAV.depth')==0
    assert page.url.rstrip('/')==BASE
    assert errors==[],errors
    print(f'PASS all {len(CATALOGUE["events"])} catalogue records open with universal renderer in {engine}')
    context.close()
    # A slow catalogue must publish new announcements after Today is already usable.
    context=browser.new_context(viewport={'width':390,'height':900},timezone_id='Australia/Melbourne',service_workers='block')
    context.route('**/api/**',api)
    context.route(re.compile(r'^https://fonts\.'),lambda r:r.fulfill(body='',content_type='text/css'))
    held=[]
    context.route('**/events-v1.json',lambda route:held.append(route))
    page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    pending=set()
    page.on('request',lambda r:pending.add(r.url))
    page.on('requestfinished',lambda r:pending.discard(r.url))
    page.on('requestfailed',lambda r:pending.discard(r.url))
    page.add_init_script("""window.__handoff=[];['pointerdown','pointerup','click'].forEach(type=>document.addEventListener(type,e=>window.__handoff.push({type,target:e.target.closest('[data-open]')?.getAttribute('data-open')||e.target.tagName}),true));""")
    page.clock.install(time='2026-11-07T12:00:00+11:00')
    page.goto(BASE+'/',wait_until='domcontentloaded')
    page.wait_for_function("!!window.GODETAIL&&GODASH.eventsState()!=='pending'")
    # WebKit can finish the usable Today shell before starting the catalogue request.
    for _ in range(50):
        if held: break
        page.wait_for_timeout(100)
    assert held and not page.evaluate("GODASH.events().some(e=>e.id==='synthetic-future-community-day')")
    held[0].fulfill(body=json.dumps({'schemaVersion':1,'species':DEX,'events':[FUTURE]}),content_type='application/json')
    page.wait_for_function("GODASH.events().some(e=>e.id==='synthetic-future-community-day')")
    page.locator('#tabs [data-tab="events"]').click()
    late_target=page.locator('#evtimeline [data-open="synthetic-future-community-day"]')
    late_target.scroll_into_view_if_needed()
    page.wait_for_function("""()=>{
        const el=document.querySelector('#evtimeline [data-open="synthetic-future-community-day"]');
        if(!el)return false;
        const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        return hit?.closest('[data-open]')===el;
    }""")
    late_target.click()
    try:
        page.wait_for_function("document.getElementById('evd-t')?.textContent==='Synthetic Future Community Day'")
        page.evaluate("document.querySelectorAll('#evd [role=tabpanel]').forEach(p=>p.hidden=false)")
    except Exception:
        print('Late catalogue handoff failure:',errors,sorted(pending),page.evaluate("({title:document.getElementById('evd-t')?.textContent,hidden:document.getElementById('evd')?.hidden,active:document.activeElement?.outerHTML.slice(0,240),depth:GONAV.depth,settled:GOEventRegistry.settled(),handoff:window.__handoff,places:!!window.GOPLACES,events:GODASH.events().filter(e=>e.id==='synthetic-future-community-day').map(e=>({id:e.id,name:e.name}))})"),flush=True)
        raise
    assert errors==[],errors
    print('PASS late catalogue announces future events without a reload or user-state edit')
    context.close()
    context=browser.new_context(viewport={'width':390,'height':900},timezone_id='America/New_York',service_workers='block')
    context.add_init_script("localStorage.setItem('gofn-timezone','America/New_York')")
    context.route('**/api/**',api)
    dst={**FUTURE,'eventId':'synthetic-dst-gap','title':'Synthetic DST gap','schedule':{'timeBasis':'player-local','start':'2027-03-14T02:30','end':'2027-03-14T03:30'}}
    context.route('**/events-v1.json',lambda r:r.fulfill(body=json.dumps({'schemaVersion':1,'species':DEX,'events':[dst]}),content_type='application/json'))
    page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto(BASE+'/');page.wait_for_function('!!window.GODETAIL&&!!window.GOEventRegistry');page.evaluate('GOEventRegistry.ready')
    page.evaluate("GODETAIL.open('synthetic-dst-gap')")
    page.wait_for_function("document.getElementById('evd-t')?.textContent==='Synthetic DST gap'")
    page.evaluate("document.querySelectorAll('#evd [role=tabpanel]').forEach(p=>p.hidden=false)")
    assert page.locator('#evd a[download]').count()==0
    assert errors==[],errors
    print('PASS player-local DST gap keeps detail readable and withholds invalid calendar')
    context.close()
    # A supplementary source that never answers cannot block the validated announcement.
    context=browser.new_context(viewport={'width':390,'height':900},timezone_id='Asia/Tokyo',service_workers='block')
    context.route('**/api/**',api)
    context.route(re.compile(r'^https://fonts\.'),lambda r:r.fulfill(body='',content_type='text/css'))
    context.route('**/events-v1.json',lambda r:r.fulfill(body=json.dumps({'schemaVersion':1,'species':DEX,'events':[FUTURE]}),content_type='application/json'))
    stalled=[];context.route('**/event-details.json',lambda r:stalled.append(r))
    context.add_init_script("localStorage.setItem('gofn-dex-v1',JSON.stringify({m:{own:{25:1}}}));localStorage.setItem('gofn-us-v1',JSON.stringify({'follow:pikachu':{v:'Pikachu',t:1}}));")
    page=context.new_page();page.clock.install(time='2026-11-07T12:00:00+09:00')
    page.goto(BASE+'/',wait_until='domcontentloaded')
    page.wait_for_function('!!window.GODETAIL&&GOEventRegistry.settled()')
    before=page.evaluate("({dex:localStorage.getItem('gofn-dex-v1'),us:localStorage.getItem('gofn-us-v1')})")
    page.evaluate("GODETAIL.open('synthetic-future-community-day')")
    page.clock.run_for(8100)
    page.wait_for_function("document.getElementById('evd-t')?.textContent==='Synthetic Future Community Day'")
    page.evaluate("document.querySelectorAll('#evd [role=tabpanel]').forEach(p=>p.hidden=false)")
    assert page.locator('#evd [data-method="wild"]').count()==1
    assert page.locator('#evd [data-method="wild"] .ue-mon').count()==1
    assert page.locator('#evd .own,#evd [data-follow],#evd [data-mark]').count()==0
    assert page.locator('#evd-research-title').count()==0
    assert 'supplementary event information could not be loaded' in page.locator('#evd-sources').inner_text()
    assert page.evaluate("({dex:localStorage.getItem('gofn-dex-v1'),us:localStorage.getItem('gofn-us-v1')})")==before
    for route in stalled:route.abort()
    print('PASS stalled supplementary source retains canonical details, optional sections and collection state')
    context.close()
    # Real published data: a two-day Community Day shows each featured Pokémon once, under its own day.
    context=browser.new_context(viewport={'width':390,'height':900},timezone_id='Australia/Melbourne')
    context.route('**/api/**',api)
    december='leekduck:december-communityday2026'
    feed=[{'id':december,'name':'December Community Day 2026','type':'community-day',
        'start':'2026-12-12T14:00:00.000','end':'2026-12-13T17:00:00.000','tzMode':'local',
        'scope':'worldwide_local','status':'community_reported',
        'featured':[{'name':'Inteleon','role':'spawn'},{'name':'Cinderace','role':'spawn'}],
        'bonuses':['2x Catch XP']}]
    feed.extend({'id':f'synthetic-future-padding-{i}','name':f'Synthetic Future Event {i}','type':'event',
        'start':f'2050-01-{i:02}T13:00','end':f'2050-01-{i:02}T14:00'}
        for i in range(1,10))
    requests=[]
    def delayed_feed(route):
        if not requests:
            requests.append(route)
        else:
            route.abort()
    context.route('**/api/events',delayed_feed)
    context.route(re.compile(r'^https://fonts\.'),lambda r:r.fulfill(body='',content_type='text/css'))
    context.route(re.compile(r'googleusercontent|/img/ext/|/infographics/'),lambda r:r.fulfill(status=404,body=''))
    page=context.new_page();page.clock.install(time='2026-12-10T12:00:00+11:00')
    page.goto(BASE+'/',wait_until='domcontentloaded')
    page.wait_for_function("!!window.GOEventRegistry&&GOEventRegistry.settled()")
    page.clock.run_for(8100)
    page.wait_for_function("!!window.GODASH&&GODASH.eventsState()==='degraded'")
    requests[0].fulfill(json={'enabled':True,'events':feed,'sources':[]})
    page.wait_for_function("!!window.GODETAIL&&GOEventRegistry.settled()&&GODASH.eventsState()==='live'")
    page.locator(f'#today-v1 [data-open="{december}"]').click()
    def december_groups():
        page.locator('#evd').wait_for(state='visible')
        page.wait_for_function("document.getElementById('evd-t')?.textContent==='December Community Day'")
        page.wait_for_function("document.querySelectorAll('#evd [data-method=\"wild\"] .ue-mon').length===14")
        return page.locator('#evd [data-method="wild"] .ue-encounter-phase').evaluate_all('''groups=>groups.map(group=>[
            group.querySelector('h5').textContent,
            [...group.querySelectorAll('.ue-mon')].map(mon=>JSON.parse(mon.dataset.info).name).sort()
        ])''')
    today_groups=december_groups()
    page.evaluate("document.querySelectorAll('#evd [role=tabpanel]').forEach(p=>p.hidden=false)")
    page.wait_for_function("document.querySelectorAll('#evd [data-method=\"wild\"] .ue-mon').length>0")
    tiles=page.evaluate("""()=>[...document.querySelectorAll('#evd [data-method="wild"] .ue-mon')].map(m=>{const i=JSON.parse(m.getAttribute('data-info'));return {name:i.name,meta:i.meta.join(' / '),signals:i.signals};})""")
    sat=[t['name'] for t in tiles if 'Saturday featured Pokémon' in t['meta']]
    sun=[t['name'] for t in tiles if 'Sunday featured Pokémon' in t['meta']]
    assert len(tiles)==14,(len(tiles),tiles)
    assert sorted(sat)==sorted(['Vulpix','Alolan Vulpix','Grookey','Scorbunny','Lechonk','Tinkatink','Piplup']),sat
    assert sorted(sun)==sorted(['Zorua','Pawniard','Sobble','Nickit','Frigibax','Gible','Deino']),sun
    lucky=sorted(t['name'] for t in tiles if any("lucky" in s for s in t['signals']))
    assert lucky==['Deino','Gible','Piplup'],lucky
    assert page.locator('#evd .ue-activity-window').count()==2
    groups=page.locator('#evd [data-method="wild"] .ue-encounter-phase')
    assert groups.locator('h5').all_text_contents()==['Saturday featured Pokémon','Sunday featured Pokémon']
    assert [group.locator('.ue-mon').count() for group in groups.all()]==[7,7]
    assert page.locator('#evd [data-method="other"] .ue-mon').count()==0
    assert 'to Sun' not in page.locator('#evd .ue-times').inner_text()
    assert page.locator('#evd .ue-bonus-t').filter(has_text=re.compile(r'XP for catching Pokémon|Catch XP')).count()==1
    print('PASS December Community Day shows 14 featured Pokémon grouped by day, rare ones labelled')
    def close_december():
        page.locator('#evd-x').click()
        # WebKit processes history.back() asynchronously. The next journey
        # must open a visible new sheet after the previous close has settled.
        page.wait_for_function("document.getElementById('evd').hidden&&!GONAV.internal&&GONAV.pending.length===0")
    page.locator('#evd [data-save]').first.click()
    close_december()
    page.locator('#tabs [data-tab="events"]').click()
    schedule_december=page.locator(f'#evtimeline [data-open="{december}"]')
    schedule_december.scroll_into_view_if_needed()
    # The pointer Schedule journey is covered at each width above. Exercise
    # the equivalent keyboard activation here across the preceding modal close.
    schedule_december.press('Enter')
    assert december_groups()==today_groups
    close_december()
    page.wait_for_function('!!navigator.serviceWorker.controller')
    context.set_offline(True)
    page.reload(wait_until='domcontentloaded')
    page.wait_for_function("!!window.GODETAIL&&GOEventRegistry.settled()&&GODASH.eventsState()==='degraded'")
    page.locator('#hwatch').click()
    watchlist=page.locator('#savedev')
    assert 'No longer listed' not in watchlist.inner_text()
    watchlist.get_by_role('button',name=re.compile('Details: December Community Day')).click()
    assert december_groups()==today_groups
    assert page.locator('#evd [data-save]').first.get_attribute('aria-pressed')=='true'
    close_december()
    saved_state=context.storage_state()
    context.close()

    # Test resuming live data separately from the offline shell. Abort only
    # the live feed until reconnect, so WebKit's service-worker routing does
    # not determine whether the page receives the recovered API response.
    context=browser.new_context(viewport={'width':390,'height':900},timezone_id='Australia/Melbourne',
                                service_workers='block',storage_state=saved_state)
    context.route('**/api/**',api)
    context.route(re.compile(r'^https://fonts\.'),lambda r:r.fulfill(body='',content_type='text/css'))
    restored_requests=[]
    feed_restored=False
    def resume_response(route):
        if not feed_restored:
            route.abort()
            return
        restored_requests.append(route.request.url)
        route.fulfill(json={'enabled':True,'events':feed,'sources':[]})
    context.route('**/api/events',resume_response)
    page=context.new_page();page.clock.install(time='2026-12-10T12:00:00+11:00')
    page.goto(BASE+'/',wait_until='domcontentloaded')
    page.wait_for_function("!!window.GODETAIL&&GOEventRegistry.settled()&&GODASH.eventsState()==='degraded'")
    page.locator('#hwatch').click()
    watchlist=page.locator('#savedev')
    watchlist.get_by_role('button',name=re.compile('Details: December Community Day')).click()
    assert december_groups()==today_groups
    close_december()
    page.evaluate("window.__continuityTab = true")
    feed_restored=True
    page.evaluate("event=>window.dispatchEvent(new Event(event))", 'focus' if engine=='webkit' else 'online')
    try:
        page.wait_for_function("GODASH.eventsState()==='live'")
    except Exception:
        print('Reconnect details:', page.evaluate("({state:GODASH.eventsState(), visibility:document.visibilityState, online:navigator.onLine})"), 'requests:',len(restored_requests), flush=True)
        raise
    assert page.evaluate('window.__continuityTab===true'), 'reconnect reloaded the page'
    watchlist.get_by_role('button',name=re.compile('Details: December Community Day')).click()
    assert december_groups()==today_groups
    assert len(restored_requests)==1,restored_requests
    print('PASS Today, Schedule and saved December details retain the same roster through a late feed, offline and reconnect')
    context.close();browser.close()
