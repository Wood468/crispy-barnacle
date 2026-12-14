// A hand-checked record in regional-events.json wins over listings. On 14 Dec 2026 the Gwangju Fossil Museum was
// published as "South Korea, 2025-12-18 to 2027-04-11": the Hub article wrote the end year as 2026, and Serebii's
// Chicago row joined it, because a country-only place had no city word to tell it apart. Fixtures copy that run's inputs.
import test from "node:test";
import assert from "node:assert/strict";
import { collapseWorld, currentWorld, entriesFromPage, keepOldWorld, mergeWorld, preserveWorldSources, regionalSeedEntries } from "../scripts/importer/world.mjs";
import { serebiiEvents } from "../scripts/importer/run.mjs";

const today = "2026-12-14", cutoff = "2026-11-30";
const names = { official: "Pokémon GO (official)", hub: "Pokémon GO Hub", serebii: "Serebii" };
const official = "https://pokemongo.com/ko/news/ko-fossil-museum/";
const hubUrl = "https://pokemongohub.net/post/event/pokemon-fossil-museum-in-gwangju-korea-exclusive-event/";
const serebiiUrl = "https://www.serebii.net/pokemongo/reallifeevents.shtml";

const seed = () => regionalSeedEntries({
  source: { label: "Serebii.net", url: serebiiUrl },
  events: [
    { name: "Pokémon Fossil Museum 2026", place: "Chicago, USA", area: "Americas", start: "2026-05-22", end: "2027-04-11" },
    { worldId: "w-ko-fossil-museum", name: "Fossil Museum: Gwangju", place: "Gwangju, South Korea (National Gwangju Science Museum)",
      area: "Asia", scope: "regional", start: "2026-12-18", end: "2027-08-31", source: { label: "Pokémon GO (official)", url: official } }
  ]
});
const hub = (endYear = 2026) => entriesFromPage({
  title: "Pokémon Fossil Museum in Gwangju (Korea Exclusive Event)", url: hubUrl, source: "hub",
  lines: [{ text: `The Pokémon Fossil Museum event runs in Gwangju from December 18 at 9:00 a.m. to August 31, ${endYear}, at 6:00 p.m. KST.` }]
}, today);
const serebii = () => serebiiEvents("<table><tr><td>Pokemon Fossil Museum 2026</td><td>May 22nd 2026 - April 11th 2027</td><td>Chicago</td></tr></table>", today);

// The same steps, in the same order, as the world list in scripts/importer/run.mjs.
function importWorld(entries, oldWorld) {
  let world = currentWorld(mergeWorld(entries, names), oldWorld, cutoff);
  world = preserveWorldSources(world, oldWorld, { watchUrls: new Set([official]), today });
  for (const o of oldWorld) if (!world.some(w => w.id === o.id) && keepOldWorld(o, { cutoff, today, watchUrls: new Set([official]) })) world.push(o);
  return JSON.parse(JSON.stringify(collapseWorld(world).events));
}
const checked = world => {
  const gwangju = world.filter(w => /gwangju|south korea/i.test(w.name + w.place));
  assert.equal(gwangju.length, 1, "one Gwangju record: " + JSON.stringify(world));
  const [g] = gwangju;
  assert.deepEqual([g.id, g.place, g.start, g.end, g.status], ["w-ko-fossil-museum", "Gwangju, South Korea (National Gwangju Science Museum)", "2026-12-18", "2027-08-31", "official"]);
  assert.deepEqual(g.sources.map(s => s.url).sort(), [official, hubUrl].sort());
  const chicago = world.filter(w => w.place === "Chicago, USA");
  assert.equal(chicago.length, 1);
  assert.deepEqual([chicago[0].start, chicago[0].end], ["2026-05-22", "2027-04-11"]);
};

test("the fixtures carry what the real run read", () => {
  assert.deepEqual(hub().map(e => [e.place, e.start, e.end]), [["South Korea", "2025-12-18", "2026-08-31"]]);
  assert.deepEqual(serebii().map(e => [e.place, e.start, e.end]), [["Chicago, USA", "2026-05-22", "2027-04-11"]]);
});

test("the checked record keeps its place and dates, run after run, and repairs the damaged one", () => {
  const damaged = [{ id: "w-ko-fossil-museum", name: "Pokémon Fossil Museum: Gwangju", place: "South Korea", area: "Asia", scope: "regional",
    start: "2025-12-18", end: "2027-04-11", datesKnown: true, status: "official", seen: today,
    sources: [{ id: "hub", name: names.hub, url: hubUrl }, { id: "serebii", name: names.serebii, url: serebiiUrl }, { id: "official", name: names.official, url: official }] }];
  let world = damaged;
  for (let run = 0; run < 3; run++) {
    world = importWorld([...hub(), ...serebii(), ...seed()], world);
    checked(world);
  }
});

test("a listing with the right year, or none at all, changes nothing either", () => {
  checked(importWorld([...hub(2027), ...serebii(), ...seed()], []));
  const world = importWorld([...serebii(), ...seed()], []);
  assert.equal(world.find(w => w.id === "w-ko-fossil-museum").end, "2027-08-31");
});

test("a country-only listing never absorbs another continent's event", () => {
  const world = mergeWorld([...hub(2027), ...serebii()], names);
  assert.deepEqual(world.map(w => w.place), ["South Korea", "Chicago, USA"]);
});

// The same run listed Pikachu's Indonesia Journey twice: the official headline and the curated record of that one page.
// The duplicate check removed the copy afterwards, but the catalogue had already been built with it and kept it.
test("a page's single headline listing joins its curated record; a page with several stops does not", () => {
  const url = "https://pokemongo.com/news/pikachus-indonesia-journey-2026/";
  const curated = (name, place) => ({ worldId: "w-" + place.toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, ""), name, place, area: "Asia",
    start: "2026-12-10", end: "2027-01-03", source: { label: "Pokémon GO (official)", url } });
  const listing = (name, place) => ({ name, place, area: place ? "Asia" : "Worldwide", scope: place ? "regional" : "global",
    start: "2026-12-10", end: "2027-01-03", datesKnown: true, url, source: "official" });
  const jakarta = curated("Pikachu's Indonesia Journey: Jakarta", "Jakarta, Indonesia (Central Park Mall 1 & 2)");
  const headline = listing("Celebrate Pikachu’s Indonesia Journey with Pikachu wearing a batik shirt, Eevee, and Meltan!", "");
  const one = mergeWorld([headline, ...regionalSeedEntries({ events: [jakarta] })], names);
  assert.deepEqual(one.map(w => [w.name, w.place, w.sources.length]), [[jakarta.name, jakarta.place, 1]]);

  const stops = [listing("Pikachu's Indonesia Journey: Surabaya", "Indonesia"), listing("Pikachu's Indonesia Journey: Bandung", "Indonesia")];
  assert.equal(mergeWorld([...stops, ...regionalSeedEntries({ events: [jakarta] })], names).length, 3);
});
