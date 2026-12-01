import test from "node:test";
import assert from "node:assert/strict";
import { preserveEndedSourceData } from "../scripts/importer/run.mjs";

const OFFICIAL = { id: "official", name: "Pokémon GO (official)", trust: "official", url: "https://pokemongo.com/news/x/" };
const DUCK = { id: "leekduck", name: "Leek Duck", trust: "community", url: "https://leekduck.com/events/x/" };
const row = (text, ...sources) => ({ text, sources, status: "single" });
const enc = [{ identityKey: "1:base:none", method: "incense", access: "free" }];
const oldRecord = () => ({ ev: { sources: [OFFICIAL, DUCK], pokemon: [{ key: "1:base:none" }], encounters: enc,
  fields: { eggs: [row("duck egg", "leekduck")], dates: [row("both", "official", "leekduck"), row("official only", "official")] } } });
const nowRecord = () => ({ ev: { sources: [OFFICIAL], pokemon: [], encounters: [], fields: { eggs: [], dates: [row("official only", "official")] } } });
const group = end => new Map([["ev", { event: { id: "ev", start: "2026-11-14T10:00", end }, results: [] }]]);
const NOW = "2026-11-17T12:00:00.000Z";

test("an ended event keeps what its vanished source contributed", () => {
  const out = preserveEndedSourceData(nowRecord(), oldRecord(), group("2026-11-15T18:00"), { now: NOW }).ev;
  assert.deepEqual(out.sources.map(s => s.id), ["official", "leekduck"]);
  assert.deepEqual(out.fields.eggs.map(r => r.text), ["duck egg"]);
  assert.deepEqual(out.fields.dates.map(r => r.text), ["official only", "both"]);
  assert.deepEqual(out.encounters, enc);
  assert.equal(out.pokemon.length, 1);
});

test("a live event, or one whose source is still listed, is left to the normal import", () => {
  const live = preserveEndedSourceData(nowRecord(), oldRecord(), group("2026-11-20T18:00"), { now: NOW }).ev;
  assert.deepEqual(live, nowRecord().ev);
  const listed = nowRecord(); listed.ev.sources.push(DUCK);
  assert.deepEqual(preserveEndedSourceData(listed, oldRecord(), group("2026-11-15T18:00"), { now: NOW }).ev.encounters, []);
});

test("fresh encounters from this run are never overwritten", () => {
  const fresh = nowRecord(); fresh.ev.encounters = [{ identityKey: "2:base:none", method: "egg" }];
  const out = preserveEndedSourceData(fresh, oldRecord(), group("2026-11-15T18:00"), { now: NOW }).ev;
  assert.deepEqual(out.encounters.map(e => e.identityKey), ["2:base:none"]);
});

test("an ended event keeps a vanished page even when another page of the same source id remains", () => {
  // Into the Wild (Dec 2026): its own official news page fell off discovery while a related official page stayed.
  const OWN = { ...OFFICIAL, url: "https://pokemongo.com/news/into-the-wild-2026/" };
  const before = { ev: { sources: [OWN, OFFICIAL], pokemon: [], encounters: [], fields: { featured: [{ ...row("Silver Bottle Cap", "official"), urls: [OWN.url] }] } } };
  const now = { ev: { sources: [{ ...OFFICIAL, url: "https://pokemongo.com/news/x" }], pokemon: [], encounters: [], fields: { featured: [] } } };
  const out = preserveEndedSourceData(now, before, group("2026-11-13T20:00"), { now: NOW }).ev;
  assert.deepEqual(out.sources.map(s => s.url), ["https://pokemongo.com/news/x", OWN.url], "same page with or without a trailing slash is not lost");
  assert.deepEqual(out.fields.featured.map(r => r.text), ["Silver Bottle Cap"]);
});

test("an ended event does not duplicate a source whose URL moved", () => {
  const MOVED = { ...OFFICIAL, url: "https://pokemongo.com/en/news/x/" };
  const before = { ev: { sources: [OFFICIAL], pokemon: [], encounters: [], fields: { featured: [{ ...row("old wording", "official"), urls: [OFFICIAL.url] }] } } };
  const now = { ev: { sources: [MOVED], pokemon: [], encounters: [], fields: { featured: [] } } };
  const out = preserveEndedSourceData(now, before, group("2026-11-15T18:00"), { now: NOW }).ev;
  assert.deepEqual(out.sources.map(s => s.url), [MOVED.url]);
  assert.deepEqual(out.fields.featured, []);
});

test("a row from a page that is still listed is not brought back when another page of its id vanishes", () => {
  const OWN = { ...OFFICIAL, url: "https://pokemongo.com/news/own-page/" };
  const before = { ev: { sources: [OWN, OFFICIAL], pokemon: [], encounters: [], fields: { featured: [
    { ...row("from the vanished page", "official"), urls: [OWN.url] },
    { ...row("dropped by the remaining page", "official"), urls: [OFFICIAL.url] },
    row("legacy row without urls", "official"),
  ] } } };
  const now = { ev: { sources: [OFFICIAL], pokemon: [], encounters: [], fields: { featured: [] } } };
  const out = preserveEndedSourceData(now, before, group("2026-11-15T18:00"), { now: NOW }).ev;
  assert.deepEqual(out.fields.featured.map(r => r.text), ["from the vanished page"]);
});

test("an ended event keeps its published costume identities when its still-listed page parses worse", () => {
  const costume = { key: "25:base:suncrown", speciesId: "25", costumeId: "suncrown", label: "sun crown" };
  const before = { ev: { sources: [DUCK], pokemon: [costume, { key: "15:mega:none" }], fields: {},
    encounters: [{ identityKey: "25:base:suncrown", method: "raid" }, { identityKey: "15:mega:none", method: "raid" }] } };
  const now = { ev: { sources: [DUCK], pokemon: [{ key: "15:mega:none" }], fields: {}, encounters: [{ identityKey: "15:mega:none", method: "raid" }] } };
  const out = preserveEndedSourceData(structuredClone(now), before, group("2026-11-15T18:00"), { now: NOW }).ev;
  assert.deepEqual(out.pokemon.map(p => p.key), ["15:mega:none", "25:base:suncrown"]);
  assert.deepEqual(out.encounters.map(e => e.identityKey + "|" + e.method), ["15:mega:none|raid", "25:base:suncrown|raid"]);
  assert.deepEqual(out.sources, [DUCK]);
  const live = preserveEndedSourceData(structuredClone(now), before, group("2026-11-20T18:00"), { now: NOW }).ev;
  assert.deepEqual(live.pokemon.map(p => p.key), ["15:mega:none"], "a live event follows its source");
});

test("a parse that names some costumes is trusted: over two runs a dropped costume goes", () => {
  const sun = { key: "25:base:suncrown", speciesId: "25", costumeId: "suncrown" }, moon = { key: "25:base:mooncrown", speciesId: "25", costumeId: "mooncrown" };
  const published = { ev: { sources: [DUCK], fields: {}, pokemon: [sun, moon],
    encounters: [{ identityKey: sun.key, method: "raid" }, { identityKey: moon.key, method: "raid" }] } };
  const run1 = preserveEndedSourceData({ ev: { sources: [DUCK], fields: {}, pokemon: [sun], encounters: [{ identityKey: sun.key, method: "raid" }] } },
    published, group("2026-11-15T18:00"), { now: NOW });
  assert.deepEqual(run1.ev.pokemon.map(p => p.key), [sun.key]);
  const run2 = preserveEndedSourceData({ ev: { sources: [DUCK], fields: {}, pokemon: [sun], encounters: [{ identityKey: sun.key, method: "raid" }] } },
    run1, group("2026-11-15T18:00"), { now: "2026-11-18T12:00:00.000Z" });
  assert.deepEqual(run2.ev.pokemon.map(p => p.key), [sun.key], "the dropped costume does not come back");
});

test("carried costume encounters are not duplicated", () => {
  const sun = { key: "25:base:suncrown", speciesId: "25", costumeId: "suncrown" };
  const before = { ev: { sources: [DUCK], fields: {}, pokemon: [sun], encounters: [{ identityKey: sun.key, method: "raid" }, { identityKey: sun.key, method: "raid", activityId: "main" }] } };
  const out = preserveEndedSourceData({ ev: { sources: [DUCK], fields: {}, pokemon: [], encounters: [] } }, before, group("2026-11-15T18:00"), { now: NOW }).ev;
  assert.deepEqual(out.encounters, [{ identityKey: sun.key, method: "raid" }]);
});

test("an event counts as ended only once its end date is a full day before the run's UTC date", async () => {
  const { endedBy } = await import("../scripts/importer/run.mjs");
  assert.equal(endedBy("2026-11-30T20:00", "2026-12-01T23:59:59.000Z"), false, "UTC-10 is still on Nov 30 or just past it");
  assert.equal(endedBy("2026-11-30T20:00", "2026-12-02T00:00:00.000Z"), true);
  assert.equal(endedBy("2026-11-30T23:59", "2026-12-02T00:00:00.000Z"), true);
  assert.equal(endedBy("", "2026-12-02T00:00:00.000Z"), false);
  const sun = { key: "25:base:suncrown", speciesId: "25", costumeId: "suncrown" };
  const before = { ev: { sources: [DUCK], fields: {}, pokemon: [sun], encounters: [{ identityKey: sun.key, method: "raid" }] } };
  const fresh = () => ({ ev: { sources: [DUCK], fields: {}, pokemon: [], encounters: [] } });
  assert.deepEqual(preserveEndedSourceData(fresh(), before, group("2026-11-30T20:00"), { now: "2026-12-01T06:22:00.000Z" }).ev.pokemon, []);
  assert.equal(preserveEndedSourceData(fresh(), before, group("2026-11-30T20:00"), { now: "2026-12-02T00:00:00.000Z" }).ev.pokemon.length, 1);
});
