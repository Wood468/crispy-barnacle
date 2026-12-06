import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/event-components.js', import.meta.url), 'utf8');
const start = source.indexOf('function sourceHighlights(model)');
const end = source.indexOf('function render(model,ctx)', start);
assert.ok(start >= 0 && end > start, 'source-backed highlights must be present');
const sourceHighlights = vm.runInNewContext(
  '(function(value,esc){' + source.slice(start,end) + ';return sourceHighlights;})',
) (
  row => typeof row === 'string' ? row : (row?.text || row?.title || ''),
  value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
);
const details = JSON.parse(readFileSync(new URL('../public/event-details.json', import.meta.url), 'utf8'));
const into = {internalValidation:{fields:details.events.into.fields}};

test('Into the Wild sourced hours and Bottle Cap appear on Overview', () => {
  const html = sourceHighlights(into);
  assert.match(html, /Daily Raid &amp; Max Battle hours/);
  assert.match(html, /6pm to 7pm/);
  assert.match(html, /Silver Bottle Cap/);
  assert.match(html, /Coin Bag/);
});

test('no guessed highlights for events without source fields', () => {
  assert.equal(sourceHighlights({internalValidation:{fields:{}}}), '');
});

test('source text is escaped and unsafe status is excluded', () => {
  const html = sourceHighlights({internalValidation:{fields:{
    featured:[{text:'Silver Bottle Cap <script>alert(1)</script>',status:'rejected'}],
    bonuses:[{text:'Shiny Gimmighoul via Coin Bag <img>',status:'verified'}]
  }}});
  assert.doesNotMatch(html, /Silver Bottle Cap/);
  assert.match(html, /&lt;img&gt;/);
});

test('a dated single Raid Hour is not presented as recurring or as a Max Battle Hour', () => {
  const html = sourceHighlights({internalValidation:{fields:{
    dates:[{text:'There will also be a Raid Hour from 6:00 p.m. to 7:00 p.m. local time on December 9.',status:'single'}]
  }}});
  assert.match(html, /<strong>Raid Hour<\/strong>/);
  assert.match(html, /December 9/);
  assert.doesNotMatch(html, /Daily|Max Battle/);
});

test('equivalent catch bonuses use one row and distinct source windows remain visible', async () => {
  const {default: components} = await import('../public/event-components.js');
  const {publishedBonuses} = components;
  const exact = {text:'2× XP for catching Pokémon.',status:'official'};
  const early = '1-hour Lures (Sat 9 am to 2 pm)';
  const late = '1-hour Lures (Sun 5 pm to 9 pm)';
  const incense = {text:'Incense (excluding Daily Adventure Incense) activated during the event will last for three hours.',status:'official'};
  assert.deepEqual(publishedBonuses({bonuses:[
    '2x Catch XP', exact,'3x Catch XP','1-hour Lures*',early,late,
    '3-hour Incense**',incense,'Ticket holders may get 2x Catch XP'
  ]}),[exact,'3x Catch XP',early,late,incense,'Ticket holders may get 2x Catch XP']);
});
