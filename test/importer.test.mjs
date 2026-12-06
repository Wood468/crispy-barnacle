import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { htmlToLines, pageTitle } from "../scripts/importer/text.mjs";
import { extractFields } from "../scripts/importer/extract.mjs";
import { mergeSources, similar, disagree } from "../scripts/importer/compare.mjs";
import { linksFrom, feedItems, discover } from "../scripts/importer/discover.mjs";
import { pickEvent, normaliseLegacyStatuses, preserveUnfetchedResearchTasks } from "../scripts/importer/run.mjs";

const leek = `<html><head><meta property="og:title" content="Zorua Community Day | Leek Duck"></head><body><nav>menu</nav><main>
<h1>Zorua Community Day</h1><h2>Bonuses</h2><ul><li>3&times; Catch XP</li><li>1/4 Hatch Distance</li></ul>
<h2>Featured Pok&eacute;mon</h2><ul><li>Zorua will appear more frequently in the wild</li></ul>
<h2>Shiny</h2><p>Shiny Zorua will be available.</p><h2>Tickets</h2><p>Special Research ticket: US$2.00</p></main><footer>x</footer></body></html>`;
const hub = `<main><h1>Zorua Community Day</h1><h2>Event bonuses</h2><ul><li>2× Catch XP</li><li>Quarter hatch distance</li><li>Lure modules last 3 hours</li></ul>
<h2>Wild encounters</h2><ul><li>Zorua will appear more frequently in the wild</li></ul></main>`;

test("html becomes headings and bullets, entities decoded, chrome removed", () => {
  const l = htmlToLines(leek);
  assert.equal(l[0].text, "Zorua Community Day"); assert.ok(l.some(x => x.t === "li" && x.text === "3× Catch XP"));
  assert.ok(!l.some(x => /menu/.test(x.text)));
  assert.equal(pageTitle(leek), "Zorua Community Day");
});
test("fields are pulled by what the heading says", () => {
  const f = extractFields(leek);
  assert.ok(f.bonuses.includes("3× Catch XP")); assert.ok(f.shiny.some(s => /Shiny Zorua/.test(s))); assert.ok(f.tickets.some(s => /US\$2/.test(s)));
  assert.ok(f.featured.some(s => /more frequently/.test(s)));
});
test("similar wording agrees; a different multiplier disagrees", () => {
  assert.equal(similar("Zorua will appear more frequently in the wild", "Zorua will appear more frequently in the wild."), true);
  assert.equal(disagree("3× Catch XP", "2× Catch XP"), true); assert.equal(disagree("3× Catch XP", "3× Catch XP"), false);
});
test("merging marks agreement, single-source details, conflicts and gaps", () => {
  const S = (id, trust) => ({ id, name: id, trust, url: "https://x.test/" + id });
  const m = mergeSources([{ source: S("leekduck", "community"), fields: extractFields(leek) }, { source: S("hub", "community"), fields: extractFields(hub) }]);
  const feat = m.fields.featured.find(x => /more frequently/.test(x.text));
  assert.equal(feat.status, "corroborated"); assert.deepEqual(feat.sources.sort(), ["hub", "leekduck"]);
  assert.equal(m.fields.bonuses.find(x => /Lure modules/.test(x.text)).status, "single");
  assert.equal(m.conflicts.length, 1); assert.match(m.conflicts[0].a.text + m.conflicts[0].b.text, /3×.*2×|2×.*3×/);
  assert.ok(m.gaps.some(g => g.field === "shiny" && g.missingFrom.includes("hub")));
});
test("legacy multi-source labels preserve official evidence and normalize community agreement", () => {
  const old = {
    status: "confirmed",
    sources: [{ id: "official", trust: "official" }, { id: "hub", trust: "community" }, { id: "leekduck", trust: "community" }],
    fields: { bonuses: [
      { text: "Official and community sources agree.", sources: ["official", "hub"], status: "confirmed" },
      { text: "Community sources agree.", sources: ["hub", "leekduck"], status: "confirmed" }
    ] },
    note: "This detail has not been confirmed by the game."
  };
  assert.deepEqual(normaliseLegacyStatuses(old), {
    status: "official",
    sources: [{ id: "official", trust: "official" }, { id: "hub", trust: "community" }, { id: "leekduck", trust: "community" }],
    fields: { bonuses: [
      { text: "Official and community sources agree.", sources: ["official", "hub"], status: "official" },
      { text: "Community sources agree.", sources: ["hub", "leekduck"], status: "corroborated" }
    ] },
    note: "This detail has not been confirmed by the game."
  });
  assert.equal(normaliseLegacyStatuses({ status: "confirmed", sources: [{ id: "hub" }, { id: "leekduck" }] }).status, "corroborated");
});

test("an official source keeps official status when community sources agree", () => {
  const m = mergeSources([{ source: { id: "official", trust: "official" }, fields: { bonuses: ["Double Stardust"], featured: [], raids: [], eggs: [], research: [], shiny: [], moves: [], costumes: [], tickets: [], dates: [] } }, { source: { id: "hub", trust: "community" }, fields: { bonuses: ["Double Stardust"], featured: [], raids: [], eggs: [], research: [], shiny: [], moves: [], costumes: [], tickets: [], dates: [] } }]);
  assert.equal(m.fields.bonuses[0].status, "official");
});
test("discovery reads links and feeds, keeps only event write-ups, and survives a failing source", async () => {
  assert.equal(linksFrom('<a href="/events/zorua-cd/">Zorua CD</a><a href="/about/">About</a>', "https://leekduck.com/events/").length, 2);
  assert.equal(feedItems("<rss><channel><item><title><![CDATA[Zorua Community Day]]></title><link>https://pokemongohub.net/post/event/zorua-community-day/</link></item></channel></rss>")[0].title, "Zorua Community Day");
  const fetcher = async u => { if (/leekduck/.test(u)) return '<a href="https://leekduck.com/events/zorua-community-day/">Zorua Community Day</a>'; throw new Error("HTTP 403"); };
  const r = await discover(fetcher);
  assert.equal(r.found.length, 1); assert.equal(r.found[0].source, "leekduck"); assert.match(r.status.official.error, /403/);
});
test("a page is tied to an event by its own link first, then a strong title match", () => {
  const evs = [
    { id: "a", t: "Zorua Community Day", link: "https://leekduck.com/events/zorua-community-day/", start: "2026-11-20T14:00", end: "2026-11-22T17:00" },
    { id: "b", t: "Sandile Hatch Day", link: "" }
  ];
  assert.equal(pickEvent({ url: "https://leekduck.com/events/zorua-community-day/", title: "x" }, evs).how, "linked");
  assert.equal(pickEvent({ url: "https://z.test/p/", title: "Sandile Hatch Day" }, evs).event.id, "b");
  assert.equal(pickEvent({ url: "https://z.test/p/", title: "Weekend vibes" }, evs), null);
});

test("Leek Duck detail IDs and part numbers keep companion event pages separate", () => {
  const events = [
    { id: "halloween1", t: "Pokémon GO Halloween 2026 Part One", link: "https://leekduck.com/events/halloween-2026-part-2/", start: "2026-10-27T10:00", end: "2026-11-01T10:00", detailIds: ["leekduck:halloween-2026-part-1"] },
    { id: "halloween2", t: "Pokémon GO Halloween 2026 Part Two", link: "https://leekduck.com/events/halloween-2026-part-2/", start: "2026-11-01T10:00", end: "2026-11-05T20:00", detailIds: ["leekduck:halloween-2026-part-2"] }
  ];
  const partOne = {
    source: "leekduck", url: "https://leekduck.com/events/halloween-2026-part-1/",
    title: "Pokémon GO Halloween 2026 Part I",
    fields: { dates: ["October 27, 2026 to November 1, 2026"] }
  };
  assert.equal(pickEvent(partOne, events).event.id, "halloween1", "the exact source detail ID wins over an ambiguous link");
  const hubPartTwo = {
    source: "hub", url: "https://pokemongohub.net/post/event/pokemon-go-halloween-2026-part-two/",
    title: "Pokémon GO Halloween 2026: Part Two",
    fields: { dates: ["November 1, 2026 to November 5, 2026", "October 27, 2026 to November 1, 2026"] }
  };
  assert.equal(pickEvent(hubPartTwo, events).event.id, "halloween2", "the part number disambiguates an article that mentions both event windows");
});

test("date evidence blocks a title or source-link match to a different event window", () => {
  const event = { id: "z", t: "Zorua Community Day", link: "https://leekduck.com/events/zorua-community-day/", start: "2026-11-21T14:00", end: "2026-11-21T17:00" };
  const events = [event];
  const matching = { url: "https://z.test/p/", title: "Zorua Community Day", fields: { dates: ["Saturday, November 21, 2026"] } };
  assert.equal(pickEvent(matching, events).event.id, "z", "same-day source evidence is accepted");

  const mismatch = { ...matching, fields: { dates: ["October 24, 2026"] } };
  assert.equal(pickEvent(mismatch, events), null, "a high-confidence title is not enough when known dates do not overlap");

  const multipleDates = { ...matching, fields: { dates: ["October 24, 2026", "November 21, 2026"] } };
  assert.equal(pickEvent(multipleDates, events).event.id, "z", "any extracted event-date range may establish overlap");

  const linkedMismatch = { ...mismatch, url: event.link };
  assert.equal(pickEvent(linkedMismatch, events), null, "an explicit URL does not override contradictory known dates");

  const lineMismatch = { ...matching, fields: { dates: [] }, lines: [{ text: "Event date: October 24, 2026" }] };
  assert.equal(pickEvent(lineMismatch, events), null, "calendar dates in article lines are used when no date field was extracted");

  const unknownDate = { url: "https://z.test/p/", title: "Zorua Community Day", fields: { dates: [] }, lines: [] };
  assert.equal(pickEvent(unknownDate, events).event.id, "z", "missing source dates remain unknown, not a false mismatch");

  const overlappingRange = { ...matching, fields: { dates: ["November 22, 2026"] } };
  const multiDay = { ...event, start: "2026-11-20T14:00", end: "2026-11-22T17:00" };
  assert.equal(pickEvent(overlappingRange, [multiDay]).event.id, "z", "a source date inside a multi-day event range is accepted");
});
test("fractions and 'double' are read as the same thing", () => {
  assert.equal(similar("1/4 Hatch Distance", "Quarter hatch distance"), true);
  assert.equal(disagree("Double Catch XP", "3x Catch XP"), true);
});
test("different bonuses that share filler words are not a conflict; noise lines are dropped", () => {
  assert.equal(disagree("3× XP for catching Pokémon.", "2× Candy for catching Pokémon."), false);
  assert.equal(disagree("3× Catch XP for catching Pokémon", "2× Catch XP during the event"), true);
  const f = extractFields("<h2>Bonuses</h2><ul><li>Tier 1 – Rank 10</li><li>And even more goodies!</li><li>Learn more about the event GO Pass below!</li><li>2× Candy for catching Pokémon.</li></ul>");
  assert.deepEqual(f.bonuses, ["Rank 10: 2× Candy for catching Pokémon."]);
});
test("the same bonus from different places is not a disagreement", () => {
  assert.equal(disagree("8× Max Particles from Power Spots", "2× Max Particles from exploring"), false);
});

import { parseDateRange, placeOf, fromPage, mergeWorld } from "../scripts/importer/world.mjs";
import { serebiiEvents } from "../scripts/importer/run.mjs";
test("dates are read in the shapes real posts use", () => {
  assert.deepEqual(parseDateRange("Saturday, October 24 and 25, 2026", 2026), { start: "2026-10-24", end: "2026-10-25" });
  assert.deepEqual(parseDateRange("Tuesday, October 27, at 10:00 a.m. to Sunday, November 1, 2026, at 8:00 p.m. local time", 2026), { start: "2026-10-27", end: "2026-11-01" });
  assert.deepEqual(parseDateRange("Oct 6–9", 2026), { start: "2026-10-06", end: "2026-10-09" });
  assert.deepEqual(parseDateRange("6 November 2026", 2026), { start: "2026-11-06", end: "2026-11-06" });
  assert.equal(parseDateRange("no date here"), null);
});
test("places and areas come from the title first", () => {
  assert.deepEqual(placeOf("Pokémon GO City Safari: Brisbane – Know Before You GO!", ""), { place: "Brisbane, Australia", area: "Oceania" });
  assert.equal(placeOf("PokéXciting! lands at Changi Airport and Jewel", "").area, "Asia");
  assert.equal(placeOf("Harvest Festival", "nothing"), null);
});
test("regional and new events are picked out of unmatched write-ups; routine ones are skipped", () => {
  const safari = { source: "official", url: "https://p.test/a/", title: "Pokémon GO City Safari: Boston – Know Before You GO! — Pokémon GO", fields: { dates: [] }, lines: [{ t: "p", text: "Join us October 24 and 25, 2026 in Boston." }] };
  const e = fromPage(safari, "2026-10-12");
  assert.equal(e.scope, "regional"); assert.equal(e.area, "Americas"); assert.equal(e.start, "2026-10-24"); assert.equal(e.end, "2026-10-25");
  const fest = fromPage({ source: "official", url: "https://p.test/b/", title: "Enjoy a bountiful Harvest Festival event!", fields: { dates: ["Tuesday, October 20, at 10:00 a.m. to Tuesday, October 27, 2026, at 8:00 p.m. local time"] }, lines: [] }, "2026-10-12");
  assert.equal(fest.scope, "global"); assert.equal(fest.start, "2026-10-20");
  assert.equal(fromPage({ source: "official", url: "https://p.test/c/", title: "Zorua Community Day", fields: { dates: [] }, lines: [] }), null);
});
test("the same event from two sources becomes one entry with both sources", () => {
  const w = mergeWorld([{ name: "City Safari: Boston", place: "Boston, USA", area: "Americas", scope: "regional", start: "2026-10-24", end: "2026-10-25", datesKnown: true, url: "https://a/", source: "official" }, { name: "GO City Safari Boston", place: "Boston, USA", area: "Americas", scope: "regional", start: "2026-10-24", end: "2026-10-25", datesKnown: true, url: "https://b/", source: "serebii" }], { official: "Pokémon GO (official)", serebii: "Serebii" });
  assert.equal(w.length, 1); assert.equal(w[0].sources.length, 2); assert.equal(w[0].status, "official");
});
test("Serebii's table rows become events", () => {
  const html = "<table><tr><td>GO Wild Area 2026: Mexico City</td><td>Mexico City, Mexico</td><td>November 6 - 8, 2026</td></tr><tr><td>Header</td><td>Place</td><td>Dates</td></tr></table>";
  const r = serebiiEvents(html, "2026-10-12");
  assert.equal(r.length, 1); assert.equal(r[0].start, "2026-11-06"); assert.equal(r[0].area, "Americas");
});
test("a year after the day range is honoured, and news roundups are not events", () => {
  assert.deepEqual(parseDateRange("November 7th - 8th 2020", 2026), { start: "2020-11-07", end: "2020-11-08" });
  assert.equal(fromPage({ source: "official", url: "https://p.test/d/", title: "This Week in Pokémon GO: 12-18 October 2026", fields: { dates: [] }, lines: [] }, "2026-10-12"), null);
});

test("milestone bonuses keep the rank that unlocks them", async () => {
  const { extractFields } = await import("../scripts/importer/extract.mjs");
  const html = `<main><h2>Milestone Bonuses</h2><h3>Tier 1 – Rank 1</h3><ul><li>One additional Candy for trading Pokémon.</li></ul><h3>Tier 2 – Rank 25</h3><ul><li>Open up to 40 Gifts per day.</li></ul><h2>Rank rewards</h2><table><tr><td>97</td><td>Kyogre Candy</td></tr></table></main>`;
  const f = extractFields(html);
  assert.ok(f.bonuses.includes("Rank 1: One additional Candy for trading Pokémon."), JSON.stringify(f.bonuses));
  assert.ok(f.bonuses.includes("Rank 25: Open up to 40 Gifts per day."));
  assert.ok(f.tickets.some(x => /^Rank 97: Kyogre Candy/.test(x)), JSON.stringify(f.tickets));
});

test("rank headings pick up bonuses held in plain blocks", () => {
  const lines = htmlToLines(`<main><h3>Tier 2 – Rank 25</h3><div class="b"><div>Open up to 40 Gifts per day.</div><div>Hold 10 more Gifts in your Item Bag.</div></div><h3>Lucky Trinket</h3></main>`);
  const f = extractFields(lines);
  assert.ok(f.bonuses.includes("Rank 25: Open up to 40 Gifts per day."), JSON.stringify(f.bonuses));
  assert.ok(f.bonuses.includes("Rank 25: Hold 10 more Gifts in your Item Bag."));
});

test("official, Leek Duck and Hub rank layouts all keep their rank", () => {
  const off = extractFields(htmlToLines(`<main><h2>Major Milestone Bonuses</h2><p>Tier 2 Bonus Starting at Rank 25</p><ul><li>Open up to 40 Gifts per day.</li></ul><p>Upgrade to the GO Pass Deluxe to strengthen the following bonus.</p><p>Tier 2 Bonus Starting at Rank 25</p><ul><li>Open up to 50 Gifts per day.</li></ul></main>`));
  assert.ok(off.bonuses.includes("Rank 25: Open up to 40 Gifts per day."), JSON.stringify(off.bonuses));
  assert.ok(off.bonuses.includes("Rank 25 Deluxe: Open up to 50 Gifts per day."));
  const hub = extractFields(htmlToLines(`<main><h2>Milestones</h2><p>Tier 3 (Rank 50) | 2× Daily Adventure Incense duration</p><h2>GO Pass Tasks and Rewards</h2><table><tr><td>3</td><td>Dynamax Bounsweet</td><td>5 × Bounsweet Candy</td></tr></table></main>`));
  assert.ok(hub.bonuses.includes("Rank 50: 2× Daily Adventure Incense duration"), JSON.stringify(hub.bonuses));
  assert.ok(hub.tickets.some(x => /^Rank 3: Free: Dynamax Bounsweet \| Deluxe: 5 × Bounsweet Candy$/.test(x)), JSON.stringify(hub.tickets));
});

test("Leek Duck GO Pass rank table rows with a separate RANK cell become track-specific rewards", () => {
  const html = '<main><h2>GO Pass: November</h2><table>' +
    '<tr><th>RANK</th><th>BASIC</th><th>DELUXE</th></tr>' +
    '<tr><td>RANK</td><td>1</td><td>Tier 1 GO Pass Bonus: One additional Candy for trading Pokémon</td><td>Tier 1 GO Pass Bonus: Guaranteed Candy XL when trading</td></tr>' +
    '<tr><td>RANK</td><td>2</td><td>XP ×10000</td><td>Stardust ×10000</td></tr>' +
    '<tr><td>RANK</td><td>100</td><td>Groudon (Level 20)</td><td>PokéCoin ×200</td></tr>' +
    '<tr><td>RANK</td><td>101</td><td>Stardust ×50</td><td>Stardust ×100</td></tr>' +
    '<tr><td>RANK</td><td>200</td><td>Stardust ×50</td><td>Stardust ×100</td></tr>' +
    '</table></main>';
  const lines = htmlToLines(html);
  assert.ok(lines.some(x => x.text === "RANK | 2 | XP ×10000 | Stardust ×10000"), JSON.stringify(lines));
  const f = extractFields(lines);
  assert.ok(f.tickets.includes("Rank 2: Free: XP ×10000 | Deluxe: Stardust ×10000"), JSON.stringify(f.tickets));
  assert.ok(f.tickets.includes("Rank 100: Free: Groudon (Level 20) | Deluxe: PokéCoin ×200"), JSON.stringify(f.tickets));
  assert.ok(f.tickets.includes("Rank 101: Free: Stardust ×50 | Deluxe: Stardust ×100"), JSON.stringify(f.tickets));
  assert.ok(f.tickets.includes("Rank 200: Free: Stardust ×50 | Deluxe: Stardust ×100"), JSON.stringify(f.tickets));
  assert.ok(!f.tickets.some(x => /^Rank 1:/.test(x)), "milestone rank 1 is not duplicated in the rank reward table");
  assert.ok(!f.tickets.includes("RANK | BASIC | DELUXE"), "table headers are not shown as reward details");
});

test("rank reward rows never count as source disagreements", () => {
  const mk = t => ({ source: { id: t, name: t, trust: "community" }, fields: { tickets: ["Rank 3: Free: 5 × Candy | Deluxe: 3 × Candy XL", "Rank 4: Free: 10 × Candy | Deluxe: 2 × Candy XL"], bonuses: [] } });
  assert.equal(mergeSources([mk("a"), mk("b")]).conflicts.length, 0);
});

import { stopsFromPage, entriesFromPage, IN_PERSON } from "../scripts/importer/world.mjs";
import { SOURCES, EVENT_WORDS } from "../scripts/importer/sources.mjs";
const runPage = { source: "official", url: "https://pokemongo.com/news/pokemon-run-30-2026/", title: "Pokémon RUN 30", fields: { dates: [] }, lines: [
  { text: "Join Pokémon RUN 30, an in-person event at venues across Asia." },
  { text: "Philippines: October 3–4, 2026, SM Mall of Asia" },
  { text: "Taiwan: October 17–18, 2026, Taichung Central Park" },
  { text: "Taiwan: October 31 – November 1, 2026, Dream Mall, Kaohsiung" },
  { text: "Taiwan: November 14–15, 2026, New Taipei Metropolitan Park" },
  { text: "Singapore: November 7–8, 2026, The Kallang" },
  { text: "Hong Kong: January 23–24, 2027, Science Park" },
] };
test("a multi-stop series becomes one entry per stop, each with its own city and dates", () => {
  const stops = stopsFromPage(runPage, "2026-10-17");
  assert.deepEqual(stops.map(s => s.name), ["Pokémon RUN 30: Philippines", "Pokémon RUN 30: Taichung", "Pokémon RUN 30: Kaohsiung", "Pokémon RUN 30: New Taipei", "Pokémon RUN 30: Singapore", "Pokémon RUN 30: Hong Kong"]);
  const t = stops.find(s => /Taichung/.test(s.name));
  assert.equal(t.start, "2026-10-17"); assert.equal(t.end, "2026-10-18"); assert.equal(t.area, "Asia"); assert.equal(t.scope, "regional");
  assert.equal(entriesFromPage(runPage, "2026-10-17").length, 6);
});
test("a page with one date range is not split, and news round-ups never are", () => {
  assert.deepEqual(stopsFromPage({ source: "official", url: "https://p.test/x/", title: "Go Tour", lines: [{ text: "Taipei: October 10–11, 2026, Expo hall" }] }, "2026-10-12"), []);
  assert.deepEqual(stopsFromPage({ ...runPage, title: "This Week in Pokémon GO" }, "2026-10-17"), []);
});
test("the same city twice in one series gets its dates in the name so ids stay unique", () => {
  const p = { source: "official", url: "https://p.test/s/", title: "Pokémon RUN Test", lines: [{ text: "Taipei: November 1–2, 2026, Park A" }, { text: "Taipei: December 6–7, 2026, Park B" }, { text: "Tokyo: January 9–10, 2027, Park C" }] };
  assert.deepEqual(stopsFromPage(p, "2026-10-17").map(s => s.name), ["Pokémon RUN Test: Taipei (2026-11-01)", "Pokémon RUN Test: Taipei (2026-12-06)", "Pokémon RUN Test: Tokyo"]);
});
test("the official Pokémon RUN 30 article passes discovery and counts as in person", () => {
  const off = SOURCES.find(s => s.id === "official");
  assert.ok(off.pattern.test("https://pokemongo.com/news/pokemon-run-30-2026/"));
  assert.ok(EVENT_WORDS.test("Pokémon RUN 30 https://pokemongo.com/news/pokemon-run-30-2026/"));
  assert.ok(IN_PERSON.test("Pokémon RUN 30"));
});

import { seriesName, mergeWorld as mergeW } from "../scripts/importer/world.mjs";
test("a long headline is shortened to the series name", () => {
  assert.equal(seriesName("Ready, set, GO! Join the Pokémon RUN 30 event near you!"), "Pokémon RUN 30");
  assert.equal(seriesName("Pokémon RUN 30"), "Pokémon RUN 30");
  assert.equal(seriesName("GO Wild Area: Sendai"), "GO Wild Area: Sendai");
});
test("two entries whose names slug the same still get different ids", () => {
  const e = (place, start) => ({ name: "A very long event name that is the same for every stop of the tour here", place, start, end: start, source: "x", url: "u" + place });
  const out = mergeW([e("Manila", "2026-10-03"), e("Taipei", "2026-10-17")], { x: "X" });
  assert.equal(new Set(out.map(o => o.id)).size, out.length);
});


test("the November GO Pass Leek Duck rank table is watched, matched exactly and parsed", () => {
  const watch = JSON.parse(readFileSync(new URL("../data/watch-pages.json", import.meta.url), "utf8"));
  const data = JSON.parse(readFileSync(new URL("../public/data.json", import.meta.url), "utf8"));
  const url = "https://leekduck.com/events/go-pass-november-2026/";
  assert.ok(watch.pages.some(p => String(p.url || "").replace(/\/?$/, "/") === url), "the rendered rank source stays on the importer watch list");

  const event = data.events.find(e => e.id === "gopassnov");
  assert.ok(event, "the November GO Pass event exists");
  assert.ok(event.detailIds.includes("leekduck:go-pass-november-2026"), "the source page is mapped by its exact Leek Duck detail ID");

  const html = '<html><head><meta property="og:title" content="GO Pass: November | Leek Duck"></head><body><main>' +
    '<h1>GO Pass: November</h1>' +
    '<p>From Tuesday, November 3, 2026, at 10:00 a.m. to Tuesday, December 1, 2026, at 10:00 a.m. local time.</p>' +
    '<h2>GO Pass: November</h2>' +
    '<table><tr><th>RANK</th><th>BASIC</th><th>DELUXE</th></tr>' +
    '<tr><td>RANK</td><td>100</td><td>Groudon (Level 20)</td><td>PokéCoin ×200</td></tr>' +
    '<tr><td>RANK</td><td>101</td><td>Stardust ×50</td><td>Stardust ×100</td></tr></table>' +
    '</main></body></html>';
  const lines = htmlToLines(html);
  const page = { source: "leekduck", url, title: pageTitle(html), fields: extractFields(lines), lines };
  const match = pickEvent(page, [{
    id: event.id, t: event.t, link: event.sourceUrl, start: event.s, end: event.e, detailIds: event.detailIds
  }]);
  assert.equal(match?.event.id, "gopassnov");
  assert.equal(match?.how, "detail-id");
  assert.ok(page.fields.tickets.includes("Rank 100: Free: Groudon (Level 20) | Deluxe: PokéCoin ×200"));
  assert.ok(page.fields.tickets.includes("Rank 101: Free: Stardust ×50 | Deluxe: Stardust ×100"));
});

test("GO Pass rank rows: Leek Duck's parsed table wins over another source's prose rank lines", () => {
  const empty = { bonuses: [], featured: [], raids: [], eggs: [], research: [], shiny: [], moves: [], costumes: [], dates: [] };
  const m = mergeSources([
    { source: { id: "leekduck", name: "Leek Duck", trust: "community" }, fields: { ...empty, tickets: ["Rank 77: Free: Gimmighoul Candy ×5 | Deluxe: Gimmighoul Candy ×20", "Rank 78: Free: Gimmighoul Candy ×5 | Deluxe: Gimmighoul Candy XL ×10"] } },
    { source: { id: "hub", name: "Pokémon GO Hub", trust: "community" }, fields: { ...empty, tickets: ["Rank 77: Free: 5 × Gimmighoul Candy | Deluxe: 520 × Gimmighoul Candy", "Rank 25: Half hatch distance for eggs incubated during the event", "Upgrade to the Deluxe pass for US$14.99"] } }
  ]);
  const ranks = m.fields.tickets.filter(x => /^Rank \d+/.test(x.text));
  assert.deepEqual(ranks.map(x => x.text), ["Rank 77: Free: Gimmighoul Candy ×5 | Deluxe: Gimmighoul Candy ×20", "Rank 78: Free: Gimmighoul Candy ×5 | Deluxe: Gimmighoul Candy XL ×10"]);
  assert.ok(m.fields.tickets.some(x => /US\$14\.99/.test(x.text)), "non-rank ticket lines from other sources are kept");
  // Without a Leek Duck table the other source's lines are still kept (nothing is invented or dropped).
  const hubOnly = mergeSources([{ source: { id: "hub", name: "Hub", trust: "community" }, fields: { ...empty, tickets: ["Rank 25: Half hatch distance"] } }]);
  assert.equal(hubOnly.fields.tickets.filter(x => /^Rank 25/.test(x.text)).length, 1);
});

// Regression: the Mexico City Wild Area write-up (Nov 6-8) was merged into the global Into the Wild record (Nov 9-13),
// so Into the Wild showed Mexico City tickets, dates and "Choose one day" lines.
const wildEvents = [
  { id: "leekduck:into-the-wild-2026", t: "Into the Wild 2026", link: "https://leekduck.com/events/into-the-wild-2026/", start: "2026-11-09T10:00:00.000", end: "2026-11-13T20:00:00.000", detailIds: [] },
  { id: "leekduck:pokemon-go-wild-area-2026-global", t: "Pokémon GO Wild Area 2026: Global", link: "https://leekduck.com/events/pokemon-go-wild-area-2026-global/", start: "2026-11-14T10:00:00.000", end: "2026-11-15T18:00:00.000", detailIds: [] },
  { id: "sendai", t: "GO Wild Area: Sendai", link: "https://pokemongo.com/en/gowildarea/sendai", start: "2026-11-06T10:00", end: "2026-11-08T18:00", detailIds: ["leekduck:pokemon-go-wild-area-2026-sendai-japan"] }
];
const mexicoPage = {
  source: "leekduck", url: "https://leekduck.com/events/pokemon-go-wild-area-2026-mexico-city/", title: "Pokémon GO Wild Area 2026: Mexico City",
  fields: { dates: ["Dates: November 6, 7, or 8, 2026 Time: 10:00 a.m. – 6:00 p.m. local time (UTC−6) Location: Mexico City, Mexico", "Choose one day: November 6, 7, or 8. Mexico City ticket prices are subject to applicable taxes and fees."] },
  lines: [
    { text: "Dates: November 6, 7, or 8, 2026 Time: 10:00 a.m. – 6:00 p.m. local time (UTC−6) Location: Mexico City, Mexico" },
    { text: "This feature becomes more widely available starting with Into the Wild on November 9 ." },
    { text: "November 9, 2026, at 10:00 a.m. local time: The GO Wild Area 2026 Special Background and all previous backgrounds become available." }
  ]
};
test("a Mexico City Wild Area page never matches Into the Wild or the Global event", () => {
  assert.equal(pickEvent(mexicoPage, wildEvents), null, "no event for Mexico City: it stays its own in-person entry");
  // Even without any dates, the place in the title keeps it out of an event whose name has no such place.
  assert.equal(pickEvent({ ...mexicoPage, fields: {}, lines: [] }, wildEvents), null);
});
test("the Into the Wild page still matches Into the Wild, and Sendai keeps its own page", () => {
  const itw = { source: "leekduck", url: "https://leekduck.com/events/into-the-wild-2026/", title: "Into the Wild 2026", fields: { dates: ["Dates: November 9 to 13, 2026"] }, lines: [] };
  assert.equal(pickEvent(itw, wildEvents).event.id, "leekduck:into-the-wild-2026");
  const sendai = { source: "leekduck", url: "https://leekduck.com/events/pokemon-go-wild-area-2026-sendai-japan/", title: "Pokémon GO Wild Area 2026: Sendai • Tohoku", fields: { dates: ["Dates: November 6, 7, or 8, 2026"] }, lines: [] };
  assert.equal(pickEvent(sendai, wildEvents).event.id, "sendai");
});
test("a page's own Dates line decides the date overlap, not later events it mentions", () => {
  const ev = [{ id: "e1", t: "Wild Area Global", start: "2026-11-09T10:00", end: "2026-11-13T20:00", detailIds: [], link: "" }];
  const page = { source: "official", url: "https://example.invalid/x/", title: "Wild Area Global", fields: { dates: ["Dates: November 6, 7, or 8, 2026", "starting with Into the Wild on November 9"] }, lines: [] };
  assert.equal(pickEvent(page, ev), null);
});
test("separate ticketed days are read as one window", async () => {
  const { parseDateRange } = await import("../scripts/importer/world.mjs");
  assert.deepEqual(parseDateRange("Choose one day: November 6, 7, or 8. Mexico City tickets", 2026), { start: "2026-11-06", end: "2026-11-08" });
  assert.deepEqual(parseDateRange("October 24 and 25, 2026", 2026), { start: "2026-10-24", end: "2026-10-25" });
});

test("research rewards: an item bounded by its repeated quantity does not swallow the next encounter (Leek Duck flattened table)", () => {
  const f = extractFields('<h2>Field Research</h2><p>Win a raid POSSIBLE REWARDS Dratini Max CP 430 Min CP 397 ×2 Rare Candy ×2 Scyther Max CP 1160 Min CP 1104</p><p>Catch 3 Pawniard POSSIBLE REWARDS Pawniard Max CP 614 Min CP 574 ×5 Great Ball ×5 ×2 Ultra Ball ×2 ×2 Pinap Berry ×2 ×500 Stardust ×500</p>');
  assert.deepEqual(f.researchTasks[0].rewards.map(r => [r.type, r.name, r.quantity]), [["encounter", "Dratini", 1], ["item", "Rare Candy", 2], ["encounter", "Scyther", 1]]);
  assert.equal(f.researchTasks[0].rewards[2].cpMax, 1160);
  assert.deepEqual(f.researchTasks[1].rewards.map(r => r.name + ":" + r.quantity), ["Pawniard:1", "Great Ball:5", "Ultra Ball:2", "Pinap Berry:2", "Stardust:500"]);
});

test("a page linked from a feed-derived twin is attached to the curated record with the same name and dates", () => {
  const evs = [
    { id: "leekduck:into-the-wild-2026", t: "Into the Wild 2026", link: "https://leekduck.com/events/into-the-wild-2026/", start: "2026-11-09T10:00", end: "2026-11-13T20:00" },
    { id: "into", t: "Into the Wild", link: "https://pokemongo.com/news/into-the-wild-2026", start: "2026-11-09T10:00", end: "2026-11-13T20:00", curated: true },
  ];
  const hit = pickEvent({ url: "https://leekduck.com/events/into-the-wild-2026/", source: "leekduck", title: "Into the Wild", fields: {} }, evs);
  assert.equal(hit.event.id, "into");
});

test("explicit source-detail ownership beats a similarly titled feed alias during regeneration", () => {
  const alias = {
    id: "leekduck:pokemon-go-wild-area-2026-global",
    t: "Pokémon GO Wild Area 2026: Global",
    link: "https://leekduck.com/events/pokemon-go-wild-area-2026-global/",
    start: "2026-11-14T10:00", end: "2026-11-15T18:00", detailIds: []
  };
  const curated = {
    id: "wag", t: "GO Wild Area: Global",
    link: "https://pokemongo.com/en/gowildarea/global/",
    start: "2026-11-14T10:00", end: "2026-11-15T18:00",
    detailIds: [alias.id], curated: true
  };
  // This official regional meetups write-up previously got attached to the
  // Leek Duck-namespaced alias, leaving an empty duplicate alongside wag.
  const article = {
    source: "official",
    url: "https://pokemongo.com/news/community-meetups-go-wild-area-2026-details-asia-pacific/",
    title: alias.t, fields: {}, lines: []
  };
  assert.equal(pickEvent(article, [alias, curated]).event.id, "wag",
    "exact curated detail-ID ownership must beat a source-derived alias title");
  const other = {...curated, id: "unrelated", detailIds: []};
  assert.equal(pickEvent(article, [alias, other]).event.id, alias.id,
    "do not borrow a different event without explicit source ownership");
});

test("Minior Showers source research table yields explicit tasks without treating the total as a task", () => {
  // Regression for Leonid and Orionids GO Hub tables in event-details.json.
  const fields = extractFields([
    { text: "Timed Research", t: "h" },
    { text: "Task | Rewards", t: "p" },
    { text: "Claim Reward! | 1 × Star Piece", t: "p" },
    { text: "Use a Star Piece | 7740 × Stardust", t: "p" },
    { text: "Rewards | 77,400 × Stardust", t: "p" },
  ]);
  assert.deepEqual(fields.researchTasks.map(({ task, rewards }) => ({
    task,
    rewards: rewards.map(({ name, quantity }) => ({ name, quantity })),
  })), [
    { task: "Claim Reward!", rewards: [{ name: "Star Piece", quantity: 1 }] },
    { task: "Use a Star Piece", rewards: [{ name: "Stardust", quantity: 7740 }] },
  ]);
});



test("repeated research rows are separate source-backed tasks, but matching sources do not multiply them", () => {
  // Both Minior Shower research pages list five identical Use a Star Piece
  // rows in the regular 1/1 stage. These are five tasks, not one duplicated
  // piece of article prose. Completion rewards must never become tasks.
  const rows = [
    { text: "Minior Shower Timed Research (1/1)", t: "h" },
    { text: "Task | Rewards", t: "p" },
    { text: "Claim Reward! | 1 × Star Piece", t: "p" },
    ...Array.from({ length: 5 }, () => ({
      text: "Use a Star Piece | 7740 × Stardust", t: "p"
    })),
    { text: "Rewards | 77,400 × Stardust", t: "p" },
    { text: "Bonus Timed Research (1/1)", t: "h" },
    { text: "Task | Rewards", t: "p" },
    { text: "Claim Reward! | 1 × Star Piece", t: "p" },
    { text: "Use a Star Piece | 774 × Stardust", t: "p" },
    { text: "Rewards | 1000000 × Stardust", t: "p" },
  ];
  const source = extractFields(rows);
  const regular = source.researchTasks.filter(t => t.task === "Use a Star Piece" &&
    t.rewards.some(r => r.name === "Stardust" && r.quantity === 7740));
  assert.equal(regular.length, 5, "every identical published row is a distinct task");
  assert.deepEqual(regular.map(t => t.occurrence), [1, 2, 3, 4, 5]);
  assert.equal(source.researchTasks.length, 8, "main and bonus research contain eight individual tasks");
  assert.equal(source.researchTasks.filter(t => /reward/i.test(t.task) && /^Rewards$/i.test(t.task)).length, 0);

  const merged = mergeSources([
    { source: { id: "hub", name: "GO Hub", trust: "community", url: "https://example.org/minior" }, fields: source },
    { source: { id: "second", name: "Independent source", trust: "community", url: "https://example.org/other" }, fields: extractFields(rows) }
  ]);
  assert.equal(merged.researchTasks.length, 8,
    "two matching write-ups must corroborate eight tasks, not create sixteen");
  const mergedRegular = merged.researchTasks.filter(t => t.task === "Use a Star Piece" &&
    t.rewards.some(r => r.quantity === 7740));
  assert.deepEqual(mergedRegular.map(t => t.occurrence), [1, 2, 3, 4, 5]);
  assert.ok(merged.researchTasks.every(t => t.status === "corroborated" && t.sourceRefs.length === 2));
});

test("Hub event articles use an exact detail ID and do not become duplicate Minior events", () => {
  const data = JSON.parse(readFileSync("public/data.json", "utf8"));
  const curated = data.events.filter(e => ["minior", "minior2", "minior3"].includes(e.id))
    .map(e => ({id:e.id,t:e.t,start:e.s,end:e.e,link:e.sourceUrl,detailIds:e.detailIds,curated:true}));
  const cases = [
    ["https://pokemongohub.net/post/event/minior-showers-leonid-november-2026/", "Minior Showers: Leonid (November 2026)", "November 14, 2026", "minior2"],
    ["https://pokemongohub.net/post/event/minior-showers-orionids-october-2026/", "Minior Showers: Orionids (October 2026)", "October 19, 2026", "minior"]
  ];
  for (const [url,title,date,id] of cases) {
    const page = {source:"hub",url,title,fields:{dates:[date]},lines:[]};
    const matched = pickEvent(page,curated);
    assert.equal(matched?.event.id,id,url);
    assert.equal(matched?.how,"detail-id",url);
    assert.equal(pickEvent({...page,fields:{dates:["August 1, 2027"]}},curated),null,"a mismatched date must never win on source ID");
  }
  assert.equal(pickEvent({source:"hub",url:"https://evil.example/post/event/minior-showers-leonid-november-2026/",title:"Unknown event",fields:{}},curated),null,"external hosts cannot impersonate a known source ID");
});


test("canonical Minior research retains sourced tasks across optional bonus tracks", () => {
  const data = JSON.parse(readFileSync("public/data.json", "utf8"));
  const details = JSON.parse(readFileSync("public/event-details.json", "utf8")).events;
  for (const id of ["minior", "minior2"]) {
    const event = data.events.find(e => e.id === id), detail = details[id];
    assert.ok(event && detail, id);
    const tasks = detail.researchTasks || [];
    if (id === "minior2" && tasks.length === 0) {
      // Leek Duck's own Leonids page says "No Timed Research" (Hub carries none in its main content), so the source-denies rule may
      // legitimately empty this event. That is accepted ONLY with evidence: the retention report must say so, or must show nothing was
      // being retained (retention reports every event that had old tasks and an empty merge, so no entry means none were lost this run).
      // Orionids ("minior") keeps the full invariant below.
      const report = JSON.parse(readFileSync("data/importer-report.json", "utf8"));
      const entry = (report.researchRetention || []).find(r => r.id === id);
      if (entry) assert.deepEqual([entry.retained, entry.reason], [false, "source-denies"], id + ": research vanished without a source-denies report entry");
      assert.equal(detail.researchParseWarning, undefined, id + ": an emptied event must not still claim its research was retained");
      assert.equal(detail.researchRetainedAt, undefined, id + ": an emptied event must not carry a retention stamp");
      continue;
    }
    assert.ok(tasks.length >= 2, id + " must retain published research tasks");
    // GO Hub now publishes a regular track plus an optional bonus track.
    // A source refresh can legitimately add new task/reward variants, so the
    // importer must not pin the snapshot to exactly two tasks.
    for (const [task, reward, amount] of [
      ["Claim Reward!", "Star Piece", 1], ["Use a Star Piece", "Stardust", 7740]
    ]) {
      assert.ok(tasks.some(t => t.task === task && t.rewards?.some(r => r.name === reward && r.quantity === amount)),
        id + ": missing sourced task " + task + " / " + amount + " " + reward);
    }
    assert.equal(new Set(tasks.map(t => JSON.stringify([t.category, t.task, t.rewards, t.occurrence || 1]))).size, tasks.length,
      id + " must not duplicate identical tasks within one named research track");
    assert.ok(tasks.every(t => t.eventId === id && t.eventWindow.start === event.s && t.eventWindow.end === event.e), id);
    assert.ok(tasks.every(t => t.status === "single" && t.sourceRefs.some(s => s.id === "hub" && s.url.includes("pokemongohub.net/post/event/"))), id);
    assert.ok(!tasks.some(t => /^rewards?$/i.test(t.task)), "total reward is not a task");
  }
});

// Contract: a fetched page with a missing or unhealthy research diagnostic is "unknown" and
// retains the snapshot; a fully read page showing no research only removes it once that absence persisted 7+ days.
// Full coverage lives in importer-research-retention.test.mjs.
test("a research snapshot survives unless a fully healthy source parse proves it removed, and no new tasks replaced it", () => {
  const hub = {id:"hub",url:"https://pokemongohub.net/post/event/minior-showers-leonid-november-2026/"};
  const task = {task:"Use a Star Piece",category:"timed",rewards:[{name:"Stardust",quantity:7740}],sourceRefs:[hub],checkedAt:"2026-11-11"};
  const before={minior2:{name:"Minior Showers: Leonids",researchTasks:[task]}};
  const blank=()=>({minior2:{name:"Minior Showers: Leonids",researchTasks:[]}});
  const missing=new Map([["minior2",{results:[{source:{url:"https://leekduck.com/events/minior-showers-leonids-2026/"}}]}]]);
  assert.deepEqual(preserveUnfetchedResearchTasks(blank(),before,missing).minior2.researchTasks,[task]);
  const fetched=new Map([["minior2",{results:[{source:hub}]}]]);
  assert.deepEqual(preserveUnfetchedResearchTasks(blank(),before,fetched).minior2.researchTasks,[task],"fetched without a health diagnostic is unknown, so retained");
  const healthy=new Map([["minior2",{results:[{source:hub,fields:{researchParse:{status:"none"}}}]}]]);
  assert.deepEqual(preserveUnfetchedResearchTasks(blank(),before,healthy,{now:"2026-11-15T00:00:00Z"}).minior2.researchTasks,[task],"absence of recognised research is unknown on first sight, so retained");
  const persisted={minior2:{...before.minior2,researchRetainedAt:"2026-11-01T00:00:00Z"}};
  assert.deepEqual(preserveUnfetchedResearchTasks(blank(),persisted,healthy,{now:"2026-11-15T00:00:00Z"}).minior2.researchTasks,[],"absence that persisted 7+ days after retention began is confirmed removal");
  const incomplete=new Map([["minior2",{results:[{source:hub,fields:{researchParse:{status:"incomplete"}}}]}]]);
  assert.deepEqual(preserveUnfetchedResearchTasks(blank(),before,incomplete).minior2.researchTasks,[task]);
  const fresh=blank();fresh.minior2.researchTasks=[{task:"Changed official task"}];
  assert.deepEqual(preserveUnfetchedResearchTasks(fresh,before,missing).minior2.researchTasks,[{task:"Changed official task"}]);
  assert.deepEqual(preserveUnfetchedResearchTasks({minior2:{name:"Unrelated Event",researchTasks:[]}},before,missing).minior2.researchTasks,[]);
});

// RES-1 (Dec 2026 audit): the official "Choose Your Path ... during Daydream Destinations!" post (15-21 Dec) title-matched the
// season and became the season record's only source, with the CYP dates and banner.
test("a page dated inside a short part of a season never attaches to the season record", () => {
  const season = { id: "leekduck:season-25-daydream-destinations", t: "Daydream Destinations", link: "https://leekduck.com/events/season-25-daydream-destinations/", start: "2026-12-01T10:00", end: "2027-03-01T10:00", detailIds: [] };
  const cyp = { id: "cyp1", t: "Choose Your Path: Daydream Destinations (December)", link: "https://pokemongo.com/news/choose-your-path-daydream-destinations-2026/", start: "2026-12-15T10:00", end: "2026-12-21T20:00", detailIds: ["leekduck:choose-your-path-daydream-destinations-2026-12-15"], curated: true };
  const page = { source: "official", url: "https://pokemongo.com/news/choose-your-path-daydream-destinations-2027/", title: "Choose your path during Daydream Destinations!",
    fields: { dates: ["Tuesday, December 15, at 10:00 a.m. to Monday, December 21, at 8:00 p.m. local time"] } };
  assert.equal(pickEvent(page, [season]), null, "no CYP record: the page stays unmatched (its own announcement), never the season");
  assert.equal(pickEvent({ ...page, url: cyp.link }, [season, cyp]).event.id, "cyp1", "the CYP record that links the page gets it");
  const ownPage = { ...page, url: "https://pokemongo.com/news/daydream-destinations-season/", title: "Daydream Destinations", fields: { dates: ["December 1, 2026, at 10:00 a.m. to March 1, 2027, at 10:00 a.m. local time"] } };
  assert.equal(pickEvent(ownPage, [season, cyp]).event.id, season.id, "the season's own post (its full window) still matches the season");
  const shortEvent = { id: "z", t: "Zorua Community Day", start: "2026-11-20T14:00", end: "2026-11-22T17:00" };
  assert.equal(pickEvent({ url: "https://z.test/p/", title: "Zorua Community Day", fields: { dates: ["November 21, 2026"] } }, [shortEvent]).event.id, "z", "short events keep the plain overlap rule");
});

// RES-7 (Dec 2026 audit): duplicates of December Community Day and a stale "Max Battle Day" whose Leek Duck page redirects.
import { absorbedRecord } from "../scripts/importer/run.mjs";
import { stripSiteSuffix } from "../scripts/importer/text.mjs";
import { createRequire } from "node:module";
const { buildCatalogue } = createRequire(import.meta.url)("../scripts/event-experience/build-catalogue.cjs");
test("official page titles lose the ' — Pokémon GO' suffix, and og:title wins in either attribute order", () => {
  const raw = "Celebrate the year with every Pokémon from Community Days in 2026! — Pokémon GO";
  assert.equal(stripSiteSuffix(raw), "Celebrate the year with every Pokémon from Community Days in 2026!");
  assert.equal(pageTitle(`<html><head><title>${raw}</title></head></html>`), "Celebrate the year with every Pokémon from Community Days in 2026!");
  assert.equal(pageTitle(`<html><head><meta content="December Community Day" property="og:title"><title>${raw}</title></head></html>`), "December Community Day");
  assert.equal(pageTitle("<title>Zorua Community Day | Leek Duck</title>"), "Zorua Community Day");
});
test("an unlisted entry whose page redirects to a page read into another event is a duplicate, not kept", () => {
  const stale = { name: "Max Battle Day", sources: [{ id: "leekduck", url: "https://leekduck.com/events/max-battle-day-december-2026/" }] };
  const claimedUrls = new Set(["https://leekduck.com/events/gigantamax-inteleon-max-battle-day-2026/"]);
  const redirects = new Map([["https://leekduck.com/events/max-battle-day-december-2026/", "https://leekduck.com/events/gigantamax-inteleon-max-battle-day-2026/"]]);
  assert.equal(absorbedRecord(stale, "leekduck:max-battle-day-december-2026", { claimedUrls, redirects }), true);
  assert.equal(absorbedRecord(stale, "leekduck:max-battle-day-december-2026", { claimedUrls }), false, "no redirect seen: kept");
  assert.equal(absorbedRecord(stale, "x", { claimedUrls: new Set(), redirects }), false, "a redirect to a page no event read proves nothing");
  assert.equal(absorbedRecord({ ...stale, sources: [] }, "x", { claimedUrls, redirects }), false);
});
test("the catalogue drops a retained source-details twin once its detail is gone and its page belongs to a current event", () => {
  const cdUrl = "https://pokemongo.com/news/community-day-december-2026/", ldCd = "https://leekduck.com/events/december-communityday2026/";
  const curated = { id: "deccd", t: "December Community Day", s: "2026-12-12T14:00", e: "2026-12-13T17:00", sourceUrl: cdUrl, detailIds: ["leekduck:december-communityday2026"] };
  const src = url => ({ id: url.includes("leekduck") ? "leekduck" : "official", name: "src", url });
  const machampUrl = "https://leekduck.com/events/go-wild-area-gigantamax-machamp-power-up-timed-research/";
  const dated = (id, title, sources, start, end) => ({ id, name: title, lifecycle: "announced", detailIds: [id], sources, schedule: { start, end, timeBasis: "player-local" } });
  const into = { id: "into", t: "Into the Wild", s: "2026-11-09T10:00", e: "2026-11-13T20:00", sourceUrl: "https://pokemongo.com/news/into-the-wild-2026/" };
  const before = buildCatalogue({ data: { events: [curated, into] }, details: { events: {
    into: { name: "Into the Wild", sources: [src(into.sourceUrl), src(machampUrl)] },
    deccd: { name: "December Community Day", sources: [src(cdUrl), src(ldCd)] },
    "official:community-day-december-2026": { name: "Celebrate the year", normalizedEvent: dated("official:community-day-december-2026", "Celebrate the year", [src(cdUrl)], "2026-12-12T14:00", "2026-12-13T17:00") },
    "leekduck:max-battle-day-december-2026": { name: "Max Battle Day", normalizedEvent: dated("leekduck:max-battle-day-december-2026", "Max Battle Day", [src("https://leekduck.com/events/max-battle-day-december-2026/")], "2026-12-05T14:00", "2026-12-05T17:00") },
    "leekduck:go-wild-area-gigantamax-machamp-power-up-timed-research": { name: "GO Wild Area: Gigantamax Machamp Power Up! Timed Research", normalizedEvent: dated("leekduck:go-wild-area-gigantamax-machamp-power-up-timed-research", "GO Wild Area: Gigantamax Machamp Power Up! Timed Research", [src(machampUrl)], "2026-11-06T10:00", "2026-11-15T23:59") },
    "leekduck:undated-twin": { name: "Undated", sources: [src(cdUrl)] },
    "leekduck:raidhour20261014": { name: "Dialga Raid Hour", sources: [src("https://leekduck.com/events/raidhour20261014/")] } } } });
  const ids = result => result.events.map(e => e.eventId);
  assert.ok(ids(before).includes("official:community-day-december-2026"));
  const inteleon = { id: "inteleon", t: "Gigantamax Inteleon Max Battle Day", s: "2026-12-05T14:00", e: "2026-12-05T17:00", sourceUrl: "https://leekduck.com/events/gigantamax-inteleon-max-battle-day-2026/" };
  const after = buildCatalogue({ previous: before, data: { events: [curated, inteleon, into] }, details: { events: {
    deccd: { name: "December Community Day", sources: [src(cdUrl), src(ldCd)] },
    into: { name: "Into the Wild", sources: [src(into.sourceUrl), src(machampUrl)] },
    inteleon: { name: "Gigantamax Inteleon Max Battle Day", sources: [src(inteleon.sourceUrl)] } } },
    redirects: { "https://leekduck.com/events/max-battle-day-december-2026/": inteleon.sourceUrl } });
  const byId = id => after.events.find(e => e.eventId === id);
  assert.ok(!ids(after).includes("official:community-day-december-2026"), "its page is now Community Day's: one event, not two");
  assert.ok(byId("deccd").aliases.includes("official:community-day-december-2026"), "the old ID still resolves, to Community Day");
  assert.ok(!ids(after).includes("leekduck:max-battle-day-december-2026"), "its page redirects to the Inteleon event's page");
  assert.ok(byId("inteleon").aliases.includes("leekduck:max-battle-day-december-2026"));
  assert.ok(ids(after).includes("leekduck:raidhour20261014"), "a past record whose page no current event holds stays as history");
  assert.ok(ids(after).includes("leekduck:go-wild-area-gigantamax-machamp-power-up-timed-research"), "a Timed Research with its own page and window is kept, though Into the Wild cites the page (review ENG-6)");
  assert.ok(ids(after).includes("leekduck:undated-twin"), "a record with no dates never folds on a shared page alone");
  assert.ok(ids(after).includes("deccd") && ids(after).includes("inteleon"));
});

test('a verified publisher redirect can rename and reschedule a dated event while keeping its old ID', () => {
  const oldId = 'leekduck:synthetic-previous', newId = 'leekduck:synthetic-rescheduled';
  const page = id => 'https://leekduck.com/events/' + id.split(':')[1] + '/';
  const detail = (eventId, title, day) => ({ name: title, normalizedEvent: {
    schemaVersion: 1, eventId, title, family: 'community-day', lifecycle: 'announced',
    sources: [{ name: 'Leek Duck', url: page(eventId) }],
    schedule: { timeBasis: 'player-local', start: day + 'T14:00', end: day + 'T17:00' }
  } });
  const published = events => ({ updated: '2027-06-01T00:00:00Z', events });
  const first = detail(oldId, 'Synthetic Summer Community Day', '2027-06-12');
  const next = detail(newId, 'Synthetic Weekend Community Day', '2027-07-10');
  const previous = buildCatalogue({ details: published({ [oldId]: first }) });
  const details = published({ [newId]: next });
  const redirects = { [page(oldId)]: page(newId) };
  const moved = buildCatalogue({ previous, details, redirects });
  assert.deepEqual(moved.events.map(e => e.eventId), [newId]);
  assert.deepEqual(moved.events[0].aliases, [oldId]);
  assert.deepEqual(moved.events[0].internalValidation.verifiedRedirectAliases, [oldId]);
  assert.equal(moved.events[0].title, next.name);
  assert.equal(moved.events[0].schedule.start, '2027-07-10T14:00');
  const rebuilt = buildCatalogue({ previous: moved, details });
  assert.deepEqual(rebuilt.events[0].internalValidation.verifiedRedirectAliases, [oldId]);
  const unverified = buildCatalogue({ previous, details, redirects: { [page(oldId)]: 'https://leekduck.com/events/' } });
  assert.deepEqual(unverified.events.map(e => e.eventId), [oldId, newId]);
  const both = published({ [oldId]: detail(oldId, next.name, '2027-07-10'), [newId]: next });
  const separate = buildCatalogue({ previous: rebuilt, details: both });
  assert.deepEqual(separate.events.map(e => e.eventId), [oldId, newId]);
  assert.deepEqual(separate.warnings, [{ kind: 'ambiguous-source-occurrences', eventIds: [oldId, newId], sourcePages: [page(oldId).slice(0,-1), page(newId).slice(0,-1)] }]);
});

// RES-3 / RES-5 (Dec 2026 audit): Tropical Paradise lost Frillish, and Pyukumuku's debut and Shiny claims were dropped.
import { extractEncounters, mergeEncounters } from "../scripts/importer/encounters.mjs";
test("gendered names and a tier label preserve the exact raid identities", () => {
  const dex = [[50, "Diglett", 1], [592, "Frillish", 5], [769, "Sandygast", 7], [771, "Pyukumuku", 7]];
  const official = extractEncounters([{ t: "h", level: 2, text: "Raids" }, { t: "p", text: "One-Star Raids Alolan Diglett* Female Frillish* Male Frillish* Sandygast*" }], { dex });
  const keys = official.pokemon.map(p => p.key);
  assert.ok(keys.includes("592:female:none") && keys.includes("592:male:none"));
  assert.ok(!keys.includes("592:base:none"));
  assert.ok(keys.includes("769:base:none"));
  assert.equal(official.encounters.filter(e => /^592:(female|male):none$/.test(e.identityKey)).length, 2);
  assert.ok(official.encounters.every(e => e.method === "raid"));
  const noHeading = extractEncounters([{ t: "p", text: "One-Star Raids Female Frillish* Sandygast*" }], { dex });
  assert.deepEqual(noHeading.pokemon.map(p => p.key).sort(), ["592:female:none", "769:base:none"], "the line's own tier label is the raid evidence");
  const leek = extractEncounters([{ t: "h", level: 2, text: "Raids" }, { t: "li", text: "Frillish (Female) 100% IV CP Level 20 718 Level 25 898 Weather boosted in" }], { dex });
  assert.deepEqual(leek.pokemon.map(p => p.key), ["592:female:none"]);
  assert.deepEqual(extractEncounters([{ t: "h", level: 2, text: "Raids" }, { t: "li", text: "Female Pikachu" }], { dex }).pokemon, [], "unknown species stay prose");
});
test("a singular 'makes its Pokémon GO debut' sentence sets debut, and 'it can be Shiny' sets Shiny, for that Pokémon only", () => {
  const dex = [[592, "Frillish", 5], [771, "Pyukumuku", 7]];
  const lines = [
    { t: "p", text: "Pyukumuku, originally discovered in the Alola region, makes its Pokémon GO debut. It will be available in three-star raids and from the event GO Pass, and it can be Shiny if you’re lucky!" },
    { t: "h", level: 2, text: "Raids" }, { t: "li", text: "Pyukumuku" }, { t: "li", text: "Frillish" },
    { t: "p", text: "The following Pokémon first discovered in the Alola region will make its Pokémon GO debut in raids and via the GO Pass." }
  ];
  const got = extractEncounters(lines, { dex }), by = key => got.pokemon.find(p => p.key === key);
  assert.equal(by("771:base:none").debut, true);
  assert.equal(by("771:base:none").shiny, "yes");
  assert.equal(by("592:base:none").debut, null, "unnamed claims stay prose");
  assert.equal(by("592:base:none").shiny, "unknown");
  const merged = mergeEncounters([{ fields: { eventEncounters: got } }, { fields: { eventEncounters: extractEncounters([{ t: "h", level: 2, text: "Raids" }, { t: "li", text: "Pyukumuku" }], { dex }) } }]);
  assert.equal(merged.pokemon.find(p => p.key === "771:base:none").debut, true, "a second source without the claim does not erase it");
  const notShiny = extractEncounters([{ t: "p", text: "Pyukumuku makes its Pokémon GO debut, but it will not be Shiny. Trainers ask if it can be Shiny." }, ...lines.slice(1, 3)], { dex });
  assert.equal(notShiny.pokemon[0].shiny, "unknown");
});

// RES-4 (Dec 2026 audit): real rows from public/event-details.json that are page furniture, not event facts.
import { isJunkRow, isMoveStatRow } from "../scripts/importer/extract.mjs";
test("junk rows are dropped from fields and move stats go to moves; real content stays", () => {
  const lines = [
    { t: "h", text: "Super Max Debut" },
    { t: "p", text: "Starting with the Tropical Paradise event, you’ll be able to increase Mega Slowbro’s Mega Level all the way up to Super Max Level for the first time!" },
    { t: "li", text: "Trainer Battles : 45 power and guaranteed chance to decrease the opponent’s Attack by one stage." },
    { t: "li", text: "Raid Battles : 160 power" },
    { t: "h", text: "Raids" },
    { t: "li", text: "Frillish (Female) 100% IV CP Level 20 718 Level 25 898 Weather boosted in" },
    { t: "li", text: "Modern Jacket Machamp 100% IV CP Level 20 1746 Level 25 2183 Weather boosted in Counters" },
    { t: "p", text: "Pyukumuku will appear in three-star raids during the event." },
    { t: "h", text: "Timed Research" },
    { t: "li", text: "??? REWARD ×? Rare Candy ×?" },
    { t: "p", text: "Learn more here ." },
    { t: "p", text: "—The Pokémon GO team" },
    { t: "h", text: "Hisuian Sliggoo and Hisuian Goodra Debut" }
  ];
  const f = extractFields(lines);
  const all = Object.entries(f).filter(([, v]) => Array.isArray(v)).flatMap(([k, v]) => v.map(x => [k, typeof x === "string" ? x : x.task]));
  for (const junk of ["Super Max Debut", "Frillish (Female) 100% IV CP Level 20 718 Level 25 898 Weather boosted in", "??? REWARD ×? Rare Candy ×?", "Learn more here .", "—The Pokémon GO team"])
    assert.ok(!all.some(([, text]) => text === junk), junk);
  assert.ok(f.moves.includes("Raid Battles : 160 power") && !f.featured.includes("Raid Battles : 160 power"), "move stats belong to moves");
  assert.ok(f.featured.some(x => x.startsWith("Starting with the Tropical Paradise event")), "real prose under the debut heading stays");
  assert.ok(f.raids.includes("Pyukumuku will appear in three-star raids during the event."));
  assert.ok(f.featured.includes("Hisuian Sliggoo and Hisuian Goodra Debut"), "a debut heading that names Pokémon stays");
  for (const real of ["Mega Slowbro’s Mega Level can now reach Super Max Level.", "Shiny Greavard makes its debut. You can evolve it into Shiny Houndstone.", "Mega-Evolved Pokémon Debut in Super Mega Raids on Saturday", "Increased chance to encounter Shiny Electrike."])
    assert.equal(isJunkRow(real), false, real);
  assert.equal(isMoveStatRow("Gyms and raids: 95 power"), true);
  assert.equal(isMoveStatRow("Raid Battles will be harder"), false);
});

// Dec 2026: ticketing news showed on Today as in-person world events in Kaohsiung and South Korea.
import { isNewsNotEvent } from "../scripts/importer/world.mjs";
import { entryFromIntlPage } from "../scripts/importer/intl.mjs";
import { announcementFromPage } from "../scripts/importer/announcements.mjs";
import { isWorldNews, redirectedInto } from "../scripts/importer/run.mjs";
test("ticketing, app and feature news never becomes a world event or an announcement", () => {
  const en = { source: "official", url: "https://pokemongo.com/news/live-events-ticketing-improvements-2026/",
    title: "A refreshed ticketing experience is here—just in time for Pokémon GO Tour: Alola",
    lines: [{ t: "p", text: "Tickets for Pokémon GO Tour: Alola – Kaohsiung go on sale December 2, 2026. The in-person event takes place in Kaohsiung, Taiwan." }], fields: { dates: [] } };
  assert.deepEqual(entriesFromPage(en, "2026-12-01"), []);
  assert.equal(announcementFromPage({ ...en, html: "<html><body><h2>Event bonuses</h2></body></html>" }), null);
  const ko = { url: "https://pokemongo.com/ko/news/live-events-ticketing-improvements-2026/", title: "라이브 이벤트 티켓 개선", lines: [{ t: "p", text: "2026년 12월 3일 오프라인 이벤트" }] };
  assert.equal(entryFromIntlPage(ko, "2026-12-01"), null, "a non-English title is caught by its address");
  assert.equal(isNewsNotEvent("Live Events Ticketing Improvements"), true);
  assert.equal(isWorldNews({ name: "Live Events Ticketing Improvements", sources: [{ url: ko.url }] }), true);
  assert.equal(isNewsNotEvent("Pokémon GO app update: new features and improvements"), true, "an app update naming no event or place");
  // Notices about a real in-person event stay events (review ENG-1).
  assert.equal(isWorldNews({ name: "Gowildarea Global Osaka Gameplay Update", sources: [{ url: "https://pokemongo.com/news/gowildarea-global-2026-osaka-gameplay-update/" }] }), false);
  for (const [real, url] of [["Notice Regarding Gameplay in Osaka During Pokémon GO Wild Area: Global", "https://pokemongo.com/news/gowildarea-global-2026-osaka-gameplay-update/"],
    ["Friday experience update for Pokémon GO Wild Area: Mexico City", "https://pokemongo.com/news/gowildarea-mexicocity-friday-update/"],
    ["Improvements to GO Fest 2027: Osaka", "https://pokemongo.com/news/go-fest-2027-osaka/"],
    ["A refreshed GO Tour experience in Los Angeles", "https://pokemongo.com/news/go-tour-la-2027/"],
    ["New features at City Safari: Boston", "https://pokemongo.com/news/city-safari-boston-features/"]])
    assert.equal(isNewsNotEvent(real, url), false, real);
  for (const real of ["Pokémon GO Tour 2027: Kaohsiung", "Pokémon RUN 30: Singapore", "GO Wild Area Global Meetup: Karlsruhe", "Pokémon 30th Anniversary Mall Exploration: Jewel", "Ko Gowa Global On Site Event", "Pokémon Night Out events in Pokémon GO!: London", "Pokémon GO x ESA: London", "Festival of Lights", "GO Wild Area Stamp Rally"])
    assert.equal(isNewsNotEvent(real, "https://pokemongo.com/news/x-2026/"), false, real);
  const tour = { source: "official", url: "https://pokemongo.com/news/save-the-date-go-tour-2027/", title: "Pokémon GO Tour 2027: Kaohsiung",
    lines: [{ t: "p", text: "Pokémon GO Tour takes place in Kaohsiung, Taiwan, February 19–21, 2027." }], fields: { dates: ["February 19–21, 2027"] } };
  assert.equal(entriesFromPage(tour, "2026-12-01").length, 1, "a real in-person event still becomes an entry");
});
test("a world entry whose only page redirects to a page read into another event is dropped", () => {
  const w = { id: "w-max-battle-day-december", sources: [{ url: "https://leekduck.com/events/max-battle-day-december-2026/" }] };
  const target = "https://leekduck.com/events/gigantamax-inteleon-max-battle-day-2026/";
  const redirects = new Map([[w.sources[0].url, target]]);
  assert.equal(redirectedInto(w, { claimedUrls: new Set([target]), redirects }), true);
  assert.equal(redirectedInto(w, { claimedUrls: new Set([w.sources[0].url]), redirects: new Map() }), false, "a page read directly is not a redirect");
  assert.equal(redirectedInto(w, { claimedUrls: new Set(), redirects }), false);
});
test("og:title keeps apostrophes and entities in either attribute order; only a trailing site name is stripped", () => {
  assert.equal(pageTitle(`<meta property="og:title" content="Save the dates for next Season's Community Days! — Pokémon GO">`), "Save the dates for next Season's Community Days!");
  assert.equal(pageTitle(`<meta content="Trainer&#39;s Choice &amp; More | Leek Duck" property="og:title">`), "Trainer's Choice & More");
  assert.equal(pageTitle(`<meta property='og:title' content='Say "GO" Day'>`), 'Say "GO" Day');
  assert.equal(stripSiteSuffix("Pokémon GO Tour - Pokémon GO Fest news"), "Pokémon GO Tour - Pokémon GO Fest news");
  assert.equal(stripSiteSuffix("Max Monday — Pokémon GO"), "Max Monday");
});
test("a season page that only mentions one incidental date in its text is still the season's page (review ENG-2)", () => {
  const season = { id: "leekduck:season-25-daydream-destinations", t: "Daydream Destinations", start: "2026-12-01T10:00", end: "2027-03-01T10:00", detailIds: [] };
  const page = { source: "official", url: "https://pokemongo.com/news/daydream-destinations-season/", title: "Daydream Destinations",
    fields: { dates: [] }, lines: [{ t: "p", text: "Choose Your Path Timed Research begins December 15." }] };
  assert.equal(pickEvent(page, [season]).event.id, season.id);
});
import { redirectedToListing } from "../scripts/importer/run.mjs";
test("a redirect to a listing or home page is a gone page, not a moved one (review ENG-5)", () => {
  const off = { source: "official", url: "https://pokemongo.com/news/some-event-2026/" };
  assert.equal(redirectedToListing(off, "https://pokemongo.com/news/"), true);
  assert.equal(redirectedToListing(off, "https://pokemongo.com/"), true);
  assert.equal(redirectedToListing(off, "https://pokemongo.com/en/news/some-event-2026/"), false, "a locale move is a move");
  const ld = { source: "leekduck", url: "https://leekduck.com/events/max-battle-day-december-2026/" };
  assert.equal(redirectedToListing(ld, "https://leekduck.com/events/"), true);
  assert.equal(redirectedToListing(ld, "https://leekduck.com/events/gigantamax-inteleon-max-battle-day-2026/"), false);
});
import { probeRedirects } from "../scripts/importer/run.mjs";
test("redirect checks stay inside their time budget even when a page never answers (review ENG-4)", async () => {
  const unread = new Map([["https://leekduck.com/events/a/", "https://leekduck.com/events/a/"], ["https://leekduck.com/events/b/", "https://leekduck.com/events/b/"], ["https://leekduck.com/events/c/", "https://leekduck.com/events/c/"]]);
  const redirects = new Map(), started = Date.now();
  const never = () => new Promise(() => {});
  const each = await probeRedirects(unread, redirects, { getPage: never, budgetMs: 5000, perCheckMs: 30, delayMs: 0 });
  assert.equal(each.checked, 3, "each silent page gives up after its own short timeout");
  assert.ok(Date.now() - started < 3000);
  assert.equal(redirects.size, 0, "a page that never answers is unknown, never a redirect");
  const capped = await probeRedirects(unread, redirects, { getPage: never, budgetMs: 60, perCheckMs: 50, delayMs: 0 });
  assert.ok(capped.checked >= 1 && capped.skipped >= 1 && capped.checked + capped.skipped === 3, "the total budget stops the run early");
  const moved = await probeRedirects(new Map([["https://leekduck.com/events/a/", "https://leekduck.com/events/a/"]]), redirects,
    { getPage: async () => ({ url: "https://leekduck.com/events/b/" }), delayMs: 0 });
  assert.equal(moved.checked, 1);
  assert.equal(redirects.get("https://leekduck.com/events/a/"), "https://leekduck.com/events/b/");
});

// Owner report (Dec 2026): Schedule's "Dates to be announced" listed cancelled, past, news and raw-titled records,
// and a world copy of Clone Special Raid Day showed as a second "Raid Day".
import { refineDetail, scheduleFromText } from "../scripts/importer/announcements.mjs";
import { ownedByCurated } from "../scripts/importer/run.mjs";
const detailOf = (id, title, url, dates = []) => ({ name: title, fields: { dates: dates.map(text => ({ text })) },
  normalizedEvent: { eventId: id, title, lifecycle: "announced", schedule: null, dateText: "", sources: [{ url }], internalValidation: {} } });
test("published details: cancelled titles cancel, round-up news is reference, written dates become a schedule, suffix goes", () => {
  const cancelled = refineDetail(detailOf("leekduck:max-mondays-2026-11-16", "[Canceled] Max Monday", "https://leekduck.com/events/max-mondays-2026-11-16/", ["There is no Max Monday on November 16, 2026."]));
  assert.equal(cancelled.normalizedEvent.lifecycle, "cancelled");
  const news = refineDetail(detailOf("official:save-the-date-s25", "Save the dates for next Season’s Community Days! — Pokémon GO", "https://pokemongo.com/news/save-the-date-s25/", ["Saturday and Sunday, December 12–13, 2026"]));
  assert.equal(news.normalizedEvent.lifecycle, "reference");
  assert.equal(news.normalizedEvent.title, "Save the dates for next Season’s Community Days!");
  assert.equal(news.name, "Save the dates for next Season’s Community Days!");
  const hour = refineDetail(detailOf("leekduck:raidhour20261118", "Cresselia and Darkrai Raid Hour", "https://leekduck.com/events/raidhour20261118/", ["A Raid Hour featuring Cresselia and Darkrai is scheduled from 6:00 p.m. to 7:00 p.m. local time."]), { today: "2026-12-02" });
  assert.deepEqual(hour.normalizedEvent.schedule, { start: "2026-11-18T18:00", end: "2026-11-18T19:00", timeBasis: "player-local" }, "the address's date and the text's hours");
  const shadow = refineDetail(detailOf("leekduck:shadow-tornadus-incarnate-forme-in-shadow-raids-november-16-2026", "Shadow Tornadus (Incarnate Forme) in Shadow Raids", "https://leekduck.com/events/shadow-tornadus-incarnate-forme-in-shadow-raids-november-16-2026/", ["Shadow Tornadus (Incarnate Forme) will appear in five-star Shadow Raids every weekend from November 16, 2026 to December 1, 2026."]), { today: "2026-12-02" });
  assert.deepEqual(shadow.normalizedEvent.schedule, { start: "2026-11-16T00:00", end: "2026-12-01T23:59", timeBasis: "player-local" });
  const cd = scheduleFromText(["Saturday, December 12, and Sunday, December 13, 2026, from 2:00 p.m. to 5:00 p.m. local time."], "", "2026-12-02");
  assert.deepEqual(cd, { start: "2026-12-12T14:00", end: "2026-12-13T17:00", timeBasis: "player-local" });
  assert.equal(scheduleFromText(["Stay tuned for more details."], "https://pokemongo.com/news/x/", "2026-12-02"), null, "no date, no schedule");
  const kept = detailOf("x", "Something", "https://pokemongo.com/news/x/"); kept.normalizedEvent.schedule = { start: "2026-12-01T10:00", end: "2026-12-02T10:00", timeBasis: "player-local" };
  assert.deepEqual(refineDetail(kept).normalizedEvent.schedule, kept.normalizedEvent.schedule, "a structured schedule is never replaced");
});
test("a world entry whose only page is a curated event's own detail page is that event", () => {
  const events = [{ id: "clone", detailIds: ["leekduck:raid-day-december-2026"] }];
  assert.equal(ownedByCurated({ id: "w-raid-day-december", sources: [{ url: "https://leekduck.com/events/raid-day-december-2026/" }] }, events), true);
  assert.equal(ownedByCurated({ id: "w-x", sources: [{ url: "https://leekduck.com/events/raid-day-december-2026/" }, { url: "https://pokemongo.com/news/x/" }] }, events), false, "a second, unowned page keeps it");
  assert.equal(ownedByCurated({ id: "w-y", sources: [{ url: "https://leekduck.com/events/other/" }] }, events), false);
});

// Second review (Dec 2026).
test("a world-list copy kept in the previous catalogue folds into the curated event whose detail page it is (review 2 ENG-4)", () => {
  const ldRaid = "https://leekduck.com/events/raid-day-december-2026/";
  const clone = { id: "clone", t: "Clone Special Raid Day", s: "2026-12-19T00:00", e: "2026-12-19T23:59", sourceUrl: "https://pokemongo.com/news/clone-special-raid-day-2026/", detailIds: ["leekduck:raid-day-december-2026"] };
  const world = { events: [{ id: "w-raid-day-december", name: "Raid Day December", start: "2026-12-19", end: "2026-12-19", scope: "global", sources: [{ id: "leekduck", url: ldRaid }] },
    { id: "w-other", name: "Other Thing", start: "2026-12-20", end: "2026-12-20", scope: "global", sources: [{ id: "leekduck", url: "https://leekduck.com/events/other-thing/" }] }] };
  const before = buildCatalogue({ data: { events: [clone] }, details: { events: {} }, world });
  assert.ok(before.events.some(e => e.eventId === "w-raid-day-december"));
  const after = buildCatalogue({ previous: before, data: { events: [clone] }, details: { events: {} }, world: { events: [] } });
  assert.ok(!after.events.some(e => e.eventId === "w-raid-day-december"), "no second Raid Day on 19 Dec");
  assert.ok(after.events.find(e => e.eventId === "clone").aliases.includes("w-raid-day-december"), "its ID still resolves, to clone");
  assert.ok(after.events.some(e => e.eventId === "w-other"), "a world entry no curated event owns stays");
});
test("redirect checks start at a different place each hour, so a long list's tail is reached (review 2 ENG-5)", async () => {
  const unread = new Map(Array.from({ length: 10 }, (_, i) => ["https://leekduck.com/events/p" + i + "/", "https://leekduck.com/events/p" + i + "/"]));
  const seen = hour => { const asked = []; return probeRedirects(unread, new Map(), { getPage: async url => { asked.push(url); return { url }; }, delayMs: 0, max: 4, offset: hour }).then(r => ({ asked, r })); };
  const h0 = await seen(0), h1 = await seen(1), h2 = await seen(2);
  assert.deepEqual(h0.asked.map(u => u.match(/p(\d)/)[1]), ["0", "1", "2", "3"]);
  assert.deepEqual(h1.asked.map(u => u.match(/p(\d)/)[1]), ["4", "5", "6", "7"]);
  assert.deepEqual(h2.asked.map(u => u.match(/p(\d)/)[1]), ["8", "9", "0", "1"], "wraps round");
  assert.deepEqual(h0.r, { checked: 4, skipped: 6 });
});
test("only a real listing path is a gone page; locale copies and other articles are moves (review 2 ENG-6)", () => {
  const off = { source: "official", url: "https://pokemongo.com/en/news/some-event-2026/" };
  assert.equal(redirectedToListing(off, "https://pokemongo.com/news/some-event-2026/"), false, "dropping the locale is a move, not a shorter listing");
  assert.equal(redirectedToListing(off, "https://pokemongo.com/en/news/"), true);
  assert.equal(redirectedToListing(off, "https://pokemongo.com/es_MX/"), true);
  assert.equal(redirectedToListing({ source: "leekduck", url: "https://leekduck.com/events/a/" }, "https://leekduck.com/a-renamed-article/"), false);
  assert.equal(redirectedToListing({ source: "hub", url: "https://pokemongohub.net/post/event/a/" }, "https://pokemongohub.net/post/event/"), true);
});
import { isRoundupNews } from "../scripts/importer/world.mjs";
test("dates without a year roll over New Year, and a long-past yearless date is next year's (review 2 ENG-1)", () => {
  assert.deepEqual(parseDateRange("December 28 – January 3", 2026), { start: "2026-12-28", end: "2027-01-03" });
  assert.deepEqual(parseDateRange("Monday, December 28, at 10:00 a.m. to Sunday, January 3, at 8:00 p.m.", 2026, "2026-12-03"), { start: "2026-12-28", end: "2027-01-03" });
  assert.deepEqual(parseDateRange("January 16 from 2 p.m. to 5 p.m.", 2026, "2026-12-03"), { start: "2027-01-16", end: "2027-01-16" }, "read in December, a January date is next year's");
  assert.deepEqual(parseDateRange("November 21", 2026, "2026-12-03"), { start: "2026-11-21", end: "2026-11-21" }, "a recent past date keeps its year");
  assert.deepEqual(parseDateRange("January 16, 2026", 2026, "2026-12-03"), { start: "2026-01-16", end: "2026-01-16" }, "a written year is never changed");
  assert.deepEqual(parseDateRange("December 28, 2026 – January 3", 2026), { start: "2026-12-28", end: "2027-01-03" }, "an end with no year of its own crosses New Year (review 3 R3-2)");
  assert.deepEqual(parseDateRange("December 28 – January 3, 2027", 2027), { start: "2026-12-28", end: "2027-01-03" }, "a start with no year takes the end's, minus one across New Year (review 3 R3-1)");
  assert.deepEqual(parseDateRange("November 6 to November 15, 2026", 2027), { start: "2026-11-06", end: "2026-11-15" }, "a start with no year takes the end's year");
  assert.deepEqual(parseDateRange("December 28, 2026 – January 3, 2026", 2026), { start: "2026-12-28", end: "2026-12-28" }, "two written years that contradict the range are not guessed at");
});
test("the schedule comes from the event's own dates, not ticketing, sale or expiry lines; overnight hours end next day (review 2 ENG-2, ENG-9)", () => {
  assert.deepEqual(scheduleFromText(["Ticketing opens Friday, November 20, 2026, at 10:00 a.m. local time.", "Saturday, December 12, 2026, from 2:00 p.m. to 5:00 p.m. local time"], "", "2026-12-03"),
    { start: "2026-12-12T14:00", end: "2026-12-12T17:00", timeBasis: "player-local" });
  assert.deepEqual(scheduleFromText(["Timed Research rewards expire on Sunday, January 31, 2027, at 11:59 p.m. local time.", "The event runs on December 20, 2026."], "", "2026-12-03"),
    { start: "2026-12-20T00:00", end: "2026-12-20T23:59", timeBasis: "player-local" });
  assert.deepEqual(scheduleFromText(["Event bonuses are active on December 5, 2026.", "Saturday, December 5, 2026, from 2:00 p.m. to 5:00 p.m."], "", "2026-12-03"),
    { start: "2026-12-05T14:00", end: "2026-12-05T17:00", timeBasis: "player-local" }, "a line with a time range is preferred");
  assert.deepEqual(scheduleFromText(["Pokémon Night Out: December 20, 2026, from 9:00 p.m. to 1:00 a.m. local time"], "", "2026-12-03"),
    { start: "2026-12-20T21:00", end: "2026-12-21T01:00", timeBasis: "player-local" });
});
test("only round-ups of several events' dates are reference; a dated event post is not (review 2 ENG-3)", () => {
  assert.equal(isRoundupNews("Save the dates for next Season’s Community Days!"), true);
  assert.equal(isRoundupNews("Save the Dates: GO Fest 2027 Osaka"), false);
  assert.equal(isRoundupNews("Save the date: Pokémon GO Tour 2027"), false);
  assert.equal(isRoundupNews("Celebrate the year with every Pokémon from Community Days in 2026!"), false);
  const fest = refineDetail(detailOf("official:save-the-dates-go-fest-2027-osaka", "Save the Dates: GO Fest 2027 Osaka", "https://pokemongo.com/news/save-the-dates-go-fest-2027-osaka/", ["Friday, May 28, to Sunday, May 30, 2027"]), { today: "2026-12-03" });
  assert.equal(fest.normalizedEvent.lifecycle, "announced");
  assert.equal(fest.normalizedEvent.schedule.start, "2027-05-28T00:00");
});

// Third review (Dec 2026).
test("a sale line that gives the event's own hours is still read (review 3 R3-5)", () => {
  assert.deepEqual(scheduleFromText(["Tickets on sale now: Saturday, December 5, 2026, 2 to 5 pm"], "", "2026-12-03"),
    { start: "2026-12-05T14:00", end: "2026-12-05T17:00", timeBasis: "player-local" });
  assert.deepEqual(scheduleFromText(["Saturday, December 5, 2026, 11 to 2 pm"], "", "2026-12-03"),
    { start: "2026-12-05T11:00", end: "2026-12-05T14:00", timeBasis: "player-local" }, "11 to 2 pm starts in the morning");
  assert.deepEqual(scheduleFromText(["Ticketing opens Friday, November 20, 2026.", "Saturday, December 12, 2026"], "", "2026-12-03"),
    { start: "2026-12-12T00:00", end: "2026-12-12T23:59", timeBasis: "player-local" }, "a sale line without hours is still skipped");
});
test("the redirect-check window reaches every page of a long list in ceil(n / 40) hours (review 3 R3-3)", async () => {
  const unread = new Map(Array.from({ length: 2000 }, (_, i) => ["https://leekduck.com/events/p" + i + "/", "https://leekduck.com/events/p" + i + "/"]));
  const asked = new Set(), base = 492000;
  for (let hour = base; hour < base + 50; hour++)
    await probeRedirects(unread, new Map(), { getPage: async url => { asked.add(url); return { url }; }, delayMs: 0, offset: hour });
  assert.equal(asked.size, 2000, "50 hourly windows of 40 cover all 2000 pages");
  const defaults = [];
  await probeRedirects(new Map([["https://leekduck.com/events/x/", "https://leekduck.com/events/x/"]]), new Map(), { getPage: async url => { defaults.push(url); return { url }; }, delayMs: 0 });
  assert.equal(defaults.length, 1);
});
test("a reference record gets no derived schedule, so it can never move a card that shares its ID (CI browser d)", () => {
  const ref = detailOf("leekduck:zacian-crowned-sword-zamazenta-crowned-shield-in-5-star-raid-battles-november-2026", "Zacian (Crowned Sword) and Zamazenta (Crowned Shield) in 5-star Raid Battles",
    "https://leekduck.com/events/zacian-crowned-sword-zamazenta-crowned-shield-in-5-star-raid-battles-november-2026/", ["Monday, November 9, 2026, to Friday, November 13, 2026"]);
  ref.normalizedEvent.lifecycle = "reference";
  assert.equal(refineDetail(ref, { today: "2026-11-09" }).normalizedEvent.schedule, null);
});

test("official headlines without an event word, and underscore news addresses, are still discovered", async () => {
  const { discover } = await import("../scripts/importer/discover.mjs");
  const html = [["/news/pikachus-indonesia-journey-2026", "Celebrate Pikachu’s Indonesia Journey"], ["/news/pokemon-go-summer-splash-2026", "Enjoy summer in the Southern Hemisphere"], ["/news/2026_ana_blue", "Take flight with the Blue Pokémon Jet"]]
    .map(([href, title]) => `<a href="${href}">${title}</a>`).join("");
  const { found } = await discover(async url => url.startsWith("https://pokemongo.com/") ? html : "");
  assert.deepEqual(found.filter(f => f.source === "official").map(f => new URL(f.url).pathname), ["/news/pikachus-indonesia-journey-2026/", "/news/pokemon-go-summer-splash-2026/", "/news/2026_ana_blue/"]);
});

test("a Serebii row from years ago is not read as next year's date", async () => {
  const { serebiiEvents } = await import("../scripts/importer/run.mjs");
  const row = (name, dates) => `<table><tr><td>${name}</td><td>${dates}</td><td>Europe</td></tr></table>`;
  assert.deepEqual(serebiiEvents(row("Regional Championships 2022 Europe", "May 21st - June 2022"), "2026-12-07"), []);
  assert.equal(serebiiEvents(row("Fossil Museum", "May 22nd 2026 - April 11th 2027"), "2026-12-07").length, 1);
});
