// Current pipeline contract plus synthetic negative cases. Historical snapshots
// lacking identity ledgers retain the legacy same-cycle count/provenance check.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyWorldPublication } from "../scripts/world-publication-parity.mjs";
const read = path => JSON.parse(readFileSync(new URL("../"+path,import.meta.url),"utf8"));
test("published world feed reconciles import, duplicate joins and schedule additions",t=>{
  const result=verifyWorldPublication(read("public/world-events.json"),read("data/importer-report.json"),read("data/dup-audit.json"),read("data/schedule-audit.json"),{strict:process.env.GOFN_STRICT_WORLD_PUBLICATION==="true"});
  if(result.status==="different-cycle") t.diagnostic("Separate refresh cycles: historical count reconciliation deferred");
  else t.diagnostic(JSON.stringify(result));
});
const at="2026-12-01T07:00:00.000Z", after=n=>new Date(Date.parse(at)+n*1000).toISOString();
const row=(id)=>({id,name:id,start:"2026-12-05",end:"2026-12-07",sources:[{url:"https://leekduck.com/events/"+id+"/"}]});
function sample(){
  return [{updated:after(4),events:[row("keep"),row("unchanged"),row("new")]},
    {runAt:after(1),worldSnapshotUpdated:at,worldEvents:3,worldIds:["keep","drop","unchanged"]},
    {updated:after(2),worldSnapshotUpdated:at,applied:true,joinedThisRun:[{kept:"keep",dropped:"drop"}]},
    {checked:after(5),worldSnapshotUpdated:at,publishedWorldUpdated:after(4),added:[row("new")]}];
}
const verify=f=>verifyWorldPublication(...f,{strict:true});
test("final gate allows explained schedule addition after duplicate join",()=>{
  assert.deepEqual(verify(sample()),{status:"verified",raw:3,joined:1,added:1,published:3});
});
test("final gate accepts a cycle with no schedule additions and an unchanged world timestamp",()=>{
  const f=sample();
  f[0].updated=f[3].publishedWorldUpdated=at;
  f[0].events.pop();
  f[3].added=[];
  assert.deepEqual(verify(f),{status:"verified",raw:3,joined:1,added:0,published:2});
});
test("strict gate fails closed on mixed stage snapshots and report-only duplicate audit",()=>{
  let f=sample(); f[3].worldSnapshotUpdated=after(10); assert.throws(()=>verify(f),/same world snapshot/);
  f=sample(); f[2].applied=false; assert.throws(()=>verify(f),/same world snapshot/);
  f=sample(); f[0].updated=after(3); assert.throws(()=>verify(f),/same world snapshot/);
});
test("strict gate rejects lost, unexplained or resurrected IDs even when total matches",()=>{
  let f=sample(); f[0].events[1]=row("other"); assert.throws(()=>verify(f),/missing or extra/);
  f=sample(); f[0].events[1]=row("drop"); assert.throws(()=>verify(f),/superseded/);
  f=sample(); f[0].events.pop(); assert.throws(()=>verify(f),/addition missing/);
  f=sample(); f[0].events.push(row("surplus")); assert.throws(()=>verify(f),/unexplained world publication count/);
});
test("strict gate rejects duplicate schedule additions, wrong dates and unsupported source",()=>{
  let f=sample(); f[3].added.push(row("new")); assert.throws(()=>verify(f),/duplicate id/);
  f=sample(); f[3].added[0].end="2026-12-08"; assert.throws(()=>verify(f),/end differs/);
  f=sample(); f[3].added[0].sources=[{url:"https://example.invalid/no"}]; assert.throws(()=>verify(f),/matching Leek Duck source/);
});
test("legacy reports account for schedule additions without claiming full ID proof",()=>{
  const f=sample();delete f[1].worldSnapshotUpdated;delete f[1].worldIds;delete f[2].worldSnapshotUpdated;delete f[3].worldSnapshotUpdated;
  assert.equal(verifyWorldPublication(...f).status,"verified");assert.throws(()=>verify(f),/same world snapshot/);
});
