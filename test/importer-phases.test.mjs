// Multi-day and multi-phase events: the importer splits per-day Pokémon lists into dated activities.
// Deterministic fixtures also run before the hourly importer reads live sources.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { phaseMarker, endsPhase, isRare } from "../scripts/importer/phases.mjs";
import { clockRange, scheduleFromText } from "../scripts/importer/schedule-text.mjs";
import { scheduleFromText as reexported } from "../scripts/importer/announcements.mjs";
import { extractEncounters, mergeEncounters } from "../scripts/importer/encounters.mjs";
import { retainSourcePhases, undividedPhaseEvents } from "../scripts/importer/run.mjs";

const dex = JSON.parse(readFileSync(new URL("../public/dex.json", import.meta.url), "utf8"));
const L = (t, text, level) => ({ t, text, ...(level ? { level } : {}) });
const LD = "https://leekduck.com/events/december-communityday2026/";
const ccdSpan = { start: "2026-12-12T14:00", end: "2026-12-13T17:00" };
// Leek Duck's December Community Day 2026 "Spawns" section (wording as published).
const deccd = [
  L("h", "Spawns", 2),
  L("p", "A different set of Pokémon will be featured on each event day—Saturday, December 12, and Sunday, December 13, 2026—from 2:00 p.m. to 5:00 p.m. local time."),
  L("p", "The Pokémon that appear during this time will have the same chance of appearing as a Shiny Pokémon as those that appeared during their original Community Days, and they may also appear with a Special Background."),
  L("p", "Outside of these times, any of the featured Pokémon may appear from 9:00 a.m. to 9:00 p.m. local time on either Saturday or Sunday!"),
  L("p", "The following Pokémon will be featured on Saturday, December 12, 2026, from 2:00 p.m. to 5:00 p.m. local time."),
  ...["Vulpix", "Grookey", "Scorbunny", "Lechonk", "Tinkatink"].map(n => L("li", n)),
  L("p", "You might even encounter Piplup!"), L("li", "Piplup"),
  L("p", "The following Pokémon will be featured on Sunday, December 13, 2026, from 2:00 p.m. to 5:00 p.m. local time."),
  ...["Zorua", "Pawniard", "Sobble", "Nickit", "Frigibax"].map(n => L("li", n)),
  L("p", "You might even encounter the following Pokémon!"), L("li", "Gible"), L("li", "Deino")
];
const by = r => Object.fromEntries(r.encounters.map(e => [e.identityKey.split(":")[0] + "|" + e.method, e]));

test("scheduleFromText still comes from announcements.mjs and clockRange reads one time range", () => {
  assert.equal(reexported, scheduleFromText);
  assert.deepEqual(clockRange("from 2:00 p.m. to 5:00 p.m. local time"), { startClock: "14:00", endClock: "17:00", overnight: false });
  assert.deepEqual(clockRange("9 p.m. to 1 a.m."), { startClock: "21:00", endClock: "01:00", overnight: true });
  assert.equal(clockRange("no times here"), null);
});

test("December Community Day: each day's list becomes its own dated activity, rare Pokémon marked", () => {
  const r = extractEncounters(deccd, { dex, span: ccdSpan, sourceUrl: LD });
  assert.deepEqual(r.activities.map(a => [a.id, a.schedule.start, a.schedule.end, a.title, a.kind, a.presentation, a.encounterMethod, a.sourceUrl]), [
    ["src-wild-20261212-1400-202612121700", "2026-12-12T14:00", "2026-12-12T17:00", "Saturday, 12 Dec · Wild encounters", "day", "schedule", "wild", LD],
    ["src-wild-20261213-1400-202612131700", "2026-12-13T14:00", "2026-12-13T17:00", "Sunday, 13 Dec · Wild encounters", "day", "schedule", "wild", LD]
  ]);
  const e = by(r);
  assert.equal(e["37|wild"].activityId, "src-wild-20261212-1400-202612121700");
  assert.equal(e["37|wild"].access, "unknown");
  assert.equal(e["393|wild"].activityId, "src-wild-20261212-1400-202612121700");
  assert.equal(e["393|wild"].access, "If you're lucky");
  assert.equal(e["570|wild"].activityId, "src-wild-20261213-1400-202612131700");
  assert.equal(e["443|wild"].access, "If you're lucky");
  assert.equal(e["633|wild"].access, "If you're lucky");
  assert.equal(e["633|wild"].activityId, "src-wild-20261213-1400-202612131700");
  assert.equal(r.encounters.filter(x => x.activityId === "main").length, 0, "no undated wild edges");
});

test("lines about every day are not markers and close a phase", () => {
  assert.equal(phaseMarker(deccd[1].text, { span: ccdSpan }), null, "each event day: two dates");
  assert.ok(endsPhase(deccd[3].text));
  assert.ok(endsPhase("Featured Pokémon will appear both days."));
  const lines = [L("h", "Wild encounters", 2), L("p", deccd[4].text), L("li", "Vulpix"),
    L("p", "Outside of these times, any of the featured Pokémon may appear on either Saturday or Sunday!"), L("li", "Zorua")];
  const e = by(extractEncounters(lines, { dex, span: ccdSpan }));
  assert.equal(e["37|wild"].activityId, "src-wild-20261212-1400-202612121700");
  assert.equal(e["570|wild"].activityId, "main");
});

test("Into the Wild: label lines set the method, and the section's time range is their clock", () => {
  const span = { start: "2026-11-06T10:00", end: "2026-11-15T20:00" };
  const lines = [L("h", "Max Battles", 2), L("p", "Five-Star Max Battles will be available from 6:00 p.m. to 7:00 p.m. local time."),
    L("li", "Five-Star Max Battles: Wednesday, November 11 Registeel*"),
    L("h", "Raids", 2), L("li", "Raid Hour: Monday, November 9 Crowned Sword Zacian*"), L("li", "Five-Star Raids Zamazenta")];
  const r = extractEncounters(lines, { dex, span });
  const acts = Object.fromEntries(r.activities.map(a => [a.id, a]));
  assert.deepEqual(acts["src-max-20261111-1800-202611111900"].schedule, { start: "2026-11-11T18:00", end: "2026-11-11T19:00", timeBasis: "player-local" });
  assert.equal(acts["src-max-20261111-1800-202611111900"].title, "Wednesday, 11 Nov · Five-Star Max Battles");
  assert.equal(acts["src-raid-20261109"].title, "Monday, 9 Nov · Raid Hour");
  assert.equal(acts["src-raid-20261109"].schedule, undefined, "an overall event window does not specify Raid Hour times");
  const e = by(r);
  assert.equal(e["379|max"].activityId, "src-max-20261111-1800-202611111900");
  assert.equal(e["888|raid"].activityId, "src-raid-20261109");
  assert.equal(e["889|raid"].activityId, "main", "a label line is a phase of its own line only");
});

test("Day N headings date from the span start; a day past the span is ignored", () => {
  const lines = [L("h", "Day 1", 2), L("h", "Wild encounters", 3), L("li", "Vulpix"),
    L("h", "Day 2", 2), L("h", "Wild encounters", 3), L("li", "Zorua"),
    L("h", "Day 3", 2), L("h", "Wild encounters", 3), L("li", "Gible")];
  const r = extractEncounters(lines, { dex, span: ccdSpan });
  assert.deepEqual(r.activities.map(a => [a.id, a.title]), [["src-wild-20261212", "Day 1 · Wild encounters"], ["src-wild-20261213", "Day 2 · Wild encounters"]]);
  assert.equal(by(r)["443|wild"], undefined);
  assert.deepEqual(r.unresolvedPhases.map(x=>[x.method,x.heading]), [["wild","Day 3"]]);
});

test("weekday-only headings need exactly one matching date; a wrong weekday is ignored", () => {
  assert.equal(phaseMarker("Saturday", { span: ccdSpan }).date, "2026-12-12");
  assert.equal(phaseMarker("Saturday", { span: { start: "2026-12-05", end: "2026-12-13" } }), null, "two Saturdays");
  assert.equal(phaseMarker("The following Pokémon will be featured on Friday, December 12, 2026.", { span: ccdSpan }), null);
  assert.equal(phaseMarker("Raid Hour: Tuesday, November 9 Zacian", { span: { start: "2026-11-06", end: "2026-11-15" } }), null);
  assert.equal(phaseMarker("The following Pokémon will be featured on Monday, December 14, 2026.", { span: ccdSpan }), null, "outside the span");
});

test("a span over New Year dates January lines in the next year", () => {
  const m = phaseMarker("These Pokémon will appear on Friday, January 1, from 10:00 a.m. to 6:00 p.m.", { span: { start: "2026-12-28T10:00", end: "2027-01-03T20:00" } });
  assert.equal(m.date, "2027-01-01");
  assert.deepEqual(m.schedule, { start: "2027-01-01T10:00", end: "2027-01-01T18:00", timeBasis: "player-local" });
});

test("ticket, claim and expiry lines are never phases", () => {
  assert.equal(phaseMarker("Rewards are available and must be claimed by Sunday, December 13, 2026, at 11:59 p.m.", { span: ccdSpan }), null);
  assert.equal(phaseMarker("Ticketing: Saturday, December 12 Event ticket available", { span: ccdSpan }), null);
});

test("a dated bonus creates an activity without creating a Pokémon encounter", () => {
  const lines = [L("h", "Event bonuses", 2), L("p", "These bonuses will be available on Saturday, December 12, 2026."), L("li", "3× Stardust for catching Pokémon"),
    L("h", "Wild encounters", 2), L("li", "Vulpix")];
  const r = extractEncounters(lines, { dex, span: ccdSpan });
  assert.deepEqual(r.activities.map(a=>[a.phaseDate,a.notes]), [["2026-12-12",["3× Stardust for catching Pokémon"]]]);
  assert.equal(by(r)["37|wild"].activityId, "main");
});

test("the Shiny footnote is not a rare lead-in; rare applies on one-day events too", () => {
  assert.equal(isRare("If you're lucky, you may encounter a Shiny one!"), false);
  assert.equal(isRare("You might even encounter Piplup!"), true);
  assert.equal(isRare("If you’re lucky, you may encounter Gible."), true);
  const r = extractEncounters([L("h", "Wild encounters", 2), L("li", "Vulpix"), L("p", "If you're lucky, you may also encounter the following Pokémon."), L("li", "Piplup")], { dex });
  assert.equal(by(r)["393|wild"].access, "If you're lucky");
  assert.equal(by(r)["37|wild"].access, "unknown");
  assert.deepEqual(r.activities, []);
});

test("an invalid phase schedule fails closed instead of flattening", () => {
  const span = { get start() { throw new Error("invalid schedule"); }, end: "2026-12-13" };
  assert.throws(() => extractEncounters(deccd, { dex, span }), /invalid schedule/);
});

test("merge: one activity per id, the official one wins, and the undated edge for a dated Pokémon goes", () => {
  const lucky = "If you're lucky";
  const official = { source: { id: "official", trust: "official" }, fields: { eventEncounters: {
    pokemon: extractEncounters([L("h", "Wild encounters", 2), L("li", "Vulpix"), L("li", "Piplup")], { dex }).pokemon,
    encounters: [{ identityKey: "37:base:none", method: "wild", activityId: "main", access: "unknown" }, { identityKey: "393:base:none", method: "wild", activityId: "main", access: lucky }],
    activities: [] } } };
  const ld = extractEncounters(deccd, { dex, span: ccdSpan, sourceUrl: LD });
  const officialDay = { ...ld.activities[0], title: "Saturday, 12 Dec · Wild encounters", sourceUrl: "https://pokemongo.com/news/community-day-december-2026/" };
  official.fields.eventEncounters.activities = [officialDay];
  official.fields.eventEncounters.encounters.push({ identityKey: "37:base:none", method: "wild", activityId: "src-wild-20261212-1400-202612121700", access: "unknown" });
  const merged = mergeEncounters([{ source: { id: "leekduck", trust: "community" }, fields: { eventEncounters: ld } }, official], { span: ccdSpan });
  assert.deepEqual(merged.activities.map(a => a.id), ["src-wild-20261212-1400-202612121700", "src-wild-20261213-1400-202612131700"]);
  assert.equal(merged.activities[0].sourceUrl, officialDay.sourceUrl);
  assert.equal(merged.encounters.filter(e => e.activityId === "main").length, 0);
  assert.deepEqual(merged.encounters.filter(e => e.identityKey === "393:base:none").map(e => e.activityId + "|" + e.access), ["src-wild-20261212-1400-202612121700|" + lucky]);
});

test("warning lists a split-looking multi-day event with one list, and nothing else", () => {
  const ev = (id, start, end) => ({ event: { id, t: id + " name", start, end }, results: [{ fields: { eventEncounters: { phaseHints: ["Day 1"] } } }] });
  const flat = { encounters: [{ identityKey: "37:base:none", method: "wild", activityId: "main" }] };
  const byEvent = new Map([["a", ev("a", "2026-12-12T10:00", "2026-12-13T17:00")], ["b", ev("b", "2026-12-12T10:00", "2026-12-12T17:00")],
    ["c", ev("c", "2026-11-01", "2026-11-02")], ["d", ev("d", "2026-12-12", "2026-12-14")], ["e", ev("e", "2026-12-12", "2026-12-14")],
    ["f", ev("f", "2026-12-12", "2026-12-14")], ["g", { ...ev("g", "2026-12-12", "2026-12-14"), results: [{ fields: { eventEncounters: { phaseHints: [] } } }] }]]);
  const out = { a: flat, b: flat, c: flat, d: flat, e: flat, f: { encounters: [{ ...flat.encounters[0], activityId: "src-wild-20261212-1400-202612121700" }] }, g: flat };
  const list = undividedPhaseEvents({ byEvent, out, curatedById: new Map([["d", { activities: [{ id: "x" }] }]]), rotationEventIds: new Set(["e"]), today: "2026-12-03" });
  assert.deepEqual(list, [{ id: "a", name: "a name", hints: ["Day 1"] }]);
});

test("an ended event keeps its source days with its encounters; carried costumes come back undated", async () => {
  const { preserveEndedSourceData } = await import("../scripts/importer/run.mjs");
  const DUCK = { id: "leekduck", url: "https://leekduck.com/events/x/" };
  const group = new Map([["ev", { event: { id: "ev", end: "2026-11-15T18:00" } }]]);
  const day = { id: "src-wild-20261114", kind: "day", schedule: { start: "2026-11-14T14:00", end: "2026-11-14T17:00", timeBasis: "player-local" } };
  const sun = { key: "25:base:suncrown", speciesId: "25", costumeId: "suncrown" };
  const before = { ev: { sources: [DUCK], fields: {}, pokemon: [sun], activities: [day], encounters: [{ identityKey: sun.key, method: "wild", activityId: day.id }] } };
  const plain = { ev: { ...before.ev, pokemon: [{ key: "37:base:none" }], encounters: [{ identityKey: "37:base:none", method: "wild", activityId: day.id }] } };
  const kept = preserveEndedSourceData({ ev: { sources: [], fields: {}, pokemon: [], encounters: [] } }, plain, group, { now: "2026-12-03T00:00:00Z" }).ev;
  assert.deepEqual(kept.activities, [day]);
  const carried = preserveEndedSourceData({ ev: { sources: [DUCK], fields: {}, pokemon: [{ key: "37:base:none" }], encounters: [{ identityKey: "37:base:none", method: "wild" }] } }, before, group, { now: "2026-12-03T00:00:00Z" }).ev;
  assert.deepEqual(carried.encounters.find(e => e.identityKey === sun.key), { identityKey: sun.key, method: "wild", activityId: "main" });
});

test("an unmatched announcement splits its days using the page's JSON-LD dates", async () => {
  const { announcementFromPage } = await import("../scripts/importer/announcements.mjs");
  const ld = { "@context": "https://schema.org", "@type": "Event", name: "Test Days", startDate: "2027-06-12T14:00:00", endDate: "2027-06-13T17:00:00", eventSchedule: { scheduleTimezone: "America/New_York" } };
  const html = `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body><main><h2>Spawns</h2><p>The following Pokémon will be featured on Saturday, June 12, 2027, from 2:00 p.m. to 5:00 p.m. local time.</p><ul><li>Vulpix</li></ul><p>The following Pokémon will be featured on Sunday, June 13, 2027, from 2:00 p.m. to 5:00 p.m. local time.</p><ul><li>Zorua</li></ul></main></body></html>`;
  const a = announcementFromPage({ url: "https://leekduck.com/events/test-days-2027/", source: "leekduck", title: "Test Days", html, fields: {} }, { dex });
  assert.deepEqual(a.activities.map(x => x.id), ["src-wild-20270612-1400-202706121700", "src-wild-20270613-1400-202706131700"]);
  assert.equal(a.activities[0].schedule.timeZone,"America/New_York");
  assert.deepEqual(a.encounters.map(e => e.activityId), ["src-wild-20270612-1400-202706121700", "src-wild-20270613-1400-202706131700"]);
});

test("merge rejects an invalid activity instead of publishing a combined roster", () => {
  const ld = extractEncounters(deccd, { dex, span: ccdSpan });
  const bad = { ...ld, activities: [{ ...ld.activities[0], parentId: "nowhere" }, ld.activities[1]] };
  assert.throws(() => mergeEncounters([{ source: { id: "leekduck", trust: "community" }, fields: { eventEncounters: bad } }]), /Unknown activity parent/);
});

test("merge keeps an all-week raid boss undated when one Raid Hour also dates it", () => {
  const span = { start: "2026-11-06T10:00", end: "2026-11-15T20:00" };
  const page = extractEncounters([L("h", "Raids", 2), L("li", "Five-Star Raids Crowned Sword Zacian"), L("li", "Raid Hour: Monday, November 9 Crowned Sword Zacian*")], { dex, span });
  const merged = mergeEncounters([{ source: { id: "official", trust: "official" }, fields: { eventEncounters: page } }], { span });
  assert.deepEqual(merged.encounters.filter(e => e.identityKey.startsWith("888:")).map(e => e.activityId).sort(), ["main", "src-raid-20261109"]);
  assert.deepEqual(merged.activities.map(a => a.id), ["src-raid-20261109"]);
  const noSpan = mergeEncounters([{ source: { id: "official", trust: "official" }, fields: { eventEncounters: extractEncounters(deccd, { dex, span: ccdSpan }) } }]);
  assert.ok(noSpan.encounters.every(e => e.activityId !== "main"), "nothing undated to drop in a fully dated page");
});

test("explicit dates and named phases preserve identities and missing hours", () => {
  const span = { start: "2026-12-31", end: "2027-01-02", timeZone: "America/New_York" };
  const r = extractEncounters([
    L("h", "Morning phase: December 31, 2026 from 9:00 a.m. to 11:00 a.m.", 2),
    L("h", "Incense", 3), L("li", "Vulpix"),
    L("h", "Evening phase: December 31, 2026 from 6:00 p.m. to 8:00 p.m.", 2),
    L("h", "Incense", 3), L("li", "Zorua"),
    L("h", "January 1, 2027", 2), L("h", "7 km Eggs", 3), L("li", "Gible")
  ], { dex, span, sourceUrl: LD });
  assert.deepEqual(r.activities.map(a=>[a.encounterMethod,a.phaseDate,a.schedule?.start,a.schedule?.timeZone]), [
    ["incense","2026-12-31","2026-12-31T09:00","America/New_York"],
    ["incense","2026-12-31","2026-12-31T18:00","America/New_York"],
    ["egg","2027-01-01",undefined,undefined]
  ]);
  assert.equal(new Set(r.encounters.map(e=>e.activityId)).size,3);
});

test("unresolved extraction retains the verified day in the same occurrence", () => {
  const old = extractEncounters(deccd, { dex, span: ccdSpan, sourceUrl: LD });
  const flat = extractEncounters([L("h","Wild encounters",2), L("li","Meowth")], { dex, span: ccdSpan, sourceUrl: LD });
  const result = retainSourcePhases(old,flat,ccdSpan,[{source:{url:LD},fields:{eventEncounters:flat}}]);
  assert.deepEqual(result.activities,old.activities);
  assert.ok(result.encounters.every(e=>e.activityId!=="main"));
  const reused = retainSourcePhases(old,flat,{start:"2027-12-12",end:"2027-12-13"},[]);
  assert.equal(reused,flat);
});

test("a unique phase with a corrected clock supersedes its prior generated activity", () => {
  const old = extractEncounters(deccd, { dex, span: ccdSpan, sourceUrl: LD });
  const changed = extractEncounters(deccd.map((row,index)=>index===4
    ?{...row,text:row.text.replace("2:00 p.m.","3:00 p.m.")}:row), { dex, span: ccdSpan, sourceUrl: LD });
  const next = retainSourcePhases(old,changed,ccdSpan,[{source:{url:LD},fields:{eventEncounters:changed}}]);
  assert.deepEqual(next.supersededPhaseIds,[old.activities[0].id]);
  assert.equal(next.activities[0].schedule.start,"2026-12-12T15:00");
  assert.ok(next.encounters.every(e=>e.activityId!==old.activities[0].id));
});

test("an explicitly timed sub-window keeps the shared pool and the additional dated encounters distinct",()=>{
  const span={start:"2026-12-01T10:00",end:"2026-12-07T20:00"};
  const lines=[L("h","Wild encounters",2),L("li","Slowpoke"),
    L("p","December 4 at 10:00 a.m. to December 7, 2026, at 8:00 p.m. local time"),
    L("p","You may encounter additional Pokémon in the wild, including Hoppip, Lotad, and more!")];
  const r=extractEncounters(lines,{dex,span});
  assert.deepEqual(r.activities.map(a=>a.schedule),[
    {start:"2026-12-04T10:00",end:"2026-12-07T20:00",timeBasis:"player-local"}
  ]);
  const merged=mergeEncounters([{source:{trust:"official"},fields:{eventEncounters:r}}]);
  assert.equal(by(merged)["79|wild"].activityId,"main");
  assert.equal(by(merged)["187|wild"].activityId,r.activities[0].id);
  assert.equal(by(merged)["270|wild"].activityId,r.activities[0].id);
});

test("peer date headings keep their source raid method and do not change the shared pool", () => {
  const span={start:"2027-02-27T10:00",end:"2027-02-28T18:00"};
  const source=[
    L("h","Five-Star Raids — Both Days",2), L("p","Tapu Koko"),
    L("h","Saturday, February 27",2), L("p","Lunala"),
    L("h","Sunday, February 28",2), L("p","Solgaleo"),
    L("h","Features",2), L("li","Meowth")
  ];
  const extracted=extractEncounters(source,{dex,span});
  const result=mergeEncounters([{source:{trust:"community"},fields:{eventEncounters:extracted}}]);
  assert.deepEqual(result.activities.map(a=>[a.id,a.phaseDate,a.schedule,a.additional]),[
    ["src-raid-20270227","2027-02-27",undefined,true],
    ["src-raid-20270228","2027-02-28",undefined,true]
  ]);
  assert.deepEqual(result.encounters.map(e=>[e.identityKey,e.activityId]),[
    ["785:base:none","main"],["792:base:none","src-raid-20270227"],
    ["791:base:none","src-raid-20270228"]
  ]);
});

test("a peer day heading alone does not establish its encounter method", () => {
  const span={start:"2027-02-27T10:00",end:"2027-02-28T18:00"};
  const source=[
    L("h","Five-Star Raids",2), L("li","Tapu Koko"),
    L("h","Saturday, February 27",2), L("li","Lunala"),
    L("h","Sunday, February 28",2), L("h","Wild encounters",3), L("li","Meowth")
  ];
  const extracted=extractEncounters(source,{dex,span});
  assert.deepEqual(extracted.encounters.map(e=>[e.identityKey,e.activityId]),[
    ["785:base:none","main"],["52:base:none","src-wild-20270228"]
  ]);
});

test("a higher level date resets earlier shared method evidence", () => {
  const span={start:"2027-02-27T10:00",end:"2027-02-28T18:00"};
  const source=[
    L("h","Five-Star Raids — Both Days",3), L("li","Tapu Koko"),
    L("h","Saturday, February 27",2), L("li","Lunala"),
    L("h","Wild encounters",3), L("li","Meowth")
  ];
  const extracted=extractEncounters(source,{dex,span});
  assert.deepEqual(extracted.encounters.map(e=>[e.identityKey,e.activityId]),[
    ["785:base:none","main"],["52:base:none","src-wild-20270227"]
  ]);
  assert.equal(extracted.activities[0].additional,undefined);
});
