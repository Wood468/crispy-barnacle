import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

// Review of the What's New gate: a catalogue request that never answers must still let the registry settle, or the
// gate on the dashboard (GODASH.catalogueSynced) stays shut and the seen-events list is never saved.
test("a never-answering /events-v1.json request times out after 8 s and the registry settles on the stored snapshot", async () => {
  const timers = [], events = [], asked = [];
  const ctx = {
    console, Date, JSON, Math, Array, Object, String, Promise, Error, Map, Set,
    fetch: (url, init) => { asked.push(url); return new Promise(() => {}); },
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: () => {},
    Event: class { constructor(type) { this.type = type; } },
    document: { dispatchEvent: (e) => events.push(e.type) },
    GOEventCatalogue: { prepare: (candidate, previous) => { ctx.prepared = { candidate, previous }; return { accepted: false, snapshot: null, events: [], index: null, diagnostics: { rejectedCount: 0 } }; } },
    GOEventAdapter: { configureSpecies() {}, configureCostumes() {} },
  };
  ctx.window = ctx; ctx.self = ctx;
  runInNewContext(readFileSync(new URL("../public/lib.js", import.meta.url), "utf8"), ctx);
  runInNewContext(readFileSync(new URL("../public/event-registry.js", import.meta.url), "utf8"), ctx);
  for (let i = 0; i < 20 && !timers.some(t => t.ms === 8000); i++) await new Promise(r => setImmediate(r));
  assert.ok(asked.includes("/events-v1.json"));
  assert.equal(ctx.GOEventRegistry.settled(), false, "still waiting before the timeout");
  const timeout = timers.find(t => t.ms === 8000);
  assert.ok(timeout, "the catalogue request carries an 8 s timeout");
  timeout.f();
  await ctx.GOEventRegistry.ready;
  assert.equal(ctx.GOEventRegistry.settled(), true);
  assert.equal(ctx.prepared.candidate, null, "the hung request counts as no new catalogue");
  assert.ok(events.includes("gofn-catalogue-ready"));
});
