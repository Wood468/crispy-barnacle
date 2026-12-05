'use strict';
/* Dated activities the importer read from the sources (src-*) are shown only when the owner has no curated split. */
const test=require('node:test');
const assert=require('node:assert/strict');
const A=require('../public/event-adapter.js');
A.configureSpecies(require('../public/dex.json'));

const srcDay=(id,date)=>({id,kind:'day',presentation:'schedule',encounterMethod:'wild',title:id,schedule:{start:date+'T14:00',end:date+'T17:00',timeBasis:'player-local'},sourceUrl:'https://leekduck.com/events/x/'});
const base={id:'synthetic-two-day',t:'Synthetic Two-Day Community Day',s:'2027-06-12T14:00',e:'2027-06-13T17:00'};
const details={pokemon:[{name:'Vulpix'},{name:'Zorua'},{name:'Piplup'}],activities:[srcDay('src-wild-20270612','2027-06-12'),srcDay('src-wild-20270613','2027-06-13')],
  encounters:[{identityKey:'37:base:none',method:'wild',activityId:'src-wild-20270612',access:'unknown'},{identityKey:'393:base:none',method:'wild',activityId:'src-wild-20270612',access:"If you're lucky"},{identityKey:'570:base:none',method:'wild',activityId:'src-wild-20270613',access:'unknown'}]};
const wildOf=m=>(m.groups.wild||[]).map(e=>e.identityKey+'@'+e.activityId+(e.access!=='unknown'?'['+e.access+']':'')).sort();

test('source days render when the record has no curated split',()=>{
  const m=A.adapt(base,details,{});
  assert.deepEqual(m.activities.map(a=>a.id),['src-wild-20270612','src-wild-20270613']);
  assert.deepEqual(wildOf(m),['37:base:none@src-wild-20270612','393:base:none@src-wild-20270612[If you\'re lucky]','570:base:none@src-wild-20270613']);
});

test('a curated split wins, and source-day edges fold into it',()=>{
  const curated=[{id:'sat',kind:'community-day',presentation:'schedule',title:'Saturday',encounterMethod:'wild',schedule:{start:'2027-06-12T14:00',end:'2027-06-12T17:00',timeBasis:'player-local'},pokemonRefs:['37:base:none','393:base:none']},
    {id:'sun',kind:'community-day',presentation:'schedule',title:'Sunday',encounterMethod:'wild',schedule:{start:'2027-06-13T14:00',end:'2027-06-13T17:00',timeBasis:'player-local'},pokemonRefs:['570:base:none']}];
  const m=A.adapt({...base,activities:curated},details,{});
  assert.deepEqual(m.activities.map(a=>a.id),['sat','sun']);
  assert.deepEqual(wildOf(m),['37:base:none@sat','393:base:none@sat[If you\'re lucky]','570:base:none@sun']);
});

test('an edge for an unknown activity does not become an undated encounter',()=>{
  const m=A.adapt(base,{pokemon:[{name:'Vulpix'}],encounters:[{identityKey:'37:base:none',method:'wild',activityId:'src-wild-20991231',access:'unknown'}]},{});
  assert.deepEqual(wildOf(m),[]);
});

test('partial snapshots preserve verified source days across extraction gaps',()=>{
  const prev=A.adapt(base,details,{});
  const nextDetails={pokemon:[{name:'Vulpix'}],activities:[srcDay('src-wild-20270613','2027-06-13')],encounters:[{identityKey:'37:base:none',method:'wild',activityId:'src-wild-20270613',access:'unknown'}]};
  const kept=A.retain(prev,A.adapt(base,nextDetails,{}));
  assert.deepEqual(kept.activities.map(a=>a.id),['src-wild-20270612','src-wild-20270613']);
  assert.ok(kept.encounters.some(e=>e.activityId==='src-wild-20270612'));
  const none=A.retain(prev,A.adapt(base,{pokemon:[{name:'Vulpix'}],encounters:[]},{}));
  assert.deepEqual(none.activities.map(a=>a.id),['src-wild-20270612','src-wild-20270613']);
});

test('a source-confirmed correction removes only its superseded generated day',()=>{
  const prev=A.adapt(base,details,{});
  const oldId='src-wild-20270612',replacement=srcDay('src-wild-20270612-1500','2027-06-12');
  const next=A.adapt(base,{...details,activities:[replacement,details.activities[1]],
    encounters:details.encounters.map(e=>e.activityId===oldId?{...e,activityId:replacement.id}:e),
    supersededPhaseIds:[oldId]},{});
  const retained=A.retain(prev,next);
  assert.deepEqual(retained.activities.map(a=>a.id).sort(),[replacement.id,details.activities[1].id].sort());
  assert.ok(retained.encounters.every(e=>e.activityId!==oldId));
});

test('retaining a curated catalogue and a sparse browser event keeps only one tile per dated encounter',()=>{
  const curated={...base,activities:[{...details.activities[0],id:'sat'},{...details.activities[1],id:'sun'}]};
  const canonical=A.adapt(curated,details,{});
  const sparse=A.adapt(base,details,{});
  const model=A.retain(canonical,sparse);
  assert.deepEqual(wildOf(model),wildOf(canonical));
  assert.deepEqual(model.activities.map(a=>a.id),['sat','sun']);
});
