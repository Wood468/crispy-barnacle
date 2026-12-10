#!/usr/bin/env bash
# Throwaway: runs the importer pipeline in a scratch checkout. Publishes nothing.
cp public/world-events.json /tmp/world-before.json; cp public/event-details.json /tmp/details-before.json
failed=""
run() { local name="$1"; shift; if "$@" > "/tmp/$name.log" 2>&1; then echo "ok $name"; else failed="$failed $name"; echo "::error title=Rehearsal step $name::$(grep -v '^\s*$' /tmp/$name.log | tail -8 | tr '\n' ' ' | cut -c1-900)"; fi; cat "/tmp/$name.log" | tail -40; }
gate() { node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=./scripts/test-annotate-reporter.mjs --test-reporter-destination=stdout "$@"; }
pipeline() {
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
}
pipeline
cp public/world-events.json /tmp/world-pass1.json; pass1="$failed"; failed=""
pipeline
cat > /tmp/two.py <<'P'
import json
def load(p): return {e['id']:e for e in json.load(open(p))['events']}
a=load('/tmp/world-pass1.json'); b=load('public/world-events.json')
f=lambda e:[e.get('name'),e.get('start'),e.get('end')]
def note(t,s): print(f"::warning title={t}::{s[:3800]}")
note('pass2 added',json.dumps([[k]+f(b[k]) for k in b if k not in a],ensure_ascii=False))
note('pass2 removed',json.dumps([[k]+f(a[k]) for k in a if k not in b],ensure_ascii=False))
note('pass2 changed',json.dumps([[k,f(a[k]),f(b[k])] for k in a if k in b and f(a[k])!=f(b[k])],ensure_ascii=False))
P
python3 -I /tmp/two.py
node --test test/*.test.mjs > /tmp/full.log 2>&1; echo "::warning title=full suite on regenerated data::$(grep -E '^not ok|^# (tests|pass|fail)' /tmp/full.log | tr '\n' ' ' | cut -c1-1500)"
echo "::notice title=steps failed::pass1 [${pass1}] pass2 [${failed}]"
[ -z "$pass1$failed" ]
