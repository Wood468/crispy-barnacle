// Pictures with no permission to publish: private to the owner, who may link or discard them. Never published.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { buildHeldQueue, heldTally, matchingRepost } from "../scripts/g47ix-publish.mjs";
import { applyDecisions } from "../scripts/g47ix-apply.mjs";
import { canPublishInfographic, publicReviewId } from "../scripts/infographic-publication.mjs";
import { makeDB } from "./helpers.mjs";

const name = "a".repeat(64) + ".png";
const held = (n, more = {}) => ({ id: "discord:" + n, source: "discord", title: "Synthetic " + n, reviewStatus: "needs_review", decision: "pending", privatePicture: name, ...more });
const permitted = { creator: "Synthetic artist", publicationRights: "public", publicationEvidence: "https://example.test/permission" };

test("the private list holds only waiting, undiscarded, unpublishable pictures, under public ids", () => {
  const q = buildHeldQueue({ candidates: [
    held(1, { ocrText: "text", url: "https://discord.com/channels/1/2/3" }),
    held(2, { decision: "rejected" }), held(3, { reviewStatus: "repost" }), held(4, permitted), held(5, { privatePicture: undefined })
  ] });
  assert.deepEqual(q.items.map(i => i.id), [publicReviewId("discord:1")]);
  assert.equal(q.items[0].held, true);
  assert.equal(q.items[0].picture, name);
  assert.doesNotMatch(JSON.stringify(q), /discord\.com|discord:\d/);
});

test("the public tally is counts only", () => {
  const publishedAt = "2026-12-10T00:00:00Z";
  const tally = heldTally({ candidates: [
    held(1, { publishedAt }), held(2, { publishedAt, reviewStatus: "repost" }), held(3, { publishedAt, decision: "rejected" }),
    held(4, { publishedAt, privatePicture: undefined }), held(5, { publishedAt, ...permitted }), held(6, { publishedAt: "2026-10-01T00:00:00Z" })
  ] }, Date.parse("2026-12-11T00:00:00Z"));
  assert.deepEqual(tally, { waiting: 1, repeat: 1, discarded: 1, unread: 1, other: 0 });
});

test("a held picture can be discarded but never approved, or set as the week or month picture", () => {
  for (const status of ["approved", "week", "month", "unlinked"]) {
    const reg = { candidates: [held(1)] }, info = { events: {} };
    const out = applyDecisions(reg, info, [{ id: publicReviewId("discord:1"), status, eventId: "e1", eventTitle: "Event" }]);
    assert.equal(out.skipped.length, 1, status);
    assert.deepEqual(info.events, {}, status);
    assert.equal(reg.candidates[0].reviewStatus, "needs_review", status);
  }
  const reg = { candidates: [held(1)] };
  applyDecisions(reg, { events: {} }, [{ id: publicReviewId("discord:1"), status: "rejected" }]);
  assert.equal(reg.candidates[0].decision, "rejected");
  assert.deepEqual(buildHeldQueue(reg).items, []);
});

test("an unpermitted picture without a private copy yet cannot be set as the week picture", () => {
  const reg = { candidates: [held(1, { privatePicture: undefined })] };
  const out = applyDecisions(reg, { events: {} }, [{ id: publicReviewId("discord:1"), status: "week" }], undefined, undefined, undefined, canPublishInfographic);
  assert.equal(out.skipped.length, 1);
  assert.equal(reg.candidates[0].reviewStatus, "needs_review");
});

test("a held repeat is listed once and never blocks a permitted copy", () => {
  const first = held(1, { contentHash: "h" });
  assert.equal(matchingRepost({ id: "discord:2", contentHash: "h" }, [first]), first);
  assert.equal(matchingRepost({ id: "discord:2", contentHash: "h", ...permitted }, [first]), null);
});

const objects = () => ({
  "private/infographic-review/held/queue.json": JSON.stringify({ items: [{ id: "ig:x", held: true, picture: name, title: "Synthetic title" }] }),
  ["private/infographic-review/held/pictures/" + name]: "bytes"
});
function env(store = objects()) {
  return {
    SYNC_PIN: "right-pin", DB: makeDB(),
    MEDIA: {
      async get(key) { const v = store[key]; return v === undefined ? null : { body: v, async json() { return JSON.parse(v); } }; },
      async put(key, value) { store[key] = value; },
      async delete(key) { delete store[key]; },
      async list({ prefix }) { return { objects: Object.keys(store).filter(k => k.startsWith(prefix)).map(key => ({ key })) }; }
    },
    ASSETS: { async fetch(req) { return new URL(req.url).pathname === "/season.json" ? new Response(JSON.stringify({ items: [{ id: "season:x", label: "Season" }] })) : new Response("Not found", { status: 404 }); } }
  };
}
const get = (path, headers = {}) => worker.fetch(new Request("https://pogo.michaelpuff.com" + path, { headers }), env(), { waitUntil() {} });

test("only the owner PIN reads the private list and pictures", async () => {
  for (const path of ["/api/ig-held", "/api/ig-held?picture=" + name]) {
    for (const headers of [{}, { cookie: "gofn_s=" + "b".repeat(64) }, { "x-pin": "wrong" }]) {
      const res = await get(path, headers);
      assert.equal(res.status, 401, path);
      assert.doesNotMatch(await res.text(), /ig:x|bytes/);
    }
    const ok = await get(path, { "x-pin": "right-pin" });
    assert.equal(ok.status, 200, path);
    assert.equal(ok.headers.get("cache-control"), "private, no-store");
  }
  assert.equal(await (await get("/api/ig-held?picture=" + name, { "x-pin": "right-pin" })).text(), "bytes");
  assert.equal((await get("/api/ig-held?picture=..%2Fqueue.json", { "x-pin": "right-pin" })).status, 404);
  for (const path of ["/private/infographic-review/held/queue.json", "/infographics/%2e%2e/private/infographic-review/held/queue.json"]) {
    assert.equal((await get(path)).status, 404, path);
  }
});

const call = (e, path, { method = "GET", headers = {}, body } = {}) => worker.fetch(new Request("https://pogo.michaelpuff.com" + path,
  { method, headers: { "content-type": "application/json", ...headers }, body: body && JSON.stringify(body) }), e, { waitUntil() {} });
const owner = { "x-pin": "right-pin" };
const link = (e, body, headers = owner) => call(e, "/api/ig-held", { method: "POST", headers, body: { id: "ig:x", status: "approved", ...body } });
const linked = async e => (await (await call(e, "/api/ig-held", { headers: owner })).json()).linked;

async function memberCookie(e) {
  const code = (await (await call(e, "/api/auth/invite", { method: "POST", headers: owner, body: {} })).json()).code;
  const res = await call(e, "/api/auth/register", { method: "POST", body: { invite: code, email: "member@example.test", password: "a long password" } });
  assert.equal(res.status, 200);
  return res.headers.get("set-cookie").split(";")[0];
}

test("anonymous visitors and invited members cannot make, read or remove a private link", async () => {
  const store = objects(), e = env(store), cookie = await memberCookie(e);
  await link(e, { eventId: "cur:e1", eventTitle: "Synthetic event" });
  const before = JSON.stringify(store);
  for (const headers of [{}, { cookie }, { "x-pin": "wrong" }]) {
    for (const res of [await call(e, "/api/ig-held", { headers }), await link(e, { eventId: "cur:e2" }, headers),
      await link(e, { status: "unlinked" }, headers), await call(e, "/api/ig-held?picture=" + name, { headers })]) {
      assert.equal(res.status, 401);
      assert.doesNotMatch(await res.text(), /Synthetic|cur:e1|bytes/);
    }
    const open = await (await call(e, "/api/ig-decisions", { headers })).text();
    assert.doesNotMatch(open, /Synthetic|cur:e1|ig:x/, "a private link never reaches the public decision list");
  }
  assert.equal(JSON.stringify(store), before);
});

test("the owner links a held picture to an event, boss, season, week or month, and unlinks it", async () => {
  const store = objects(), e = env(store);
  const boss = { type: "raid-boss", pokemonId: "150", formId: null, battleMode: "normal" };
  const res = await link(e, { eventId: "cur:e1", eventTitle: "Synthetic event", targets: [boss, { type: "season", seasonId: "season:x" }] });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  let [row] = await linked(e);
  assert.deepEqual([row.eventId, row.picture, row.title, row.targets.map(t => t.type)], ["cur:e1", name, "Synthetic title", ["event", "raid-boss", "season"]]);
  assert.deepEqual(Object.keys(store).filter(k => !k.startsWith("private/")), []);
  assert.equal((await e.DB.prepare("SELECT name FROM sqlite_master WHERE name = 'ig_decisions'").first()), null);
  /* The link outlives the waiting list. */
  delete store["private/infographic-review/held/queue.json"];
  assert.equal((await link(e, { status: "week" })).status, 200);
  [row] = await linked(e);
  assert.deepEqual([row.status, row.eventId, row.targets], ["week", "", []]);
  assert.equal((await link(e, { status: "unlinked" })).status, 200);
  assert.deepEqual(await linked(e), []);
});

test("a private link is only made for a held picture, with a real target", async () => {
  const e = env();
  assert.equal((await link(e, { id: "ig:other", eventId: "cur:e1" })).status, 404);
  assert.equal((await link(e, { status: "rejected" })).status, 400);
  assert.equal((await link(e, {})).status, 400);
  assert.equal((await link(e, { targets: [{ type: "season", seasonId: "season:none" }] })).status, 400);
  assert.deepEqual(await linked(e), []);
});

test("the review screen offers a held picture the link choices, saved privately, and says who sees them", () => {
  const src = readFileSync(new URL("../public/review.js", import.meta.url), "utf8");
  const card = src.slice(src.indexOf("function heldCard"), src.indexOf("function fillPictures"));
  assert.match(card, /never published/);
  assert.match(card, /only you will see it/);
  for (const control of ["data-ig-pick", "data-ig-add", "data-ig-ov", "bossControls", "seasonControls", "data-ig-no"]) assert.match(card, new RegExp(control));
  assert.match(src, /if \(it\.held && status !== 'rejected'\) return sendPrivate/);
  assert.doesNotMatch(src.slice(src.indexOf("function sendPrivate"), src.indexOf("function setLinks")), /ig-decisions|localStorage/);
});
