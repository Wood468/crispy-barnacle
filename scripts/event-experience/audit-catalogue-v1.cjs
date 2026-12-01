/* Read-only validation of the universal event catalogue against current source snapshots. */
'use strict';
const path=require('node:path');
const {buildCatalogue,digest,loadInputs}=require('./build-catalogue.cjs');
const C=require('../../public/event-contract.js');
const root=path.resolve(__dirname,'../..');
/* Same inputs as publish(): an audit that saw fewer inputs (e.g. no banner index) would report every
   banner-inherited record as stale and block the importer's commit. */
async function audit(dir=root){
 const input=await loadInputs(dir);
 const previous=input.previous||{};
 const catalogue=buildCatalogue(input);
 for(const event of catalogue.events)C.normalize(event);
 const stored=new Map((previous.events||[]).map(event=>[event.eventId,event]));
 const changed=catalogue.events.filter(event=>!stored.has(event.eventId)||digest(stored.get(event.eventId))!==digest(event)).map(event=>event.eventId);
 return {schemaVersion:catalogue.schemaVersion,canonicalEvents:catalogue.events.length,coverage:catalogue.coverage,excluded:catalogue.excluded,warnings:catalogue.warnings,staleRecords:changed};
}
module.exports={audit};
if(require.main===module)audit().then(result=>{console.log(JSON.stringify(result,null,2));if(result.staleRecords.length)process.exitCode=1;}).catch(error=>{console.error(error);process.exitCode=1;});
