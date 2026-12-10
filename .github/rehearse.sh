#!/usr/bin/env bash
# Throwaway: runs the importer pipeline in a scratch checkout. Publishes nothing.
cp public/world-events.json /tmp/world-before.json; cp public/event-details.json /tmp/details-before.json
failed=""
run() { local name="$1"; shift; if "$@" > "/tmp/$name.log" 2>&1; then echo "ok $name"; else failed="$failed $name"; echo "::error title=Rehearsal step $name::$(grep -v '^\s*$' /tmp/$name.log | tail -8 | tr '\n' ' ' | cut -c1-900)"; fi; cat "/tmp/$name.log" | tail -40; }
gate() { node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=./scripts/test-annotate-reporter.mjs --test-reporter-destination=stdout "$@"; }
run import node scripts/importer/run.mjs
run dup-audit node scripts/dup-audit.mjs --apply
run highlights node scripts/derive-highlights.mjs
if ! gate test/importer.test.mjs test/importer-world.test.mjs test/dedupe.test.mjs test/research-event-propagation.test.mjs test/into-wild-form-identity.test.mjs test/importer-ended-source-retention.test.mjs test/importer-costume-identity.test.mjs; then failed="$failed gate"; fi
run event-moves node scripts/event-moves.mjs
run costumes node scripts/costumes.mjs
run schedule-audit node scripts/schedule-audit.mjs
run mirror node scripts/mirror-images.mjs
run artwork-manifest node scripts/artwork-manifest.mjs
run catalogue node scripts/event-experience/build-catalogue.cjs
run catalogue-audit node scripts/event-experience/audit-catalogue-v1.cjs
run parity env GOFN_STRICT_WORLD_PUBLICATION=true node --test test/world-import-dedupe-parity.test.mjs
run validate node scripts/validate-public-data.mjs
cat > /tmp/summary.py <<'P'
import json
def load(p): return json.load(open(p))
a={e['id']:e for e in load('/tmp/world-before.json')['events']}; b={e['id']:e for e in load('public/world-events.json')['events']}
f=lambda e:[e.get('name'),e.get('place'),e.get('start'),e.get('end')]
def note(t,s): print(f"::notice title={t}::{s[:3500]}")
note('world counts',f"before {len(a)} after {len(b)}")
note('world added',json.dumps([[k]+f(b[k]) for k in b if k not in a],ensure_ascii=False))
note('world removed',json.dumps([[k]+f(a[k]) for k in a if k not in b],ensure_ascii=False))
note('world changed',json.dumps([[k,f(a[k]),f(b[k])] for k in a if k in b and f(a[k])!=f(b[k])],ensure_ascii=False))
note('RUN30',json.dumps([[k]+f(b[k]) for k in b if 'run-30' in k],ensure_ascii=False))
x=load('/tmp/details-before.json')['events']; y=load('public/event-details.json')['events']
note('details counts',f"before {len(x)} after {len(y)} removed {[k for k in x if k not in y]}")
cd=[k for k in y if 'community' in k.lower() or k.startswith('cd') or 'communityday' in k.lower()]
note('CD keys',json.dumps([k for k in cd if 'dec' in k.lower()]))
for k in [k for k in cd if 'dec' in k.lower()][:4]:
    strip=lambda v:{i:j for i,j in (v or {}).items() if i!='updated'}
    note('CD '+k,('unchanged' if strip(x.get(k))==strip(y[k]) else 'CHANGED')+' '+json.dumps(y[k],ensure_ascii=False))
P
cat > /tmp/more.py <<'P'
import json,re
def load(p): return json.load(open(p))
def note(t,s): print(f"::warning title={t}::{s[:3800]}")
a={e['id']:e for e in load('/tmp/world-before.json')['events']}; b={e['id']:e for e in load('public/world-events.json')['events']}
ids=['w-new-years','w-january-communityday2027','w-january-communitydayclassic2027','w-february-communityday2027']
odd=[k for k in b if k not in a]+ids
note('odd sources',json.dumps({k:[a.get(k,{}).get('sources'),b.get(k,{}).get('sources')] for k in odd},ensure_ascii=False))
r=load('data/importer-report.json')
note('report',json.dumps({'pages':r['pagesRead'],'sources':r['sources'],'errors':r['errors']},ensure_ascii=False))
urls=[s['url'] for k in odd for s in (b.get(k,{}).get('sources') or [])]
note('unmatched pages',json.dumps([p for p in r['unmatchedPages'] if p['url'] in urls],ensure_ascii=False))
note('import log',' || '.join(l.strip() for l in open('/tmp/import.log') if re.match(r'(Joined|Dropped|Redirect)',l)))
x=load('/tmp/details-before.json')['events']; y=load('public/event-details.json')['events']
for k in ['deccd']:
    p,q=x.get(k,{}),y.get(k,{})
    keys=[i for i in sorted(set(p)|set(q)) if i!='updated' and p.get(i)!=q.get(i)]
    note('deccd changed keys',json.dumps(keys))
    for i in keys: note('deccd '+i,json.dumps([p.get(i),q.get(i)],ensure_ascii=False))
c=load('public/events-v1.json')
ev=c['events'] if isinstance(c.get('events'),list) else list(c['events'].values())
note('catalogue CD',json.dumps([{i:e.get(i) for i in ('id','name','title','start','end','starts','ends','schedule')} for e in ev if e.get('id')=='deccd'],ensure_ascii=False))
P
python3 -I /tmp/more.py
echo "::notice title=failed steps::[${failed}]"
[ -z "$failed" ]
