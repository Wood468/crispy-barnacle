#!/usr/bin/env node
// Checks that the background jobs behind the app are still running, writes public/health.json for the app's
// "Sources and freshness" panel, and tells you on Telegram when a job has gone quiet or is failing (once when it starts, then at most once a day until it recovers).
// Needs GITHUB_TOKEN and GITHUB_REPOSITORY (set by the workflow). Telegram is optional: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID.
import { readFile, writeFile } from "node:fs/promises";
import { mediaDigest } from "./infographic-publication.mjs";
import { publicInfographicCaption } from "../src/infographic-privacy.js";
import { sendSystem } from "./telegram-health-delivery.mjs";
import { trackParity, observeImporter, incidentStep, incidentMessage, dailyHealthDigest, routineHealthReminders } from "./health-incidents.mjs";
import { publishedEventParity } from "./health-event-parity.mjs";
import { contentSummary } from "./health-content-digest.mjs";
import { reserveDelivery, deliveryRunKey } from "./health-delivery-outbox.mjs";
import { lastCompleteAt } from "../src/store-validate.js";
import { recoverStaleImporter, recoverStaleWatchers } from "./importer-recovery.mjs";

const HOUR = 36e5;
export const JOBS = [
  { id: "event-importer.yml", name: "Event importer", everyH: 1 },
  { id: "source-watch.yml", name: "Source feed watcher", everyH: 3 },
  { id: "location-discovery.yml", name: "Community location discovery", everyH: 6 },
  { id: "low-raids.yml", name: "1–3 star raid rotation", everyH: 84, staleAfterH: 156 },
  { id: "g47ix-infographics.yml", name: "Infographic check", everyH: 2 },
  { id: "store-watch.yml", name: "Store watcher", everyH: 1 },
  { id: "nudge.yml", name: "Daily nudge", everyH: 24 },
  { id: "best-by-type.yml", name: "Best-by-type rankings", everyH: 168 },
  { id: "discord_sync.yml", name: "Discord reader", everyH: 2 },
  { id: "data-report.yml", name: "Weekly data report", everyH: 168 },
];
const readJson = async (p, d) => { try { return JSON.parse(await readFile(p, "utf8")); } catch { return d; } };

// Build only for observable status changes. Workflow timestamps still land
// in GitHub on successful runs and ride the next production publication.
export function publicHealthStatusChanged(previous, next) {
  const status = report => (report.jobs || []).map(({ id, state, lastRunFailed }) =>
    [id, state, lastRunFailed === true]).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(status(previous)) !== JSON.stringify(status(next));
}

// runs: { lastSuccess: ISO|null, lastConclusion: string|null }. A job is "stale" after its explicit staleAfterH
// override or 2.5 times its usual gap (at least 3 hours of slack), and "failing" when its latest run failed.
export function judge(job, runs, now = Date.now()) {
  const ok = runs && runs.lastSuccess ? Date.parse(runs.lastSuccess) : NaN;
  const limit = (Number.isFinite(job.staleAfterH) && job.staleAfterH > 0 ? job.staleAfterH : Math.max(job.everyH * 2.5, job.everyH + 3)) * HOUR;
  let state = "fresh";
  if (!Number.isFinite(ok)) state = "never";
  else if (now - ok > limit) state = "stale";
  if (runs && runs.lastConclusion === "failure" && state === "fresh" && (job.id === "event-importer.yml" || now - ok > job.everyH * 1.5 * HOUR)) state = "failing";
  const row = { id: job.id, name: job.name, everyH: job.everyH, lastSuccess: Number.isFinite(ok) ? new Date(ok).toISOString() : null, state };
  // A job that keeps running but keeps failing also ends up "stale"; remember why, so the alert says "failing", not "gone quiet".
  if (runs && runs.lastConclusion === "failure" && state !== "fresh") row.lastRunFailed = true;
  return row;
}
// Which jobs to warn about now: newly bad (warn), still bad and last told at least remindH ago (remind), and recovered.
// prev.alertAt keeps when each bad job was last sent; an alerted job with no time on record is reminded straight away.
// Silent AI checks (AI_WATCH) have their own daily repeat in aiSilent, so they are left out here.
// A job with no good run on record whose latest run failed counts as failing too. A job whose row could not be read this run
// keeps its alerted state, so its "running again" message still comes later.
const isBad = r => r.state === "stale" || r.state === "failing" || (r.state === "never" && r.lastRunFailed);
export function alerts(rows, prev, now = Date.now(), remindH = 24) {
  const was = new Set((prev && prev.alerted) || []), at = (prev && prev.alertAt) || {}, seen = new Set(rows.map(r => r.id));
  const bad = rows.filter(r => isBad(r) && !AI_WATCH.includes(r.id));
  const remind = bad.filter(r => was.has(r.id) && !(now - Date.parse(at[r.id]) < remindH * HOUR));
  return { warn: bad.filter(r => !was.has(r.id)), remind, recovered: rows.filter(r => r.state === "fresh" && was.has(r.id)),
    alerted: rows.filter(isBad).map(r => r.id).concat([...was].filter(id => !seen.has(id))) };
}
// What to save as alerted: unsent warnings are dropped (retried next run), recoveries Telegram refused are kept (retried next run).
export const saveAlerted = (alerted, unsent, unrecovered) => alerted.filter(id => !unsent.has(id)).concat([...unrecovered]);
const failingNow = r => r.state === "failing" || r.lastRunFailed;
const lastGood = r => r.lastSuccess ? ". Last good run: " + r.lastSuccess.slice(0, 16).replace("T", " ") + " UTC." : ". It has no good run on record.";
export const warnText = r => "⚠️ " + r.name + " has " + (failingNow(r) ? "been failing" : "gone quiet") + lastGood(r);
export const remindText = r => "⚠️ Still " + (failingNow(r) ? "failing" : "quiet") + ": " + r.name + lastGood(r) + " I repeat this at most once a day.";

async function gh(path) {
  const r = await fetch("https://api.github.com/repos/" + process.env.GITHUB_REPOSITORY + path, { headers: { authorization: "Bearer " + process.env.GITHUB_TOKEN, accept: "application/vnd.github+json", "user-agent": "go-field-notes-health" } });
  if (!r.ok) throw new Error("GitHub " + r.status + " for " + path);
  return r.json();
}
async function runsFor(job) {
  const ok = await gh("/actions/workflows/" + job.id + "/runs?status=success&per_page=1");
  const last = await gh("/actions/workflows/" + job.id + "/runs?status=completed&per_page=1");
  return { lastSuccess: ok.workflow_runs && ok.workflow_runs[0] ? ok.workflow_runs[0].updated_at : null, lastConclusion: last.workflow_runs && last.workflow_runs[0] ? last.workflow_runs[0].conclusion : null };
}
// The Worker's own hourly cron (starting-soon pings, Discord forwarding, reminders) leaves a heartbeat; this reads it.
export function judgeWorker(hb, now = Date.now()) {
  const row = { id: "worker-cron", name: "Worker hourly jobs", everyH: 1 };
  const at = hb && hb.at ? Date.parse(hb.at) : NaN;
  if (!Number.isFinite(at)) return { ...row, lastSuccess: null, state: "never" };
  const failed = (hb.failed || []).length > 0, old = now - at > 3 * HOUR;
  return { ...row, lastSuccess: new Date(at).toISOString(), state: old ? "stale" : failed ? "failing" : "fresh", detail: failed ? "failing: " + hb.failed.join(", ") : (hb.discord ? "Discord forwarding: " + hb.discord : "") };
}
// The Store snapshot is now uploaded by the Melbourne reader, so a quiet reader leaves store-watch "green" but the data old:
// judge the age of the last complete, non-held observation (falls back to the published snapshot's `updated`; stale after 3 days).
export function judgeStoreSnapshot(updated, now = Date.now()) {
  return judge({ id: "store-snapshot-age", name: "Store snapshot age", everyH: 24, staleAfterH: 72 }, { lastSuccess: updated || null, lastConclusion: null }, now);
}
async function workerRow() {
  try { const r = await fetch("https://pogo.michaelpuff.com/api/worker-health"); return judgeWorker(r.ok ? (await r.json()).heartbeat : null); } catch { return null; }
}
// The scheduled AI checks end by leaving a dated marker (ai-hb-<name>-<time>); its date is when they last finished.
export const AI_TASKS = [
  { id: "ai-heartbeat-event-check", name: "AI event check", everyH: 168, staleAfterH: 216 },
  { id: "ai-heartbeat-pipeline", name: "AI picture matching", everyH: 24 },
  { id: "ai-heartbeat-shiny", name: "AI shiny and costume check", everyH: 96, staleAfterH: 120 },
];
// Newest heartbeat for a task. The AI tasks leave a marker named ai-hb-<name>-<YYYYMMDDHHMM> (UTC) each run, never moving or force-pushing anything.
// Scheduled sessions can push branches but not tags, so the marker is a branch (refs/heads/ai-hb-...); a tag with the same name still counts, and
// so does the old single moving tag. Markers older than two days are tidied away (the newest is kept), including stray ai-hb-* branches of any name.
export const hbTime = ref => { const m = /-(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(ref); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null; };
// refs: ["refs/heads/ai-hb-pipeline-202610170001", ...]. Newest stamp for the task, and the markers old enough to delete (the newest is always kept).
export function pickHeartbeat(name, refs, now = Date.now()) {
  const stamps = refs.map(ref => ({ ref, ms: hbTime(ref) })).filter(x => x.ms && x.ref.replace(/^refs\/(heads|tags)\//, "").startsWith("ai-hb-" + name + "-")).sort((a, b) => b.ms - a.ms);
  return { newest: stamps[0] ? stamps[0].ms : null, stale: stamps.slice(1).filter(x => x.ms < now - 2 * 864e5).map(x => x.ref) };
}
// Silent scheduled checks (event check: 9 days, shiny: 5 days) are repeated on Telegram at most once every 24 hours until they run again.
export const AI_WATCH = ["ai-heartbeat-event-check", "ai-heartbeat-shiny"];
export function aiSilent(rows, sent, now = Date.now(), gapH = 24) {
  const out = [], next = {};
  for (const r of rows) {
    if (!AI_WATCH.includes(r.id) || (r.state !== "stale" && r.state !== "never")) continue;
    const last = Date.parse((sent || {})[r.id]), due = !Number.isFinite(last) || now - last >= gapH * HOUR;
    next[r.id] = due ? new Date(now).toISOString() : sent[r.id];
    if (due) out.push(r.name + " has been silent for " + (r.lastSuccess ? Math.floor((now - Date.parse(r.lastSuccess)) / 864e5) + " days (last heartbeat " + r.lastSuccess.slice(0, 16).replace("T", " ") + " UTC)" : "as long as I can see (no heartbeat on record)"));
  }
  return { text: out.length ? "⚠️ Scheduled AI check silent:\n" + out.map(x => "• " + x).join("\n") + "\nCheck the Claude scheduled tasks. I repeat this at most once a day.\n\nhttps://pogo.michaelpuff.com" : null, sent: next };
}
async function dropRef(ref) {
  try { await fetch("https://api.github.com/repos/" + process.env.GITHUB_REPOSITORY + "/git/" + ref, { method: "DELETE", headers: { authorization: "Bearer " + process.env.GITHUB_TOKEN, accept: "application/vnd.github+json", "user-agent": "go-field-notes-health" } }); } catch {}
}
async function tagRow(t) {
  try {
    let at = null;
    try { const ref = await gh("/git/ref/tags/" + t.id); const tag = ref.object.type === "tag" ? await gh("/git/tags/" + ref.object.sha) : null; at = tag && tag.tagger ? Date.parse(tag.tagger.date) : null; } catch {}
    const name = t.id.replace(/^ai-heartbeat-/, "");
    const refs = [];
    for (const kind of ["tags", "heads"]) { try { for (const r of await gh("/git/matching-refs/" + kind + "/ai-hb-" + name + "-")) refs.push(r.ref); } catch {} }
    const pick = pickHeartbeat(name, refs);
    if (pick.newest && (!at || pick.newest > at)) at = pick.newest;
    for (const ref of pick.stale) await dropRef(ref);
    return judge(t, { lastSuccess: at ? new Date(at).toISOString() : null, lastConclusion: null });
  } catch { return judge(t, { lastSuccess: null, lastConclusion: null }); }
}
// Stray ai-hb-* branches that belong to no task (for example a test marker) are removed once they are two days old.
async function tidyStrays() {
  try {
    const known = AI_TASKS.map(t => "ai-hb-" + t.id.replace(/^ai-heartbeat-/, "") + "-");
    for (const r of await gh("/git/matching-refs/heads/ai-hb-")) {
      const n = r.ref.replace("refs/heads/", ""), ms = hbTime(r.ref);
      if (!known.some(k => n.startsWith(k)) && ms && ms < Date.now() - 2 * 864e5) await dropRef(r.ref);
    }
  } catch {}
}
// Pictures nobody could match to an event, for long enough that the AI matching has had its chance. Each is reported once.
export function newUnmatched(candidates, seen, now = Date.now(), waitH = 6) {
  const was = new Set(seen || []);
  const waiting = (candidates || []).filter(c => c && c.reviewStatus === "unmatched" && c.decision !== "rejected" && !c.eventMatch && !(c.aiMatch && c.aiMatch.length) && c.stagedPath
    && now - Date.parse(c.publishedAt || 0) > waitH * HOUR);
  return { fresh: waiting.filter(c => !was.has(c.id)), all: waiting.map(c => c.id) };
}
async function tg(text) {
  const ok = await sendSystem(process.env, text);
  if (!ok) console.log("System Telegram delivery not acknowledged.");
  return ok;
}
async function main() {
  const rows = [];
  for (const job of JOBS) { try { rows.push(judge(job, await runsFor(job))); } catch (e) { console.log(job.id + ": " + e.message); } }
  const wr = await workerRow(); if (wr) rows.push(wr);
  rows.push(judgeStoreSnapshot(lastCompleteAt(await readJson("data/store-state.json", null)) || (await readJson("public/store-current-snapshot.json", {})).updated));
  for (const t of AI_TASKS) rows.push(await tagRow(t));
  await tidyStrays();
  if (!rows.length) throw new Error("Could not read any job");
  // The health workflow remains an alerting job, but may recover this one
  // allowlisted release-critical importer after a long quiet period. A queued,
  // running or recently attempted import prevents another dispatch.
  try {
    const recovery = await recoverStaleImporter(rows.find(row => row.id === "event-importer.yml"));
    if (recovery.reason !== "not-stale") console.log("Importer recovery: " + recovery.status + " (" + recovery.reason + ")");
  } catch (error) {
    // A transient GitHub API failure must not hide the health report or
    // suppress the stale-job notification already sent by this script.
    console.log("Importer recovery unavailable: " + (error && error.name || "unknown error"));
  }
  if (process.env.DRY_RUN !== "true") {
    for (const result of await recoverStaleWatchers(rows)) {
      if (result.reason !== "not-stale") console.log(result.id + " recovery: " + result.status + " (" + result.reason + ")");
    }
  }

  const prev = await readJson("data/health-state.json", { alerted: [] });
  const a = alerts(rows, prev), alertAt = {}, unsent = new Set(), unrecovered = new Set();
  for (const id of a.alerted) if (prev.alertAt && prev.alertAt[id]) alertAt[id] = prev.alertAt[id];
  for (const r of a.warn) { if (await tg(warnText(r) + "\n\nhttps://pogo.michaelpuff.com")) alertAt[r.id] = new Date().toISOString(); else unsent.add(r.id); }
  const reminders = routineHealthReminders(a.remind, prev.healthDigest, process.env.GOFN_HEALTH_DIGEST_ENABLED === "true");
  for (const r of reminders) if (await tg(remindText(r) + "\n\nhttps://pogo.michaelpuff.com")) alertAt[r.id] = new Date().toISOString();
  for (const r of a.recovered) if (!(await tg("✅ " + r.name + " is running again."))) unrecovered.add(r.id);
  const reg = process.env.REGISTRY_FILE ? await readJson(process.env.REGISTRY_FILE, null) : null;
  const safeId = id => /^ig:[a-f0-9]{64}$/.test(id) ? id : "ig:" + mediaDigest(id);
  const seen = (prev.unmatched || []).map(safeId);
  const registry = reg?.candidates?.map(c => ({...c,id:safeId(c.id)}));
  const un = registry ? newUnmatched(registry, seen) : {all:seen,fresh:[]};
  if (un.fresh.length) await tg("📌 " + un.fresh.length + " infographic" + (un.fresh.length > 1 ? "s match" : " matches") + " no event in the app: " + un.fresh.slice(0, 5).map(c => (publicInfographicCaption(c.title) || "Untitled image").slice(0, 60)).join("; ") + ".\nThe event may be missing from the app data.\n\nhttps://pogo.michaelpuff.com");
  const ai = aiSilent(rows, prev.aiAlertAt);
  if (ai.text) { if (process.env.DRY_RUN === "true") console.log("DRY_RUN would send:\n" + ai.text); else await tg(ai.text); }
  // Shadow tracking is always on. Enable delivery after the manual test and owner receipt.
  const importer = rows.find(r => r.id === "event-importer.yml");
  const parity = await publishedEventParity();
  const observedAt = Date.now();
  const trackedParity = trackParity(prev.parityProblemSince, parity, observedAt);
  const planned = incidentStep(prev.criticalIncident, observeImporter(importer, trackedParity.state), observedAt);
  const content = contentSummary(await readJson("data/importer-report.json", null),
    await readJson("public/event-details.json", null), await readJson("public/event-artwork.json", null),
    await readJson("public/data.json", null), await readJson("public/world-events.json", null), observedAt,
    await readJson("data/schedule-audit.json", null));
  const digest = dailyHealthDigest(rows, prev.healthDigest, observedAt, content);
  const plan = {};
  if (process.env.GOFN_HEALTH_PLAN_PATH && process.env.DRY_RUN !== "true") {
    if (planned.action && process.env.GOFN_CRITICAL_ALERTS_ENABLED === "true")
      plan.critical = { action: planned.action, text: incidentMessage(planned.incident, planned.action, importer?.lastSuccess) };
    if (digest && process.env.GOFN_HEALTH_DIGEST_ENABLED === "true") plan.digest = digest;
  }
  const nextState = { alerted: saveAlerted(a.alerted, unsent, unrecovered), alertAt, unmatched: un.all, aiAlertAt: ai.sent,
    criticalIncident: planned.incident, healthDigest: prev.healthDigest || null, parityProblemSince: trackedParity.since };
  const reserved = reserveDelivery(nextState, plan, deliveryRunKey(process.env), observedAt);
  if (reserved.plan) await writeFile(process.env.GOFN_HEALTH_PLAN_PATH, JSON.stringify(reserved.plan), { mode: 0o600, flag: "wx" });
  console.log("Live event data parity: " + parity);
  await writeFile("data/health-state.json", JSON.stringify(reserved.state, null, 1) + "\n");
  const old = await readJson("public/health.json", {});
  const same = JSON.stringify(old.jobs || []) === JSON.stringify(rows);
  const ageH = old.updated ? (Date.now() - Date.parse(old.updated)) / HOUR : 99;
  if (!same || ageH > 20) await writeFile("public/health.json", JSON.stringify({ updated: new Date().toISOString(), jobs: rows }, null, 1) + "\n");
  console.log(rows.map(r => r.name + ": " + r.state).join("\n"));
}
if (import.meta.url === "file://" + process.argv[1]) main().catch(e => { console.error(e.message); process.exit(1); });
