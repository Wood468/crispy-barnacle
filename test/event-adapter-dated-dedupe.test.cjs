'use strict';
/* A Pokémon tied to a dated activity (one day of a multi-day event) must not also appear as a no-day duplicate,
   but only when the dated activities cover the whole event. */
const test=require('node:test');
const assert=require('node:assert/strict');
const A=require('../public/event-adapter.js');
const C=require('../public/event-contract.js');
const {buildCatalogue,loadInputs}=require('../scripts/event-experience/build-catalogue.cjs');
A.configureSpecies(require('../public/dex.json'));

const day=(id,date,refs,extra={})=>({id,kind:'community-day',presentation:'schedule',title:id,encounterMethod:'wild',
  schedule:{start:date+'T14:00',end:date+'T17:00',timeBasis:'player-local'},pokemonRefs:refs,...extra});
const base={id:'synthetic-two-day',t:'Synthetic Two-Day Community Day',s:'2027-06-12T14:00',e:'2027-06-13T17:00',art:['Vulpix','Zorua','Piplup']};
const main=(keys,access='unknown')=>({encounters:keys.map(k=>({identityKey:k,method:'wild',activityId:'main',access}))});
const both=[day('sat','2027-06-12',['37:base:none']),day('sun','2027-06-13',['570:base:none'])];
const wildOf=m=>m.groups.wild.map(e=>e.identityKey+'@'+e.activityId+(e.access!=='unknown'?'['+e.access+']':'')).sort();

test('no-day encounters are dropped when dated activities cover every event date',()=>{
  const ev={...base,activities:both,encounters:[{identityKey:'393:base:none',method:'wild',activityId:'sat',access:"If you're lucky"}]};
  assert.deepEqual(wildOf(A.adapt(ev,main(['37:base:none','570:base:none','393:base:none']),{})),
    ['37:base:none@sat',"393:base:none@sat[If you're lucky]",'570:base:none@sun']);
});

test('ENG-2: a Pokémon listed on one day of a longer event keeps its no-day encounter',()=>{
  // Three-day event, only Saturday has a dated roster: Vulpix may still appear on the other days.
  const ev={...base,e:'2027-06-14T17:00',activities:[day('sat','2027-06-12',['37:base:none'])]};
  assert.deepEqual(wildOf(A.adapt(ev,main(['37:base:none']),{})),['37:base:none@main','37:base:none@sat']);
});

test('without dated activities the no-day encounters are kept',()=>{
  const wild=A.adapt({...base},main(['37:base:none','570:base:none','393:base:none']),{}).groups.wild;
  assert.equal(wild.length,3);
  assert.ok(wild.every(e=>e.activityId==='main'));
});

test('a different method is not a duplicate',()=>{
  const ev={...base,activities:both};
  const m=A.adapt(ev,{encounters:[{identityKey:'37:base:none',method:'raid',activityId:'main',access:'unknown'}]},{});
  assert.equal(m.groups.raid.length,1);
  assert.deepEqual(wildOf(m),['37:base:none@sat','570:base:none@sun']);
});

test('ENG-1: a specific access on the dropped no-day encounter moves to the dated encounter',()=>{
  const ev={...base,activities:both};
  assert.deepEqual(wildOf(A.adapt(ev,main(['37:base:none'],"If you're lucky"),{})),
    ["37:base:none@sat[If you're lucky]",'570:base:none@sun']);
});

test('regional and base forms of one species are separate identities and both kept',()=>{
  const ev={...base,art:['Vulpix','Alolan Vulpix'],activities:[day('sat','2027-06-12',['37:base:none']),day('sun','2027-06-13',['37:alola:none'])]};
  assert.deepEqual(wildOf(A.adapt(ev,main(['37:base:none','37:alola:none']),{})),['37:alola:none@sun','37:base:none@sat']);
});

test('retain() does not bring back superseded no-day encounters from the previous record',()=>{
  const previous=A.adapt({...base},main(['37:base:none','570:base:none','393:base:none']),{});
  const next=A.adapt({...base,scope:'worldwide_local',activities:[day('sat','2027-06-12',['37:base:none','393:base:none']),day('sun','2027-06-13',['570:base:none'])]},main(['37:base:none','570:base:none','393:base:none']),{});
  assert.deepEqual(wildOf(A.retain(previous,next)),['37:base:none@sat','393:base:none@sat','570:base:none@sun']);
});

test('retain() also drops them for a curated event with no contract schedule (only its own start and end)',()=>{
  const plain=main(['37:base:none','570:base:none']);
  const previous=A.adapt({...base},plain,{});
  const next=A.adapt({...base,activities:both},plain,{});
  assert.equal(next.schedule,null);
  assert.deepEqual(wildOf(A.retain(previous,next)),['37:base:none@sat','570:base:none@sun']);
});

test('contract: the adapter uses the contract normaliser for methods and keys',()=>{
  assert.equal(C.activityMethod({kind:'community-day',encounterMethod:' wild '}),'wild');
  assert.equal(C.encounterKey(' 37:ALOLA:none ','wild'),'37:alola:none|wild');
  assert.equal(C.specificAccess('unknown'),'');
});

test('a fresh catalogue build gives December Community Day 14 wild encounters, 7 per day',async()=>{
  const ev=buildCatalogue(await loadInputs()).events.find(e=>e.eventId==='deccd');
  const wild=ev.groups.wild;
  assert.equal(wild.length,14,JSON.stringify(wild.map(e=>e.identityKey+'@'+e.activityId)));
  assert.equal(new Set(wild.map(e=>e.identityKey)).size,14);
  assert.equal(wild.filter(e=>e.activityId==='deccd-sat-20261212').length,7);
  assert.equal(wild.filter(e=>e.activityId==='deccd-sun-20261213').length,7);
  assert.ok(wild.some(e=>e.identityKey==='37:base:none')&&wild.some(e=>e.identityKey==='37:alola:none'));
});
