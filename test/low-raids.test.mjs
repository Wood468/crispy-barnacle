import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseTiers, sane, pickRotation, isActiveRaidDay, mayReplace, coveredCuratedSpecialEvent, applyLow, cleanName, sameLow, tell, SOURCE_URL } from "../scripts/low-raids.mjs";

const LISTS = `<h2>1-Star Raids</h2><ul><li>Axew</li><li>Goomy</li><li>Jangmo-o</li><li>Frigibax</li></ul>
<h2>3-Star Raids</h2><ul><li>Alola Ninetales</li><li>Alola Raichu</li><li>Alola Muk</li></ul>
<h2>5-Star Raids</h2><ul><li>Palkia</li></ul><h2>Mega Raids</h2><ul><li>Mega X Charizard</li></ul>
<h2>Shadow 3-Star Raids</h2><ul><li>Shadow Primeape</li></ul><p>Last update: October 20, 2026</p>`;
const INLINE = `<p><strong>1-Star Raids:</strong> Axew, Goomy, Jangmo-o, Frigibax</p><p><strong>3-Star Raids:</strong> Alola Ninetales, Alola Raichu, Alola Muk</p><p><strong>5-Star Raids:</strong> Palkia</p>`;
const PICTURES = `<h3>1-Star Raids</h3><div><img src="a.png" alt="Axew"><img src="b.png" alt="Goomy"></div><h3>3-Star Raids</h3><div><img src="c.png" alt="Alola Muk Pokémon"></div><h3>5-Star Raids</h3><div><img alt="Palkia"></div>`;

const HUB_CURRENT = `<h2>Current Pokémon GO Raid Bosses</h2>
<h3>5-Star Raids</h3><ul><li><img alt="Sprite of Giratina from Pokémon GO"><span>Altered Giratina 1931 CP / 2414 CP</span></li></ul>
<h3>Mega Raids</h3><ul><li><img alt="Sprite of Mega Sableye from Pokémon GO"><span>Mega Sableye 843 CP / 1054 CP</span></li></ul>
<h3>3-Star Raids</h3><ul><li><img alt="Sprite of Cofagrigus from Pokémon GO"><span>Cofagrigus</span></li><li><img alt="Sprite of Trevenant from Pokémon GO"><span>Trevenant</span></li><li><img alt="Sprite of Dhelmise from Pokémon GO"><span>Dhelmise</span></li></ul>
<p>Raid guides: Cofagrigus, Trevenant, and Dhelmise.</p>
<h3>1-Star Raids</h3><ul><li><img alt="Sprite of Pikachu from Pokémon GO"><span>Pikachu Wearing a hat and capelet</span></li><li><img alt="Sprite of Antique Sinistea from Pokémon GO"><span>Antique Sinistea Wearing a bow</span></li></ul>
<p>For event dates and bonuses, see our Halloween Part One and Halloween Part Two guides.</p>
<h2>Current Shadow Raid Bosses</h2><h3>5-Star Shadow Raids</h3><ul><li><img alt="Sprite of Tornadus from Pokémon GO"><span>Incarnate Shadow Tornadus</span></li></ul>
<h3>3-Star Shadow Raids</h3><ul><li><img alt="Sprite of Shadow Prinplup from Pokémon GO"><span>Shadow Prinplup</span></li><li><img alt="Sprite of Shadow Piloswine from Pokémon GO"><span>Shadow Piloswine</span></li><li><img alt="Sprite of Shadow Poliwhirl from Pokémon GO"><span>Shadow Poliwhirl</span></li></ul>
<p>Raid guides: Shadow Prinplup, Shadow Piloswine, and Shadow Poliwhirl.</p>
<h3>1-Star Shadow Raids</h3><ul><li><img alt="Sprite of Shadow Larvitar from Pokémon GO"><span>Shadow Larvitar</span></li><li><img alt="Sprite of Shadow Mudkip from Pokémon GO"><span>Shadow Mudkip</span></li><li><img alt="Sprite of Shadow Makuhita from Pokémon GO"><span>Shadow Makuhita</span></li><li><img alt="Sprite of Shadow Cranidos from Pokémon GO"><span>Shadow Cranidos</span></li></ul>`;

test("tiers are read from lists, inline text and picture alt text; shadow and other blocks do not bleed in", () => {
  for (const html of [LISTS, INLINE]) {
    const t = parseTiers(html);
    assert.deepEqual(t.one, ["Axew", "Goomy", "Jangmo-o", "Frigibax"]);
    assert.deepEqual(t.three, ["Alolan Ninetales", "Alolan Raichu", "Alolan Muk"]);
    assert.deepEqual(t.five, ["Palkia"]); assert.ok(sane(t));
  }
  const p = parseTiers(PICTURES);
  assert.deepEqual(p.one, ["Axew", "Goomy"]); assert.deepEqual(p.three, ["Alolan Muk"]);
  assert.ok(!parseTiers(LISTS).three.some(n => /Primeape/.test(n)));
});

test("live GO Hub raid markup keeps boss names and rejects costume captions and article copy", () => {
  const t = parseTiers(HUB_CURRENT);
  assert.deepEqual(t.five, ["Giratina"]);
  assert.deepEqual(t.one, ["Pikachu", "Antique Sinistea"]);
  assert.deepEqual(t.three, ["Cofagrigus", "Trevenant", "Dhelmise"]);
  assert.deepEqual(t.shadowOne, ["Shadow Larvitar", "Shadow Mudkip", "Shadow Makuhita", "Shadow Cranidos"]);
  assert.deepEqual(t.shadowThree, ["Shadow Prinplup", "Shadow Piloswine", "Shadow Poliwhirl"]);
  assert.ok(sane(t));
  assert.equal(sane({ ...t, one: [...t.one, "Wearing a hat and capelet"] }), false, "non-boss copy cannot pass the safety gate");
  assert.equal(SOURCE_URL, "https://pokemongohub.net/post/guide/current-go-raids/");
});

test("Battle low-tier cards expose the two allowlisted source URLs", () => {
  const dash = readFileSync(new URL("../public/dash.js", import.meta.url), "utf8");
  assert.match(dash, /function lowSourceLink\(l\)/);
  assert.match(dash, /pokemongohub\\\.net\\\/post\\\/guide\\\/current-go-raids/);
  assert.match(dash, /Pokémon GO Hub source/);
  assert.match(dash, /leekduck\\\.com\\\/raid-bosses/);
  assert.match(dash, /Leek Duck source/);
});
test("a page that does not parse is not trusted", () => {
  assert.equal(sane(parseTiers("<html><body>Please enable JavaScript</body></html>")), false);
  assert.equal(sane(parseTiers("<h2>1-Star Raids</h2><h2>3-Star Raids</h2><h2>5-Star Raids</h2>")), false);
  assert.equal(cleanName("Alola Muk"), "Alolan Muk");
});
test("the page is matched by 5-star boss within the active source-day window", () => {
  const rot = [{ s: "2026-10-14T10:00", e: "2026-10-21T10:00", five: "Dialga" }, { s: "2026-10-21T10:00", e: "2026-10-28T10:00", five: "Palkia" }, { s: "2026-10-28T10:00", e: "2026-11-04T10:00", five: "Origin Forme Giratina" }];
  const now = Date.parse("2026-10-22T00:00:00Z");
  assert.equal(pickRotation(rot, ["Palkia"], now).five, "Palkia");
  assert.equal(pickRotation(rot, ["Giratina (Origin Forme)"], now), null, "upcoming bosses cannot prove future low-tier roster");
  assert.equal(pickRotation(rot, ["Dialga"], now), null, "an ended rotation is left alone");
  assert.equal(pickRotation(rot, ["Mewtwo"], now), null);
});
test("only an empty block, or one this job wrote, may be replaced", () => {
  assert.ok(mayReplace({})); assert.ok(mayReplace({ low: { source: "Pokémon GO Hub current raids" } }));
  assert.ok(!mayReplace({ low: { source: "Dexerto current raid bosses" } }));
});
test("editing the real data.json changes only the one rotation's low block", () => {
  const raw = readFileSync("public/data.json", "utf8"), was = JSON.parse(raw);
  const target = was.rotation.find(r => r.five === "Palkia") || was.rotation[was.rotation.length - 1];
  const low = { one: ["Axew", "Goomy"], three: ["Alolan Muk"], observed: "2026-10-21", source: "Pokémon GO Hub current raids" };
  const out = applyLow(raw, target.s, low), now = JSON.parse(out);
  assert.deepEqual(now.rotation.find(r => r.s === target.s).low, low);
  now.rotation.find(r => r.s === target.s).low = was.rotation.find(r => r.s === target.s).low; if (!was.rotation.find(r => r.s === target.s).low) delete now.rotation.find(r => r.s === target.s).low;
  assert.deepEqual(now, was, "nothing else in the file changed");
  const again = applyLow(out, target.s, { ...low, one: ["Axew"] });
  assert.deepEqual(JSON.parse(again).rotation.find(r => r.s === target.s).low.one, ["Axew"], "a second run replaces the block");
  assert.equal(out.split("\n").length - raw.split("\n").length <= 1, true, "about one line added");
});

test("Hub-style pictures: sprite alt text gives the name, type and egg icons are ignored", () => {
  const li = (n, types) => '<li><img src="s.png" alt="Sprite of ' + n + ' from Pokémon GO"><span>' + n.replace("Alola ", "Alolan ") + '</span>' + types.map(t => '<img alt="' + t + ' type icon">').join("") + "</li>";
  const html = '<h2>1-Star Raids</h2><ul>' + li("Axew", ["Dragon"]) + li("Goomy", ["Dragon"]) + li("Jangmo-o", ["Dragon"]) + li("Frigibax", ["Dragon", "Ice"]) + "</ul>"
    + '<h2>3-Star Raids</h2><ul>' + li("Alola Ninetales", ["Ice", "Fairy"]) + li("Alola Raichu", ["Electric", "Psychic"]) + li("Alola Muk", ["Poison", "Dark"]) + "</ul>"
    + '<h2>5-Star Raids</h2><ul>' + li("Palkia", ["Water", "Dragon"]) + '<li><img alt="Mega Raid Egg icon"></li></ul>';
  const t = parseTiers(html);
  assert.deepEqual(t.one, ["Axew", "Goomy", "Jangmo-o", "Frigibax"]);
  assert.deepEqual(t.three, ["Alolan Ninetales", "Alolan Raichu", "Alolan Muk"]);
  assert.deepEqual(t.five, ["Palkia"]); assert.ok(sane(t));
});

test("a heading after a list is not read as a Pokémon", () => {
  const html = '<h2>1-Star Raids</h2><ul><li>Axew</li><li>Goomy</li></ul><h3>Current Shadow Raid Bosses</h3><ul><li>Shadow Gastly</li></ul>'
    + '<h2>3-Star Raids</h2><ul><li>Alola Muk</li></ul><h4>Current Mega Raid Bosses</h4><h2>5-Star Raids</h2><ul><li>Palkia</li></ul>';
  const t = parseTiers(html);
  assert.deepEqual(t.one, ["Axew", "Goomy"]); assert.deepEqual(t.three, ["Alolan Muk"]); assert.deepEqual(t.five, ["Palkia"]);
  // a heading ends the list, and is never kept as a name
  assert.deepEqual(parseTiers('<h2>1-Star Raids</h2><ul><li>Axew</li><li>Current Shadow Raid Bosses</li><li>Goomy</li></ul>').one, ["Axew"]);
});

test("Shadow 1-star and 3-star raids are read under their own headings, and always named 'Shadow X'", () => {
  const li = n => '<li><img alt="Sprite of ' + n + ' from Pokémon GO"><span>' + n + '</span><img alt="Fighting type icon"></li>';
  const html = '<h2>1-Star Raids</h2><ul>' + li("Axew") + '</ul><h2>3-Star Raids</h2><ul>' + li("Alola Muk") + '</ul><h2>5-Star Raids</h2><ul>' + li("Palkia") + '</ul>'
    + '<h3>Current Shadow Raid Bosses</h3><h2>Shadow 5-Star Raids</h2><ul><li>Incarnate Shadow Landorus</li></ul>'
    + '<h2>Shadow 3-Star Raids</h2><ul>' + li("Shadow Primeape") + li("Primeape (Shadow)") + "<li>Shadow Kirlia</li><li>Shadow Drapion</li></ul>"
    + '<h2>Shadow 1-Star Raids</h2><ul><li>Shadow Gastly</li><li>Shadow Totodile</li><li>Shadow Shieldon</li><li>Shadow Gible</li></ul><p>Last update: October 20, 2026</p>';
  const t = parseTiers(html);
  assert.deepEqual(t.shadowThree, ["Shadow Primeape", "Shadow Kirlia", "Shadow Drapion"]);
  assert.deepEqual(t.shadowOne, ["Shadow Gastly", "Shadow Totodile", "Shadow Shieldon", "Shadow Gible"]);
  assert.deepEqual(t.one, ["Axew"]); assert.deepEqual(t.three, ["Alolan Muk"]); assert.deepEqual(t.five, ["Palkia"]);
  assert.ok(sane(t));
  assert.deepEqual(parseTiers(LISTS).shadowOne, [], "a page with no Shadow 1-star list gives none");
  assert.ok(!sameLow({ one: ["Axew"], three: ["Alolan Muk"] }, { one: ["Axew"], three: ["Alolan Muk"], shadowOne: ["Shadow Gastly"] }), "adding shadow bosses counts as a change");
  assert.ok(!sameLow({ one: ["Axew"], three: ["Alolan Muk"] }, { one: ["Axew"], three: ["Alolan Muk"], sourceUrl: SOURCE_URL }), "adding source attribution counts as a change");
});

test("Shadow headings written '3-Star Shadow Raids' (Hub's wording) are read too", () => {
  const html = '<h2>5-Star Raids</h2><ul><li>Palkia</li></ul><h2>3-Star Raids</h2><ul><li>Alola Muk</li></ul><h2>1-Star Raids</h2><ul><li>Axew</li></ul>'
    + '<h2>5-Star Shadow Raids</h2><ul><li>Shadow Landorus</li></ul><h2>3-Star Shadow Raids</h2><ul><li>Shadow Primeape</li><li>Shadow Kirlia</li></ul><h2>1-Star Shadow Raids</h2><ul><li>Shadow Gastly</li></ul>';
  const t = parseTiers(html);
  assert.deepEqual(t.shadowThree, ["Shadow Primeape", "Shadow Kirlia"]); assert.deepEqual(t.shadowOne, ["Shadow Gastly"]);
  assert.deepEqual(t.five, ["Palkia"]); assert.deepEqual(t.one, ["Axew"]);
});

test("a 'Related guides:' label after the last list is not read as a Pokémon", () => {
  const html = '<h2>5-Star Raids</h2><ul><li>Palkia</li></ul><h2>3-Star Raids</h2><ul><li>Muk</li></ul><h2>1-Star Raids</h2><ul><li>Axew</li></ul><h2>3-Star Shadow Raids</h2><ul><li>Shadow Kirlia</li></ul><h2>1-Star Shadow Raids</h2><ul><li>Shadow Gastly</li><li>Shadow Gible</li></ul><p>Related guides:</p>';
  const t = parseTiers(html);
  assert.deepEqual(t.shadowOne, ["Shadow Gastly", "Shadow Gible"]);
  const h2 = html.replace("<p>Related guides:</p>", "").replace("<li>Shadow Kirlia</li>", "<li>Shadow Kirlia</li><li>Shadow Related guides:</li>");
  assert.deepEqual(parseTiers(h2).shadowThree, ["Shadow Kirlia"]);
});

test("the failure note is only sent when Telegram is set up", async () => {
  assert.equal(await tell("x", {}), false);
  assert.equal(await tell("x", { TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "1", DRY_RUN: "true" }), false);
});

test("a changed raid page fails the scheduled job instead of reporting stale data as successful", () => {
  const source = readFileSync("scripts/low-raids.mjs", "utf8");
  assert.match(source, /if \(!sane\(t\)\)[\s\S]*?process\.exitCode = 1; return;/);
});


test("special-event missing 1★ lineup is safe to skip only for matching existing official 3★ source data", () => {
  const source = '<h2>Current Pokémon GO Raid Bosses</h2><h3>5-Star Raids</h3>'
    + '<ul><li>Crowned Sword Zacian</li><li>Crowned Shield Zamazenta</li></ul>'
    + '<h3>3-Star Raids</h3><ul><li>Druddigon</li><li>Orthworm</li></ul>'
    + '<h2>Current Shadow Raid Bosses</h2>'
    + '<h3>3-Star Shadow Raids</h3><ul><li>Shadow Piloswine</li></ul>';
  const parsed = parseTiers(source);
  assert.deepEqual(parsed.one, [], "the announcement does not list regular 1-star bosses");
  assert.deepEqual(parsed.three, ["Druddigon", "Orthworm"]);
  assert.equal(sane(parsed), false, "an ordinary uncatalogued update still needs a complete source");
  const data = JSON.parse(readFileSync("public/data.json", "utf8"));
  const observed = Date.parse("2026-11-11T12:00:00Z");
  const match = coveredCuratedSpecialEvent(data.rotation, parsed, observed);
  assert.ok(match, "the current, uniquely matched rotation must be recognized");
  assert.match(match.five, /Crowned Sword Zacian and Crowned Shield Zamazenta/);
  assert.equal(match.low.source, "Official Into the Wild announcement");
  assert.deepEqual(match.low.three, parsed.three);
  assert.equal(match.low.one, undefined, "do not fabricate a regular 1-star roster");

  assert.equal(coveredCuratedSpecialEvent(data.rotation, {...parsed, three:["Orthworm"]}, observed), null,
    "partial or changed three-star roster must be reviewed instead of masked");
  assert.equal(coveredCuratedSpecialEvent(data.rotation, {...parsed, five:["Mewtwo"]}, observed), null,
    "unrelated five-star listing must not silence a parser failure");
  assert.equal(coveredCuratedSpecialEvent(data.rotation, {...parsed, three:[]}, observed), null,
    "a broken or missing three-star block is not acceptable");
  assert.equal(coveredCuratedSpecialEvent(data.rotation, {...parsed, one:["Axew"]}, observed), null,
    "when the page publishes one-star bosses, the normal parser must validate them");
  const ambiguous = [match, {...match,s:"2026-11-10T10:00",e:"2026-11-13T20:00"}];
  assert.equal(coveredCuratedSpecialEvent(ambiguous,parsed,observed), null,
    "ambiguous overlapping matching rotations must not be accepted");
  const editable = [{...match,low:{source:"Pokémon GO Hub current raids",three:["Druddigon","Orthworm"]}}];
  assert.equal(coveredCuratedSpecialEvent(editable,parsed,observed), null,
    "only independently curated official records can use this no-op");
});

test("the weekly job runs every day, so a rotation that starts on a Monday is filled as soon as the source lists it", () => {
  const wf = readFileSync(new URL("../.github/workflows/low-raids.yml", import.meta.url), "utf8");
  assert.match(wf, /cron:\s*"30 2 \* \* \*"/);
});

test("current low-raid page cannot match future repeated species or invalid date windows", () => {
  const at = Date.parse("2026-11-17T02:30:00Z");
  const active = { s: "2026-11-16T10:00", e: "2026-11-20T20:00", five: "Palkia" };
  const future = { ...active, s: "2026-11-24T10:00", e: "2026-12-01T20:00" };
  assert.equal(pickRotation([future], ["Palkia"], at), null, "future-only match must fail closed");
  assert.equal(pickRotation([active, future], ["Palkia"], at), active, "future duplicates cannot create false ambiguity");
  assert.equal(pickRotation([active], ["Palkia"], Date.parse("2026-11-20T23:59:59Z")), active);
  assert.equal(pickRotation([active], ["Palkia"], Date.parse("2026-11-21T00:00:00Z")), null);
  assert.equal(pickRotation([{ ...active, s: "" }], ["Palkia"], at), null);
  assert.equal(pickRotation([{ ...active, e: "broken" }], ["Palkia"], at), null);
  assert.equal(isActiveRaidDay({ ...active, s: "2026-11-22T10:00" }, at), false);
  assert.equal(isActiveRaidDay(active, Number.NaN), false);
  assert.equal(pickRotation([active, { ...active, s: "2026-11-17T10:00" }], ["Palkia"], at), null, "ambiguous active source windows");
  assert.equal(coveredCuratedSpecialEvent([future], { one: [], three: ["Druddigon"], five: ["Palkia"] }, at), null,
    "future official/curated exception cannot be triggered from a current source");
});

test("active raid days reject impossible Gregorian dates and accept real leap days", () => {
  const at = Date.parse("2028-02-29T12:00:00Z");
  assert.equal(isActiveRaidDay({ s: "2028-02-29", e: "2028-02-29" }, at), true);
  for (const [s, e] of [
    ["2028-00-01", "2028-03-01"],
    ["2028-02-01", "2028-99-01"],
    ["2028-02-01", "2028-02-30"],
    ["2027-02-29", "2028-03-01"],
    ["2028-02-01", "2028-04-31"],
  ]) {
    assert.equal(isActiveRaidDay({ s, e }, at), false, s + " to " + e);
  }
  assert.equal(isActiveRaidDay({ s: "2028-02-29", e: "2028-02-29" }, 9e15), false);
});
