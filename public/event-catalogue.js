/* Validate the whole read model before replacing a known-good catalogue. Shared by publisher and browser. */
(function(root,factory){var api=factory(typeof module==='object'&&module.exports?require('./event-contract.js'):root.GOEventContract,typeof module==='object'&&module.exports?require('./event-identity.js'):root.GOEventIdentity);if(typeof module==='object'&&module.exports)module.exports=api;else root.GOEventCatalogue=api;}(typeof globalThis!=='undefined'?globalThis:this,function(contract,identity){
 'use strict';
 function validate(snapshot){
  var events=[],rejections=[],conflicts=[];
  if(!snapshot||snapshot.schemaVersion!==1||!Array.isArray(snapshot.events))rejections.push({eventId:null,error:'Invalid v1 catalogue'});
  else if(!snapshot.events.length)rejections.push({eventId:null,error:'Empty public catalogue is not a published snapshot'});
  else snapshot.events.forEach(function(raw){try{
   var event=contract.normalize(raw),redirects=event.internalValidation.verifiedRedirectAliases;
   if(redirects!==undefined&&(!Array.isArray(redirects)||redirects.some(function(id){return !/^(?:leekduck|hub):[a-z0-9-]+$/i.test(id)||event.aliases.indexOf(id)<0;})))throw Error('Invalid verified event redirect aliases');
   events.push(event);
  }catch(error){rejections.push({eventId:raw&&raw.eventId||null,error:error.message});}});
  var index=identity.reconcile(events);conflicts=index.conflicts;
  return {valid:!rejections.length&&!conflicts.length,events:events,index:index,diagnostics:{rejectedCount:rejections.length,rejections:rejections,conflicts:conflicts}};
 }
 // A previously misclassified dated world alias may resolve to its own
 // canonical occurrence when fresh source evidence separates the two windows.
 function verifiedOccurrenceSplit(event,replacement,target,id){
  if(!replacement||!target||id===event.eventId||id!==target.eventId||
     replacement.eventId!==event.eventId||!/^w-/.test(id)||
     target.internalValidation.collection!=='world-events'||replacement.internalValidation.collection!=='events')return false;
  function days(model){
   var dates=model.schedule||model.internalValidation.legacyDates||{};
   var start=String(dates.start||'').slice(0,10),end=String(dates.end||'').slice(0,10);
   return /^\d{4}-\d{2}-\d{2}$/.test(start)&&/^\d{4}-\d{2}-\d{2}$/.test(end)?[start,end]:null;
  }
  var before=days(event),corrected=days(replacement),separate=days(target);
  if(!before||!corrected||!separate||before[0]!==separate[0]||before[1]!==separate[1]||
     !(corrected[1]<separate[0]||separate[1]<corrected[0]))return false;
  return target.sources.some(function(source){return source.id==='leekduck'&&
   /^https:\/\/(?:www\.)?leekduck\.com\/events\/[a-z0-9-]+\/?$/i.test(source.url)&&
   event.sources.some(function(old){return old.url===source.url;})&&
   !replacement.sources.some(function(current){return current.url===source.url;});});
 }
 // A source can put the old page back online as a separately dated occurrence.
 // Only reverse a previously verified redirect alias when its own page returns.
 function verifiedRedirectSplit(event,replacement,target,id){
  if(!replacement||!target||replacement.eventId!==event.eventId||target.eventId!==id||
     (event.internalValidation.verifiedRedirectAliases||[]).indexOf(id)<0||!target.schedule||!replacement.schedule||
     target.internalValidation.collection!=='source-details')return false;
  var parts=/^(leekduck|hub):([a-z0-9-]+)$/i.exec(id);
  if(!parts)return false;
  var domain=parts[1]==='leekduck'?'leekduck.com/events/':'pokemongohub.net/post/event/';
  var page='https://'+domain+parts[2];
  function isPage(source){return String(source.url||'').replace(/^https:\/\/www\./i,'https://').replace(/\/$/,'')===page;}
  return target.sources.some(isPage)&&!replacement.sources.some(isPage);
 }
 function prepare(candidate,previous){
  var next=validate(candidate),old=validate(previous);
  // Published history is retained, including expired/cancelled events. Canonical replacements
  // must keep the former ID as an alias so saved links survive. Never infer deletion by count.
  if(next.valid&&old.valid){
   old.events.forEach(function(event){
    var replacement=next.index.resolve(event.eventId);
    [event.eventId].concat(event.aliases||[]).forEach(function(id){
     var target=next.index.resolve(id);
     if((!target||replacement!==target)&&!verifiedOccurrenceSplit(event,replacement,target,id)&&!verifiedRedirectSplit(event,replacement,target,id))next.diagnostics.rejections.push({eventId:event.eventId,error:'Published event identity disappeared or changed target: '+id});
    });
   });
   next.diagnostics.rejectedCount=next.diagnostics.rejections.length;
   next.valid=!next.diagnostics.rejectedCount;
  }
  if(next.valid)return {accepted:true,snapshot:Object.assign({},candidate,{events:next.events}),events:next.events,index:next.index,diagnostics:next.diagnostics};
  var snapshot=old.valid?Object.assign({},previous,{events:old.events}):null;
  return {accepted:false,snapshot:snapshot,events:snapshot?old.events:[],index:snapshot?old.index:identity.reconcile([]),diagnostics:Object.assign({retained:!!snapshot,previousValid:old.valid},next.diagnostics)};
 }
 return {validate:validate,prepare:prepare};
}));
