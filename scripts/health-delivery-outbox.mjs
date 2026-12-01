// New critical and digest delivery reservations are committed before sending.
// A crash after provider acceptance can still cause a delayed retry: Telegram
// has no sendMessage idempotency key. Never claim exactly-once delivery.
import { readFile, writeFile, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { recordIncidentAttempt, recordDigestAttempt } from "./health-incidents.mjs";
import { sendCritical, sendSystem } from "./telegram-health-delivery.mjs";
export function deliveryRunKey(env) {
  const id=String(env.GITHUB_RUN_ID||""), attempt=String(env.GITHUB_RUN_ATTEMPT||"");
  return /^[1-9][0-9]*$/.test(id) && /^[1-9][0-9]*$/.test(attempt) &&
    env.GITHUB_REF==="refs/heads/main" ? id+":"+attempt : null;
}
export function reserveDelivery(state, plan, key, now) {
  if (!key || (!plan.critical && !plan.digest)) return {state,plan:null};
  const reservation={key,critical:plan.critical?.action||null,incidentId:plan.critical?state.criticalIncident.firstSeen:null,digest:plan.digest?.day||null};
  const next={...state,deliveryReservation:reservation};
  if (plan.critical) next.criticalIncident=recordIncidentAttempt(state.criticalIncident,plan.critical.action,false,now);
  if (plan.digest) next.healthDigest=recordDigestAttempt(state.healthDigest,plan.digest,false,now);
  return {state:next,plan:{...plan,reservation}};
}
export async function deliverReserved(state,plan,env,{critical=sendCritical,system=sendSystem,now=Date.now}={}) {
  const expected=state.deliveryReservation,key=deliveryRunKey(env);
  if (!key || !expected || expected.key!==key || JSON.stringify(expected)!==JSON.stringify(plan?.reservation) || env.DRY_RUN==="true")
    return {state,sent:0};
  let next={...state},sent=0;
  if (plan.critical && expected.critical===plan.critical.action && expected.incidentId===state.criticalIncident?.firstSeen &&
      env.GOFN_CRITICAL_ALERTS_ENABLED==="true") {
    const result=await critical(env,plan.critical.text);
    next.criticalIncident=recordIncidentAttempt(state.criticalIncident,expected.critical,result.ok===true,now());
    sent++;
  }
  if (plan.digest && expected.digest===plan.digest.day && env.GOFN_HEALTH_DIGEST_ENABLED==="true") {
    const ok=await system(env,plan.digest.text,globalThis.fetch,{silent:true});
    next.healthDigest=recordDigestAttempt(state.healthDigest,plan.digest,ok===true,now());
    sent++;
  }
  delete next.deliveryReservation;
  return {state:next,sent};
}
async function main() {
  const path=process.env.GOFN_HEALTH_PLAN_PATH;
  if (!path) return;
  let plan;
  try { plan=JSON.parse(await readFile(path,"utf8")); }
  catch(e) { if(e.code==="ENOENT") return; throw new Error("Health delivery plan unreadable"); }
  await unlink(path); // consume before any send; re-invocation cannot replay
  const state=JSON.parse(await readFile("data/health-state.json","utf8"));
  const result=await deliverReserved(state,plan,process.env);
  if(result.state!==state) await writeFile("data/health-state.json",JSON.stringify(result.state,null,1)+"\n");
  console.log("Reserved health delivery attempts: "+result.sent);
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(()=>{console.error("Reserved health delivery incomplete; inspect before repeating.");process.exitCode=1;});
