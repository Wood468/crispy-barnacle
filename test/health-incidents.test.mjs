import test from "node:test";
import assert from "node:assert/strict";
import { trackParity, observeImporter, incidentStep, recordIncidentAttempt, incidentMessage, dailyHealthDigest, recordDigestAttempt, melbourneDay, routineHealthReminders } from "../scripts/health-incidents.mjs";
import { liveEventParity, publishedEventParity, EVENT_DATA_PATHS } from "../scripts/health-event-parity.mjs";
const H = 3600000, now = Date.parse("2026-12-01T06:00:00Z");
const bad = observeImporter({state:"failing",lastRunFailed:true},"match");
const good = observeImporter({state:"fresh"},"match");
const unknown = observeImporter({state:"fresh"},"unknown");

test("fresh job alone cannot resolve, failed/stale importer or live snapshot opens incident", () => {
  assert.equal(bad.state,"bad");
  assert.equal(good.state,"good");
  assert.equal(unknown.state,"unknown");
  assert.equal(observeImporter(null,"match").state,"unknown");
  assert.equal(observeImporter({state:"fresh"},"stale").reason,"live-data-stale");
  assert.equal(observeImporter({state:"fresh"},"mismatch").reason,"live-data-mismatch");
});

test("incident survives restart, retries rejected delivery, escalates at two hours and reminds six hours later", () => {
  let step=incidentStep(null,bad,now);
  assert.equal(step.action,"opened");
  let state=recordIncidentAttempt(step.incident,step.action,false,now);
  assert.equal(state.firstAckAt,null);
  assert.equal(incidentStep(state,bad,now+H/2).action,null);
  step=incidentStep(JSON.parse(JSON.stringify(state)),bad,now+H);
  assert.equal(step.action,"opened");
  state=recordIncidentAttempt(step.incident,step.action,true,now+H);
  assert.equal(incidentStep(state,bad,now+H*1.5).action,null);
  step=incidentStep(state,bad,now+2*H);
  assert.equal(step.action,"escalated");
  state=recordIncidentAttempt(step.incident,step.action,true,now+2*H);
  assert.equal(incidentStep(state,bad,now+7*H).action,null);
  assert.equal(incidentStep(state,bad,now+8*H).action,"reminder");
  assert.match(incidentMessage(state,"escalated",null),/ESCALATED/);
});

test("unknown never resolves, failed resolution persists, renewed failure retains incident identity", () => {
  const initial=incidentStep(null,bad,now);
  let state=recordIncidentAttempt(initial.incident,"opened",true,now);
  assert.equal(incidentStep(state,unknown,now+2*H).action,null);
  let step=incidentStep(state,good,now+2*H);
  assert.equal(step.action,"resolved");
  state=recordIncidentAttempt(step.incident,"resolved",false,now+2*H);
  assert.equal(incidentStep(state,unknown,now+3*H).incident.recovering,true);
  assert.equal(incidentStep(state,bad,now+3*H).incident.firstSeen,initial.incident.firstSeen);
  step=incidentStep(state,good,now+3*H);
  assert.equal(step.action,"resolved");
  assert.equal(recordIncidentAttempt(step.incident,"resolved",true,now+3*H),null);
  assert.equal(incidentStep(initial.incident,good,now+H).incident,null,"shadow-only incident has not notified anyone");
});

test("daily digest uses Melbourne date, ack only, bounded retry and one summary", () => {
  const rows=[{name:"Event importer",state:"stale"},{name:"Store",state:"fresh"}];
  const before=Date.parse("2026-12-01T12:59:00Z"), after=before+60000;
  assert.notEqual(melbourneDay(before),melbourneDay(after));
  const d=dailyHealthDigest(rows,null,before);
  assert.match(d.text,/2 checks; 1 need attention/);
  let state=recordDigestAttempt(null,d,false,before);
  assert.equal(state.day,null);
  assert.equal(dailyHealthDigest(rows,state,after),null);
  const next=dailyHealthDigest(rows,state,before+H);
  state=recordDigestAttempt(state,next,true,before+H);
  assert.equal(dailyHealthDigest(rows,state,before+2*H),null);
  assert.ok(dailyHealthDigest(rows,state,before+25*H));
});

test("live parity verifies all four actual JSON payloads and does not mistake shell parity for data freshness", async () => {
  const files=Object.fromEntries(EVENT_DATA_PATHS.map(p=>[p,JSON.stringify({updated:new Date(now-3*H).toISOString(),file:p})]));
  const seen=[];
  const readLocal=async p=>Buffer.from(files[p]);
  const fetchImpl=async url=>{const path=new URL(url).pathname.slice(1);seen.push(path);return new Response(files[path]);};
  assert.equal(await liveEventParity({readLocal,fetchImpl,now}),"match");
  assert.deepEqual(seen.sort(),[...EVENT_DATA_PATHS].sort());
  const mismatch=async url=>new Response(url.includes("event-artwork")?"different":files[new URL(url).pathname.slice(1)]);
  assert.equal(await liveEventParity({readLocal,fetchImpl:mismatch,now}),"mismatch");
  assert.equal(await liveEventParity({readLocal,fetchImpl:async()=>new Response("",{status:503}),now}),"unknown");
  assert.equal(await liveEventParity({readLocal,fetchImpl,now:now+2*H}),"stale");
  const newLocal=async p=>Buffer.from(JSON.stringify({updated:new Date(now-1000).toISOString(),file:p}));
  assert.equal(await liveEventParity({readLocal:newLocal,fetchImpl:mismatch,now}),"mismatch");
});

test("parity grace persists across repeated new source publications and unavailable probes", () => {
  let tracked=trackParity(null,"mismatch",now);
  assert.equal(tracked.state,"unknown");
  tracked=trackParity(tracked.since,"mismatch",now+H);
  assert.equal(tracked.state,"unknown");
  tracked=trackParity(tracked.since,"mismatch",now+2*H);
  assert.equal(tracked.state,"mismatch");
  assert.equal(observeImporter({state:"fresh"},tracked.state).state,"bad");
  assert.equal(trackParity(tracked.since,"unknown",now+3*H).state,"unavailable");
  assert.equal(observeImporter(null,"unavailable").state,"bad");
  assert.deepEqual(trackParity(tracked.since,"match",now+3*H),{state:"match",since:null});
});

test("health compares against the Cloudflare build target for a stamp-only checkout", async () => {
  const checkout = "a".repeat(40), built = "b".repeat(40);
  const files = Object.fromEntries(EVENT_DATA_PATHS.map(path =>
    [path, JSON.stringify({ updated: new Date(now - H).toISOString(), path })]));
  const reads = [];
  const actual = await publishedEventParity({
    readHead: () => checkout,
    resolveSha: async ({ sha }) => { assert.equal(sha, checkout); return { sha: built }; },
    readerForCommit: sha => {
      assert.equal(sha, built);
      return path => { reads.push(path); return Buffer.from(files[path.replace(/^public\//, "")]); };
    },
    verify: ({ readLocal }) => liveEventParity({
      readLocal, now, fetchImpl: async url => new Response(files[new URL(url).pathname.slice(1)])
    })
  });
  assert.equal(actual, "match");
  assert.deepEqual(reads.sort(), EVENT_DATA_PATHS.map(path => "public/" + path).sort());
  assert.equal(await publishedEventParity({ readHead: () => checkout, resolveSha: async () => { throw new Error(); } }), "unknown");
});

test("routine reminder consolidation requires an acknowledged digest for the Melbourne day and is reversible", () => {
  const rows = [{ id: "event-importer.yml" }, { id: "source-watch.yml" }, { id: "store-watch.yml" }];
  const digest = { day: melbourneDay(now) };
  assert.deepEqual(routineHealthReminders(rows, digest, true, now), [rows[0]]);
  assert.deepEqual(routineHealthReminders(rows, digest, false, now), rows);
  assert.deepEqual(routineHealthReminders(rows, digest, true, now + 24 * H), rows);
  assert.deepEqual(routineHealthReminders(rows, { day: null }, true, now), rows);
});
