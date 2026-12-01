import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractEncounters } from '../scripts/importer/encounters.mjs';
import { htmlToLines } from '../scripts/importer/text.mjs';

const html = readFileSync(new URL('./fixtures/leekduck-costume-icons.html', import.meta.url), 'utf8');
const dex = [[25, 'Pikachu'], [196, 'Espeon'], [197, 'Umbreon'], [605, 'Elgyem'], [94, 'Gengar']];
const byKey = result => Object.fromEntries(result.pokemon.map(p => [p.key, p]));

test('icon file + alt text keep exact costume identities, even when the visible name is only the species', () => {
  const got = byKey(extractEncounters(html, { dex }));
  for (const [key, label] of [['25:base:suncrown', 'sun crown'], ['25:base:mooncrown', 'moon crown'], ['196:base:sunscarf', 'sun scarf'], ['197:base:moonscarf', 'moon scarf']]) {
    assert.ok(got[key], key + ' retained');
    assert.equal(got[key].label, label);
    assert.ok(got[key].costumeId);
    assert.equal(got[key].boostedShiny, null, 'ordinary shiny availability never implies a boost');
  }
  assert.ok(got['25:base:none'], 'plain Pikachu stays a separate identity');
  assert.ok(got['605:base:none'], 'non-costume Pokémon are unaffected');
});

test('every costume is attached to its own method', () => {
  const r = extractEncounters(html, { dex });
  const method = key => r.encounters.find(e => e.identityKey === key)?.method;
  assert.equal(method('25:base:suncrown'), 'raid');
  assert.equal(method('196:base:sunscarf'), 'wild');
});

test('works for any event: a different costume needs no special case', () => {
  const page = '<main><h2>Spawns</h2><ul><li><img src="https://cdn.leekduck.com/assets/img/pokemon_icons_crop/pm94.fCOSTUME_2020_01.icon.png" alt="Gengar wearing a Spooky Festival costume"><div>Gengar</div></li></ul></main>';
  const r = extractEncounters(page, { dex });
  assert.deepEqual(r.pokemon.map(p => [p.key, p.label]), [['94:base:spookyfestival', 'Spooky Festival']]);
});

test('an icon without a costume label is not guessed', () => {
  const page = '<main><h2>Spawns</h2><ul><li><img src="https://cdn.leekduck.com/assets/img/pokemon_icons_crop/pm25.fGOFEST_2024_STIARA.icon.png" alt="Pikachu"><div>Pikachu</div></li></ul></main>';
  assert.deepEqual(extractEncounters(page, { dex }).pokemon.map(p => p.key), ['25:base:none']);
});

test('htmlToLines only adds icon refs to list items that name a costume', () => {
  const lines = htmlToLines(html).filter(l => l.t === 'li');
  assert.ok(lines.some(l => l.icons && /STIARA/.test(l.icons[0].file)));
  assert.ok(lines.filter(l => l.text === 'Elgyem').every(l => !l.icons));
});

test('a "Sun Crown Pikachu" alt keeps the exact costume when the icon code is a known costume, and only then', () => {
  // Leek Duck's late-November 2026 raid cards write "<Costume> <Species>" alts ("Day Scarf Espeon") instead of "wearing".
  const page = '<main><h2>Raids</h2><ul>' +
    '<li><img src="https://cdn.leekduck.com/assets/img/pokemon_icons_crop/pm25.fGOFEST_2024_STIARA.icon.png" alt="Sun Crown Pikachu"><div>Sun Crown Pikachu 100% IV CP Level 20 536</div></li>' +
    '<li><img src="https://cdn.leekduck.com/assets/img/pokemon_icons_crop/pm196.fGOFEST_2024_SSCARF.icon.png" alt="Day Scarf Espeon"><div>Day Scarf Espeon</div></li>' +
    '<li><img src="https://cdn.leekduck.com/assets/img/pokemon_icons_crop/pm94.fCOSTUME_2099_01.icon.png" alt="Party Gengar"><div>Party Gengar</div></li>' +
    '</ul></main>';
  const costumeCodes = new Map([['25|GOFEST_2024_STIARA', 'sun crown'], ['196|GOFEST_2024_SSCARF', 'sun scarf']]);
  const r = extractEncounters(page, { dex, costumeCodes });
  assert.deepEqual(r.pokemon.map(p => p.key).sort(), ['196:base:sunscarf', '25:base:suncrown']);
  assert.ok(r.encounters.every(e => e.method === 'raid'));
  assert.ok(!r.pokemon.some(p => p.speciesId === '94'), 'an unknown icon code never invents a costume');
  assert.deepEqual(extractEncounters(page, { dex }).pokemon.filter(p => p.costumeId), [], 'without known codes nothing is guessed');
});

test('a costume icon does not hide the other names on the same list item', () => {
  const page = '<main><h2>Raids</h2><ul><li><img src="https://cdn.leekduck.com/assets/img/pokemon_icons_crop/pm25.fGOFEST_2024_STIARA.icon.png" alt="Pikachu wearing a sun crown">Pikachu wearing a sun crown and Elgyem</li></ul></main>';
  const r = extractEncounters(page, { dex });
  assert.deepEqual(r.pokemon.map(p => p.key).sort(), ['25:base:suncrown', '605:base:none']);
  assert.ok(!r.pokemon.some(p => p.key === '25:base:none'), 'the iconed species is not added a second time as a plain Pikachu');
  assert.ok(r.encounters.every(e => e.method === 'raid'));
});

test('Twilight Wishes raid cards (Dec 2026): pokemon_icons/ path, empty alt, "Sun Crown Pikachu" name resolve to exact costumes', async () => {
  // Real strings from https://leekduck.com/events/twilight-wishes-2026/ (1 Dec 2026): raid boss cards are list items whose
  // icon lives under pokemon_icons/ (not pokemon_icons_crop/) with alt="", plus a shiny badge and a weather icon.
  const { costumeCodesFromManifest } = await import('../scripts/importer/run.mjs');
  const manifest = JSON.parse(readFileSync(new URL('../public/artwork-manifest.json', import.meta.url), 'utf8'));
  const card = (file, name, cp) => '<li><img src="https://cdn.leekduck.com/assets/img/pokemon_icons/' + file + '" alt=""><img src="https://cdn.leekduck.com/assets/img/icons/shiny-icon.png" alt="shiny"><div>' + name + '</div><div>100% IV CP</div><div>Level 20</div><div>' + cp + '</div><div>Weather boosted in <img src="https://leekduck.com/assets/img/weather/rainy.png" alt="Rainy"></div></li>';
  const page = '<main><h2>Raids</h2><h3>One-Star Raids</h3><ul>' +
    card('pm25.fGOFEST_2024_STIARA.icon.png', 'Sun Crown Pikachu', 536) + card('pm25.fGOFEST_2024_MTIARA.icon.png', 'Moon Crown Pikachu', 536) +
    card('pm196.fGOFEST_2024_SSCARF.icon.png', 'Day Scarf Espeon', 1811) + card('pm197.fGOFEST_2024_MSCARF.icon.png', 'Night Scarf Umbreon', 1221) +
    '</ul><h3>Mega Raids</h3><ul>' + card('pokemon_icon_015_51.png', 'Mega Beedrill', 1054) + '</ul></main>';
  const r = extractEncounters(page, { dex: [...dex, [15, 'Beedrill']], costumeCodes: costumeCodesFromManifest(manifest) });
  const raid = new Set(r.encounters.filter(e => e.method === 'raid').map(e => e.identityKey));
  for (const key of ['25:base:suncrown', '25:base:mooncrown', '196:base:sunscarf', '197:base:moonscarf']) assert.ok(raid.has(key), key);
  assert.ok(!r.pokemon.some(p => ['25:base:none', '196:base:none', '197:base:none'].includes(p.key)), 'no plain-species stand-ins');
});

test('a costumed pokemon_icons/ icon in a sidebar or related-events widget is neither an encounter nor an artwork candidate', async () => {
  const { candidatesFromPage } = await import('../scripts/artwork-match.mjs');
  const costumeCodes = new Map([['25|GOFEST_2024_STIARA', 'sun crown']]);
  const page = '<main><h2>Raids</h2><ul><li><img src="https://cdn.leekduck.com/assets/img/pokemon_icons/pokemon_icon_605_00.png" alt="">Elgyem</li></ul>' +
    '<aside><h3>Related events</h3><ul><li><img src="https://cdn.leekduck.com/assets/img/pokemon_icons/pm25.fGOFEST_2024_STIARA.icon.png" alt="Pikachu wearing a sun crown"><a href="/events/twilight-wishes-2026/">Twilight Wishes</a></li></ul></aside></main>';
  const r = extractEncounters(page, { dex, costumeCodes });
  assert.ok(!r.pokemon.some(p => p.speciesId === '25'), 'no encounter from the widget');
  assert.deepEqual(candidatesFromPage({ html: page, pageUrl: 'https://leekduck.com/events/x/', dexNames: dex, index: null }), [], 'no artwork candidate from the widget');
  const card = '<ul><li><img src="https://cdn.leekduck.com/assets/img/pokemon_icons/pm25.fGOFEST_2024_STIARA.icon.png" alt="Pikachu wearing a sun crown">Pikachu wearing a sun crown</li></ul>';
  assert.equal(candidatesFromPage({ html: card, pageUrl: 'https://leekduck.com/events/x/', dexNames: dex, index: null }).length, 1, 'the same icon on the card that names Pikachu is a candidate');
});
