import test from "node:test";
import assert from "node:assert/strict";
import {
  buildQueue, canonicalMatchingEvents, decide, imageHash, matchingRepost, possibleReplacement,
  refreshSuggestion, suggestSeason
} from "../scripts/g47ix-publish.mjs";
import { applyDecisions } from "../scripts/g47ix-apply.mjs";
import { decodeInfographicTargets, encodeInfographicTargets } from "../src/infographic-decision-wire.mjs";
import { decideTap } from "../src/telegram.js";
import { collectApprovedInfographics } from "../scripts/infographic-thumbnails.mjs";

const now = Date.parse("2026-12-01T06:00Z");
const tropical = { id: "tropical", t: "Tropical Paradise", s: "2026-12-01", e: "2026-12-07",
  detailIds: ["leekduck:tropical-paradise-2026"], sourceUrl: "https://leekduck.com/events/tropical-paradise-2026/" };
const raid = { id: "jan", t: "Super Mega Raid Day", s: "2027-01-09", e: "2027-01-09" };
const later = { ...raid, id: "late", s: "2027-01-30", e: "2027-01-30" };
const season = { id: "season:25", label: "Season", name: "Daydream Destinations", s: "2026-12-01", e: "2027-03-01" };
const next = { id: "season:26", label: "Season", name: "Future Horizons", s: "2027-03-01", e: "2027-06-01" };

test("fragmented headline and raid terms in the Tropical Paradise body do not link to a raid day", () => {
  const pending = { id: "candidate", title: "g47ix TROPICAL", ocrText: 'local time AY P ICAL "3 aT 7 ADISE 64) oe DEC DEC 10:00 am _ 8:00 pm NEW Shiny Pokemon PYUKUMUKU SUPER Slowbro MAX DEBUT Mega Energy GO Pass Raid xP',
    stagedPath: "/infographics/g47ix/candidate.webp", aiMatch: [{ eventId: "jan", eventTitle: raid.t }] };
  const events = canonicalMatchingEvents([tropical, raid, later]);
  refreshSuggestion(pending, events, [], now);
  assert.deepEqual(buildQueue({ candidates: [pending] }, events).items[0].guesses, []);
  assert.equal(pending.reviewStatus, "unmatched");
});

test("a repeated source occurrence appears once and a printed date distinguishes recurring raid days", () => {
  const copy = { ...tropical, id: "leekduck:tropical-paradise-2026", detailIds: [] };
  const events = canonicalMatchingEvents([tropical, copy, raid, later]);
  assert.deepEqual(events.map(event => event.id), ["tropical", "jan", "late"]);
  assert.equal(decide({ title: raid.t }, "SUPER MEGA RAID DAY JANUARY 30 2027", events, now).match.eventId, "late");
  assert.equal(decide({ title: raid.t }, "SUPER MEGA RAID DAY", events, now).match, null);
  assert.equal(decide({ title: tropical.t }, "Tropical Paradise 1 Dec", events, now).match.alternatives.length, 1);
});

test("only content hashes identify reposts, and a distinct image for the same approved event is a possible revision", () => {
  const before = { id: "old", stagedPath: "/infographics/g47ix/old.webp", stagedHash: imageHash("first"),
    reviewStatus: "published", publishedEvents: ["leekduck:tropical-paradise-2026"] };
  const after = { id: "new", stagedHash: before.stagedHash, eventMatch: { eventId: "tropical" }, ocrText: "same text" };
  const events = canonicalMatchingEvents([tropical]);
  assert.equal(matchingRepost(after, [before]).id, "old");
  assert.equal(possibleReplacement(after, [before], events), null);
  after.stagedHash = imageHash("revised");
  assert.equal(matchingRepost(after, [before]), null);
  assert.equal(possibleReplacement(after, [before], events).id, "old");
});

test("approved queue rows carry verified image bytes without stale event or season suggestions", () => {
  const hash = imageHash("approved graphic");
  const approved = { id: "approved", stagedPath: "/infographics/g47ix/approved.webp", stagedHash: hash,
    reviewStatus: "published", eventMatch: { eventId: raid.id }, seasonGuess: { seasonId: season.id } };
  const [row] = buildQueue({ candidates: [approved] }, canonicalMatchingEvents([raid])).items;
  assert.equal(row.imageHash, hash);
  assert.equal(row.linked, true);
  assert.deepEqual(row.guesses, []);
  assert.equal(row.seasonGuess, undefined);
  approved.stagedHash = "not a digest";
  assert.equal(buildQueue({ candidates: [approved] }).items[0].imageHash, undefined);
});

test("season suggestions use catalogue IDs, learn a new announcement and roll over", () => {
  const candidate = { title: "Daydream Destinations — Eggs", ocrText: "Daydream Destinations 1 December to 1 March" };
  const future = { title: "Future Horizons spawns", ocrText: "Future Horizons March 1" };
  assert.equal(suggestSeason(candidate, [season, next], now).seasonId, "season:25");
  assert.equal(suggestSeason({ ...candidate, ocrText: "Daydream Destinations September 1" }, [season], now), null);
  assert.equal(suggestSeason(candidate, [season], Date.parse("2027-03-02")), null);
  refreshSuggestion(future, [], [season], now);
  assert.equal(future.seasonGuess, null);
  refreshSuggestion(future, [], [season, next], now);
  assert.equal(future.seasonGuess.seasonId, "season:26");
});

test("season titles coexist under one stable ID and persist with existing Pokémon and event links", () => {
  const target = { type: "season", seasonId: season.id };
  const boss = { type: "raid-boss", pokemonId: "025", formId: null, battleMode: "normal" };
  const attachments = encodeInfographicTargets({ eventId: "tropical", targets: [target, boss] });
  const decoded = decodeInfographicTargets(attachments.stored);
  assert.equal(decoded.eventId, "tropical");
  assert.ok(decoded.targets.some(row => row.type === "season" && row.seasonId === season.id));
  const make = (id, title) => ({ id, title, creator: "Test creator", stagedPath: "/infographics/g47ix/" + id + ".webp",
    url: "https://discord.com/channels/123/456/789", decision: "pending" });
  const reg = { candidates: [make("bonuses", "Season bonuses"), make("eggs", "Season eggs")] }, info = {};
  const owner = id => ({ id, status: "approved", targets: [target] });
  const write = decisions => applyDecisions(reg, info, decisions, "2026-12-01", () => null, id => id === season.id ? season : null);
  assert.equal(write([owner("bonuses"), owner("eggs")]).published.length, 2);
  assert.equal(write([owner("eggs")]).skipped.length, 1);
  assert.deepEqual(info.seasons[season.id].infographics.map(image => image.alt), ["Season bonuses", "Season eggs"]);
  assert.ok(info.seasons[season.id].infographics.every(image => !image.sourceUrl && image.source === "Test creator"));
  assert.equal(collectApprovedInfographics(info, {}).length, 2);
  assert.equal(write([{ id: "eggs", status: "unlinked" }]).changed.length, 1);
  assert.equal(info.seasons[season.id].infographics.length, 1);
  const decision = decideTap({ act: "unlink", id: "bonuses", n: 0 }, { items: [{ id: "bonuses" }] },
    { status: "approved", eventId: "tropical", eventTitle: "Tropical Paradise", targets: [target] }).decision;
  assert.deepEqual(decision.targets, [target]);
});

test("season art without a named creator is published with a neutral credit, never a guessed one", () => {
  const target = { type: "season", seasonId: season.id };
  const reg = { candidates: [
    { id: "tg:1", title: "Season eggs", creator: "", source: "telegram", stagedPath: "/infographics/g47ix/tg-1.webp", decision: "pending" },
    { id: "discord:2", title: "Season bonuses", creator: "Named artist", stagedPath: "/infographics/g47ix/d-2.webp", decision: "pending" }
  ] }, info = {};
  const out = applyDecisions(reg, info, ["tg:1", "discord:2"].map(id => ({ id, status: "approved", targets: [target] })),
    "2026-12-02", () => null, id => id === season.id ? season : null);
  assert.equal(out.published.length, 2);
  assert.deepEqual(info.seasons[season.id].infographics.map(image => image.source), ["Community infographic", "Named artist"]);
});

test("a shared announcement does not merge different dates or simultaneous city stops", () => {
  const sourceUrl = "https://pokemongo.com/news/alola-tour/";
  const west = { id: "west", t: "GO Tour Alola: Los Angeles", place: "Los Angeles", s: "2027-02-19", e: "2027-02-21", sourceUrl };
  const east = { ...west, id: "east", t: "GO Tour Alola: Kaohsiung", place: "Kaohsiung" };
  const repeat = { ...west, id: "repeat", s: "2027-02-26", e: "2027-02-28" };
  assert.equal(canonicalMatchingEvents([west, east, repeat]).length, 3);
});

test("a specifically named event outranks the shared parent-season phrase", () => {
  const event = { id: "path", t: "Choose Your Path: Daydream Destinations", s: "2026-12-15", e: "2026-12-21" };
  const candidate = { title: "Choose Your Path: Daydream Destinations", ocrText: "Choose Your Path Daydream Destinations December 15" };
  refreshSuggestion(candidate, canonicalMatchingEvents([event]), [season], now);
  assert.equal(candidate.seasonGuess, null);
  assert.equal(candidate.eventMatch.eventId, event.id);
});

test("an image approved through a merged infographic PR is recognized as a possible revision", () => {
  const old = { id: "prior", reviewStatus: "proposed", stagedPath: "/infographics/g47ix/prior.webp", stagedHash: imageHash("old") };
  const incoming = { id: "incoming", stagedHash: imageHash("new"), eventMatch: { eventId: tropical.id } };
  const events = canonicalMatchingEvents([tropical]);
  assert.equal(possibleReplacement(incoming, [old], events, {}), null);
  const info = { events: { "leekduck:tropical-paradise-2026": { infographics: [{ url: old.stagedPath }] } } };
  assert.equal(possibleReplacement(incoming, [old], events, info).id, old.id);
});
