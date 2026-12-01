import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { criticalDestination, sendCritical, sendSystem, CRITICAL_TEST_TEXT } from "../scripts/telegram-health-delivery.mjs";
import { judge, alerts, saveAlerted } from "../scripts/health.mjs";

const env = { TELEGRAM_BOT_TOKEN: "fake", TELEGRAM_CHAT_ID: "42", TELEGRAM_GROUP_ID: "-100123", TELEGRAM_TOPIC_CRITICAL: "17", TELEGRAM_TOPIC_SYSTEM: "9", QUIET_SYSTEM: "off" };
const message = { ok: true, result: { chat: { id: -100123, type: "supergroup" }, message_thread_id: 17, message_id: 123 } };
const response = (data, ok = true) => ({ ok, json: async () => data });

test("critical route rejects unset, malformed, general or unsafe numeric destination without any request", async () => {
  for (const change of [
    { TELEGRAM_GROUP_ID: "" }, { TELEGRAM_GROUP_ID: "42" }, { TELEGRAM_GROUP_ID: "-100999999999999999999" },
    { TELEGRAM_TOPIC_CRITICAL: "" }, { TELEGRAM_TOPIC_CRITICAL: "1" }, { TELEGRAM_TOPIC_CRITICAL: "0" },
    { TELEGRAM_TOPIC_CRITICAL: "abc" }, { TELEGRAM_TOPIC_CRITICAL: "1e2" }, { TELEGRAM_TOPIC_CRITICAL: "9007199254740992" },
    { TELEGRAM_BOT_TOKEN: "" }
  ]) {
    let calls = 0;
    const result = await sendCritical({ ...env, ...change }, CRITICAL_TEST_TEXT, async () => { calls++; return response(message); });
    assert.equal(result.ok, false);
    assert.equal(calls, 0);
  }
  assert.deepEqual(criticalDestination(env), { chat: "-100123", thread: 17 });
});

test("critical transport sends exactly once to configured topic with audible labelled test", async () => {
  const seen = [];
  const result = await sendCritical(env, CRITICAL_TEST_TEXT, async (url, opts) => {
    seen.push({ url, body: JSON.parse(opts.body), redirect: opts.redirect });
    return response(message);
  });
  assert.equal(result.ok, true);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].body, { chat_id: "-100123", message_thread_id: 17, text: CRITICAL_TEST_TEXT, disable_web_page_preview: true, disable_notification: false });
  assert.equal(seen[0].redirect, "error");
});

test("critical acknowledgement rejects HTTP, body, wrong chat/thread, malformed data and transport failures without retry", async () => {
  for (const f of [
    async () => response(message, false),
    async () => response({ ok: false }),
    async () => response({ ok: "true" }),
    async () => ({ ok: true, json: async () => { throw Error("malformed"); } }),
    async () => response({ ok: true }),
    async () => response({ ...message, result: { ...message.result, message_thread_id: 9 } }),
    async () => response({ ...message, result: { ...message.result, chat: { id: -100999, type: "supergroup" } } }),
    async () => response({ ...message, result: { ...message.result, message_id: 0 } }),
    async () => { throw Error("network"); }
  ]) {
    let calls = 0;
    assert.equal((await sendCritical(env, CRITICAL_TEST_TEXT, async (...args) => { calls++; return f(...args); })).ok, false);
    assert.equal(calls, 1);
  }
});

test("existing System topic stays unchanged; acknowledgement requires HTTP and JSON ok", async () => {
  let body;
  assert.equal(await sendSystem(env, "notice", async (url, opts) => { body = JSON.parse(opts.body); return response({ ok: true }); }), true);
  assert.equal(body.chat_id, "-100123");
  assert.equal(body.message_thread_id, 9);
  assert.equal(await sendSystem(env, "notice", async () => response({ ok: false })), false);
  assert.equal(await sendSystem(env, "notice", async () => ({ ok: true, json: async () => { throw Error("invalid"); } })), false);
  assert.equal(await sendSystem(env, "notice", async () => response({ ok: true }, false)), false);
  assert.equal(await sendSystem(env, "notice", async () => { throw Error("network"); }), false);
  let calls = 0;
  assert.equal(await sendSystem({}, "notice", async () => { calls++; }), false);
  assert.equal(calls, 0);
});

test("recent importer failure opens incident immediately and cannot announce recovery", () => {
  const now = Date.parse("2026-12-01T06:20:00Z");
  const job = { id: "event-importer.yml", name: "Importer", everyH: 1 };
  const row = judge(job, { lastSuccess: "2026-12-01T06:00:00Z", lastConclusion: "failure" }, now);
  assert.equal(row.state, "failing");
  assert.equal(alerts([row], {}, now).warn.length, 1);
  assert.equal(alerts([row], { alerted: [job.id] }, now).recovered.length, 0);
  assert.deepEqual(saveAlerted([job.id], new Set([job.id]), new Set()), []);
  assert.deepEqual(saveAlerted([], new Set(), new Set([job.id])), [job.id]);
});

test("rerunning the manual Critical Telegram job cannot send the test again", () => {
  const script = fileURLToPath(new URL("../scripts/critical-telegram-test.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script], {
    env: { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main", GITHUB_RUN_ATTEMPT: "2" },
    encoding: "utf8"
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires the first attempt/);
});
