import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('raw infographic snapshots use only the private R2 keys and fail closed', t => {
  const work = mkdtempSync(join(tmpdir(),'gofn-review-test-'));
  t.after(()=>rmSync(work,{recursive:true,force:true}));
  const bin=join(work,'bin'), state=join(work,'gofn-review'), calls=join(work,'calls');
  mkdirSync(bin);
  mkdirSync(state);
  writeFileSync(join(bin,'curl'), '#!/bin/bash\nprintf \'{"result":{"id":"mock"}}\'\n', {mode:0o700});
  writeFileSync(join(bin,'aws'), `#!/bin/bash
printf '%s\\n' "$*" >> "$GOFN_TEST_CALLS"
if [[ "$1" = s3api && "$GOFN_TEST_DENIED" = yes ]]; then
  printf '(403)\\n' >&2
  exit 1
fi
if [[ "$1" = s3 && "$3" = s3://* ]]; then
  printf '{"candidates":[{"id":"synthetic"}]}' > "$4"
fi
`,{mode:0o700});
  const env={...process.env,PATH:bin+':'+process.env.PATH,RUNNER_TEMP:work,
    GOFN_TEST_CALLS:calls,CLOUDFLARE_API_TOKEN:'synthetic',CLOUDFLARE_ACCOUNT_ID:'mock'};
  const run=(operation,scope,options={})=>spawnSync('bash',['scripts/r2-sync.sh',operation,scope],{env:{...env,...options},encoding:'utf8'});
  assert.equal(run('private-restore','registry').status,0);
  assert.deepEqual(JSON.parse(readFileSync(join(state,'registry.json'))),{candidates:[{id:'synthetic'}]});
  assert.equal(run('private-save','registry').status,0);
  assert.equal(run('private-restore','discord',{GOFN_TEST_DENIED:'yes'}).status,1);
  assert.equal(run('private-save','registry',{CLOUDFLARE_API_TOKEN:''}).status,1);
  assert.equal(run('private-save','../wrong').status,1);
  const requestLog=readFileSync(calls,'utf8');
  assert.match(requestLog, /private\/infographic-review\/registry\.json/);
  assert.ok(!requestLog.includes('public/'));
  mkdirSync(join(state,'held'));
  assert.equal(run('private-save','held').status,1); // no list written: fail closed
  writeFileSync(join(state,'held','queue.json'),'{"items":[]}');
  assert.equal(run('private-save','held').status,0);
  assert.match(readFileSync(calls,'utf8'), /s3 sync .*held s3:\/\/go-field-notes-images\/private\/infographic-review\/held /);
  assert.equal(run('private-restore','held').status,1);
  writeFileSync(join(state,'registry.json'),'{}');
  assert.equal(run('private-save','registry').status,1);
});
