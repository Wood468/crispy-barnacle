// Pictures with no permission to publish: private to the owner, discard only, never published.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../src/worker.js";
import { buildHeldQueue, heldTally, matchingRepost } from "../scripts/g47ix-publish.mjs";
import { applyDecisions } from "../scripts/g47ix-apply.mjs";
import { canPublishInfographic, publicReviewId } from "../scripts/infographic-publication.mjs";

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

function env() {
  const objects = {
    "private/infographic-review/held/queue.json": JSON.stringify({ items: [{ id: "ig:x", held: true, picture: name }] }),
    ["private/infographic-review/held/pictures/" + name]: "bytes"
  };
  const statement = { bind() { return this; }, async run() { return { meta: { changes: 1 } }; }, async first() { return { n: 0 }; }, async all() { return { results: [] }; } };
  return {
    SYNC_PIN: "right-pin", DB: { prepare: () => statement, async batch() { return []; } },
    MEDIA: { async get(key) { const v = objects[key]; return v === undefined ? null : { body: v, async json() { return JSON.parse(v); } }; } },
    ASSETS: { async fetch() { return new Response("Not found", { status: 404 }); } }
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

test("the review screen offers Discard only for a held picture and says why", () => {
  const src = readFileSync(new URL("../public/review.js", import.meta.url), "utf8");
  const card = src.slice(src.indexOf("function heldCard"), src.indexOf("function showPictures"));
  assert.match(card, /cannot be published/);
  assert.match(card, /data-ig-no/);
  assert.doesNotMatch(card, /data-ig-(ok|pick|add|ov|boss|season)/);
});
