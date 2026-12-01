'use strict';
/* The read-only catalogue audit must rebuild with exactly the inputs publish() uses. When it skipped the
   page banner index, any curated event whose banner came only from event-artwork.json was reported stale,
   which fails the importer workflow and stops it from committing. */
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {publish,loadInputs}=require('../scripts/event-experience/build-catalogue.cjs');
const {audit}=require('../scripts/event-experience/audit-catalogue-v1.cjs');

const PAGE='https://pokemongo.com/news/clone-special-raid-day-2026/';
const BANNER='https://lh3.googleusercontent.com/aG9yK7gdGOfhtN-f24ejvJ5EnURdM8-aIBflBnO1Zt7iOm4sbKtMj06Duu9YO5UEh87wZMZFGhtaHkbU8CB9HS7I30hu8hXGG8DCXkTvTrEb';

function fixture(){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'catalogue-audit-'));
  fs.mkdirSync(path.join(root,'public'));
  const write=(name,value)=>fs.writeFileSync(path.join(root,'public',name),JSON.stringify(value));
  fs.copyFileSync(path.join(__dirname,'..','public','dex.json'),path.join(root,'public','dex.json'));
  write('data.json',{asOf:'1 Dec 2026',events:[{id:'clone',detailIds:['leekduck:raid-day-december-2026'],t:'Clone Special Raid Day',s:'2026-12-19T06:00',e:'2026-12-19T21:00',
    tags:['Raids'],p:['Clone Pokémon in raids.'],sourceUrl:PAGE.replace(/\/$/,''),source:'Official Pokémon GO announcement'}]});
  /* The linked source record was reviewed with no image of its own (its feed title did not match the page). */
  write('event-details.json',{updated:'2026-12-01T00:00:00Z',events:{'leekduck:raid-day-december-2026':{name:'Raid Day',image:null,imageProvenance:null,
    updated:'2026-12-01T00:00:00Z',sources:[{id:'leekduck',name:'Leek Duck',trust:'community',url:'https://leekduck.com/events/clone-special-raid-day-2026/'}],
    fields:{},conflicts:[],gaps:[],researchTasks:[],pokemon:[]}}});
  write('event-artwork.json',{updated:'2026-12-01T00:00:00Z',pages:{[PAGE]:{image:BANNER,source:'Pokémon GO (official)',sourceUrl:PAGE,retrievedAt:'2026-12-01T00:00:00Z'}}});
  return root;
}

test('loadInputs gives the build the banner index and artwork policy',async()=>{
  const input=await loadInputs(fixture());
  assert.ok(input.artwork&&input.artwork.pages&&input.artwork.pages[PAGE]);
  assert.ok('artworkPolicy' in input);
});

test('an event whose banner comes only from the page index is not reported stale after publish',async()=>{
  const root=fixture();
  const published=await publish(root);
  const clone=published.events.find(event=>event.eventId==='clone');
  assert.ok(clone,'curated event is in the catalogue');
  assert.equal(clone.image,BANNER,'the fixture exercises banner inheritance from event-artwork.json');
  const result=await audit(root);
  assert.deepEqual(result.staleRecords,[]);
});
