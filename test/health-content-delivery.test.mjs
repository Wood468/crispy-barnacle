import test from "node:test";
import assert from "node:assert/strict";
import { contentSummary } from "../scripts/health-content-digest.mjs";
import { reserveDelivery, deliverReserved, deliveryRunKey } from "../scripts/health-delivery-outbox.mjs";
import { incidentStep, dailyHealthDigest } from "../scripts/health-incidents.mjs";
const H=3600000,now=Date.parse("2026-12-01T06:30:00Z"),at=new Date(now).toISOString();
const url=id=>"https://example.invalid/"+id;
function fixtures() {
  const ids=["past","live","future","undated","cancelled","compact","ambiguous"];
  const details={updated:at,events:Object.fromEntries(ids.map(id=>[id,{image:null,sources:[{url:url(id)}]}]))};
  const artwork={updated:at,pages:Object.fromEntries(ids.filter(id=>id!=="compact").map(id=>[url(id),{sourceUrl:url(id),image:"https://example.invalid/image",retrievedAt:at}]))};
  const report={runAt:at,errors:ids.map(id=>url(id)+": parser error"),artworkCoverage:{missingEvents:ids.map(id=>({id}))}};
  report.errors.push(report.errors[1]);
  report.artworkCoverage.missingEvents.push({id:"live"});
  const curated={events:[{id:"past",s:"2026-11-24T10:00",e:"2026-11-30T20:00"},{id:"live",s:"2026-12-01T10:00",e:"2026-12-01T20:00"},{id:"future",s:"2026-12-05",e:"2026-12-07"},{id:"undated"},{id:"cancelled",s:"2026-12-05",e:"2026-12-07",status:"cancelled"},{id:"compact",s:"2026-12-02",e:"2026-12-02"}]};
  const world={updated:at,events:[{id:"w-a",start:"2026-12-05",end:"2026-12-06",sources:[{url:url("ambiguous")}]},{id:"w-b",start:"2026-12-06",end:"2026-12-07",sources:[{url:url("ambiguous")}]}]};
  return [report,details,artwork,curated,world];
}
test("content digest excludes ended, cancelled, undated and ambiguous occurrences; candidate without image is not a banner defect",()=>{
  const f=fixtures();
  assert.deepEqual(contentSummary(...f,now),{parserErrors:3,bannerReview:2});
  const text=dailyHealthDigest([],null,now,contentSummary(...f,now)).text;
  assert.match(text,/Live\/upcoming content: 3 source-linked parser errors; 2 source-banner candidates/);
  assert.doesNotMatch(text,/example\.invalid|past|parser error$/);
});
test("content digest refuses stale and mixed-cycle reports",()=>{
  const f=fixtures(); assert.equal(contentSummary(...f,now+5*H),null);
  f[2].updated=new Date(now-3*60000).toISOString(); assert.equal(contentSummary(...f,now),null);
});
test("world date-only overseas event remains eligible through last local day",()=>{
  const f=fixtures();
  f[3].events=[];
  f[4].events=[{id:"past",start:"2026-11-30",end:"2026-11-30"}];
  assert.deepEqual(contentSummary(...f,now),{parserErrors:1,bannerReview:1});
});
const env={GITHUB_RUN_ID:"100",GITHUB_RUN_ATTEMPT:"1",GITHUB_REF:"refs/heads/main",GOFN_CRITICAL_ALERTS_ENABLED:"true",GOFN_HEALTH_DIGEST_ENABLED:"true"};
const bad={state:"bad",reason:"importer-failed"};
test("persist reservation before delivery; rejected or crashed attempts are throttled on restart",async()=>{
  const initial=incidentStep(null,bad,now);
  const plan={critical:{action:initial.action,text:"test"},digest:{day:"2026-12-01",text:"digest"}};
  const {state,plan:reserved}=reserveDelivery({criticalIncident:initial.incident,healthDigest:null},plan,deliveryRunKey(env),now);
  assert.equal(state.criticalIncident.firstAckAt,null);
  assert.equal(state.criticalIncident.lastAttemptAt,at);
  assert.equal(incidentStep(JSON.parse(JSON.stringify(state.criticalIncident)),bad,now+H/2).action,null);
  assert.equal(dailyHealthDigest([],state.healthDigest,now+H/2),null);
  let calls=0;
  const deps={critical:async()=>{calls++;return {ok:true}},system:async(_e,_t,_f,o)=>{assert.equal(o.silent,true);calls++;return true},now:()=>now+1000};
  const wrong=await deliverReserved(state,reserved,{...env,GITHUB_RUN_ATTEMPT:"2"},deps);
  assert.equal(wrong.sent,0); assert.equal(calls,0);
  const result=await deliverReserved(state,reserved,env,deps);
  assert.equal(result.sent,2);assert.equal(calls,2);
  assert.equal(result.state.criticalIncident.firstAckAt,new Date(now+1000).toISOString());
  assert.equal(result.state.healthDigest.day,"2026-12-01");
  assert.equal(result.state.deliveryReservation,undefined);
  assert.equal((await deliverReserved(result.state,reserved,env,deps)).sent,0);
});
test("activation disabled, dry run, wrong branch and missing reservation never send",async()=>{
  const init=incidentStep(null,bad,now);
  const {state,plan}=reserveDelivery({criticalIncident:init.incident},{critical:{action:"opened",text:"test"}},deliveryRunKey(env),now);
  let calls=0;const deps={critical:async()=>{calls++;return {ok:true}}};
  for(const e of [{...env,GOFN_CRITICAL_ALERTS_ENABLED:"false"},{...env,DRY_RUN:"true"},{...env,GITHUB_REF:"refs/heads/test"}]) assert.equal((await deliverReserved(state,plan,e,deps)).sent,0);
  assert.equal((await deliverReserved({criticalIncident:init.incident},plan,env,deps)).sent,0);
  assert.equal(calls,0);
});

test("content digest accepts delayed schedule publication only with matching stage ledgers", () => {
  const f = fixtures();
  f[0].worldSnapshotUpdated = at;
  f[4].updated = new Date(now + 5 * 60000).toISOString();
  const audit = { worldSnapshotUpdated: at, publishedWorldUpdated: f[4].updated };
  const observed = now + 6 * 60000;
  assert.deepEqual(contentSummary(...f, observed, audit), { parserErrors: 3, bannerReview: 2 });
  assert.equal(contentSummary(...f, observed), null);
  assert.equal(contentSummary(...f, observed, { ...audit, publishedWorldUpdated: at }), null);
});
