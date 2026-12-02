'use strict';
/* A Pokémon tied to a dated activity (one day of a multi-day event) must not also appear as a no-day duplicate. */
const test=require('node:test');
const assert=require('node:assert/strict');
const A=require('../public/event-adapter.js');
A.configureSpecies(require('../public/dex.json'));

const day=(id,date,refs)=>({id,kind:'community-day',presentation:'schedule',title:id,encounterMethod:'wild',
  schedule:{start:date+'T14:00',end:date+'T17:00',timeBasis:'player-local'},pokemonRefs:refs});
const base={id:'synthetic-two-day',t:'Synthetic Two-Day Community Day',s:'2027-06-12T14:00',e:'2027-06-13T17:00',art:['Vulpix','Zorua','Piplup']};
// The importer's details describe every Pokémon as a plain wild encounter with no activity.
const details={encounters:['37:base:none','570:base:none','393:base:none'].map(k=>({identityKey:k,method:'wild',activityId:'main',access:'unknown'}))};

test('no-day encounters are dropped when the same Pokémon and method are tied to a dated activity',()=>{
  const ev={...base,activities:[day('sat','2027-06-12',['37:base:none']),day('sun','2027-06-13',['570:base:none'])],
    encounters:[{identityKey:'393:base:none',method:'wild',activityId:'sat',access:"If you're lucky"}]};
  const wild=A.adapt(ev,details,{}).groups.wild.map(e=>e.identityKey+'@'+e.activityId).sort();
  assert.deepEqual(wild,['37:base:none@sat','393:base:none@sat','570:base:none@sun']);
});

test('without dated activities the no-day encounters are kept',()=>{
  const wild=A.adapt({...base},details,{}).groups.wild;
  assert.equal(wild.length,3);
  assert.ok(wild.every(e=>e.activityId==='main'));
});

test('a different method is not a duplicate',()=>{
  const ev={...base,activities:[day('sat','2027-06-12',['37:base:none'])]};
  const raid={encounters:[{identityKey:'37:base:none',method:'raid',activityId:'main',access:'unknown'}]};
  const m=A.adapt(ev,raid,{});
  assert.equal(m.groups.raid.length,1);
  assert.equal(m.groups.wild.length,1);
});

test('retain() does not bring back superseded no-day encounters from the previous record',()=>{
  const previous=A.adapt({...base},details,{});
  const next=A.adapt({...base,activities:[day('sat','2027-06-12',['37:base:none','570:base:none','393:base:none'])]},details,{});
  const wild=A.retain(previous,next).groups.wild;
  assert.equal(wild.length,3);
  assert.ok(wild.every(e=>e.activityId==='sat'));
});

test('published December Community Day lists 14 wild encounters, each on its own day',()=>{
  const v=require('../public/events-v1.json');
  const ev=v.events.find(e=>e.eventId==='deccd');
  const wild=ev.groups.wild;
  assert.equal(wild.length,14);
  assert.equal(new Set(wild.map(e=>e.identityKey)).size,14);
  assert.equal(wild.filter(e=>e.activityId==='deccd-sat-20261212').length,7);
  assert.equal(wild.filter(e=>e.activityId==='deccd-sun-20261213').length,7);
});
