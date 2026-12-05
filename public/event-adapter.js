/* Read-only adapters for the established source formats. Never infer an encounter from artwork. */
(function(root,factory){var api=factory(typeof module==='object'&&module.exports?require('./event-contract.js'):root.GOEventContract,typeof module==='object'&&module.exports?require('./lib.js'):root.GOLIB);if(typeof module==='object'&&module.exports)module.exports=api;else root.GOEventAdapter=api;}(typeof globalThis!=='undefined'?globalThis:this,function(C,lib){
'use strict';
var species={},names={},costumeIndex={};
function configureSpecies(rows){species={};names={};(rows||[]).forEach(function(row){species[lib.norm(row[1])]=String(row[0]);names[String(row[0])]=row[1];});}
function costumeDescriptors(data,database){
 var result=[];
 (data&&data.events||[]).forEach(function(event){(event.art||[]).forEach(function(p){if(p&&p.costume&&p.label&&p.n)result.push({name:lib.parseForm(p.n).base,label:p.label,costumeId:lib.norm(p.label)});});});
 Object.keys(database&&database.pictures||{}).forEach(function(key){var bits=key.split('|');if(bits.length===2)result.push({name:names[species[lib.norm(bits[0])]]||bits[0],label:bits[1],costumeId:lib.norm(bits[1])});});
 return unique(result);
}
function configureCostumes(rows){costumeIndex={};(rows||[]).forEach(function(p){if(!p||!p.name||!p.label)return;var entry=Object.assign({},p,{speciesId:p.speciesId||species[lib.norm(p.name)]});[p.name+' ('+p.label+')',p.name+' wearing '+p.label,p.name+' wearing a '+p.label,p.name+' wearing an '+p.label,p.name+' wearing the '+p.label].forEach(function(name){costumeIndex[lib.norm(name)]=entry;});});}
function text(v){return typeof v==='string'?v.trim():'';}
function unique(rows){var seen=new Set();return rows.filter(function(row){var key=JSON.stringify(row);if(seen.has(key))return false;seen.add(key);return true;});}
function wall(v){if(v instanceof Date){if(!Number.isFinite(+v))return '';return v.getFullYear()+'-'+String(v.getMonth()+1).padStart(2,'0')+'-'+String(v.getDate()).padStart(2,'0')+'T'+String(v.getHours()).padStart(2,'0')+':'+String(v.getMinutes()).padStart(2,'0');}return text(v);}
function schedule(ev){if(ev.schedule)return ev.schedule;var s=ev.s||ev.start,e=ev.e||ev.end;if(!s||!e)return null;if(ev.utc===true){return {start:new Date(s).toISOString(),end:new Date(e).toISOString(),timeBasis:'instant'};}s=wall(s);e=wall(e);if(!s.includes('T')||!e.includes('T'))return null;if(/(?:Z|[+-]\d\d:\d\d)$/.test(s)&&/(?:Z|[+-]\d\d:\d\d)$/.test(e))return {start:s,end:e,timeBasis:'instant'};if(ev.timeZone||ev.timezone)return {start:s,end:e,timeBasis:'local',timeZone:ev.timeZone||ev.timezone,disambiguation:ev.disambiguation};if(ev.scope==='worldwide_local')return {start:s,end:e,timeBasis:'player-local'};return null;}
function pokemon(p){if(typeof p==='string')p={name:p};var full=text(p.name||p.n||p.speciesId),known=costumeIndex[lib.norm(full)]||(p.label?costumeIndex[lib.norm(full+' ('+p.label+')')]:null);if(known&&!p.costumeId)p=Object.assign({},p,{name:known.name,speciesId:known.speciesId,costume:true,label:known.label,costumeId:known.costumeId,collectionName:known.name+' ('+known.label+')'});var name=text(p.name||p.n||p.speciesId),form=lib.parseForm(name),suffix=/\(([^)]+)\)/.exec(name),base=form.base,variant=form.key||null;if(!species[lib.norm(base)]){var match=Object.keys(species).filter(function(k){return lib.norm(base).endsWith(k)&&lib.norm(base)!==k;}).sort(function(a,b){return b.length-a.length;})[0];if(match){var actual=names[species[match]],at=base.toLowerCase().lastIndexOf(actual.toLowerCase());if(at>0){variant=lib.norm(base.slice(0,at).replace(/forme?/ig,''));base=actual;}}}if(suffix&&!p.costume&&!p.costumeId)variant=lib.norm(suffix[1].replace(/forme?/ig,''));if(form.special)variant=variant?variant+'-'+form.special:form.special;var costume=p.costumeId||((p.costume||p.costumeUnresolved)?text(p.label)||(suffix&&suffix[1])||'unspecified '+name:null);var result={speciesId:text(p.speciesId)||species[lib.norm(base)]||lib.norm(base),formId:p.formId||variant||null,costumeId:costume?lib.norm(costume):null,name:name,label:costume?(text(p.label)||costume):null,collectionName:text(p.collectionName)||name,shiny:['yes','no','unknown'].indexOf(p.shiny)>=0?p.shiny:'unknown',assetKey:text(p.assetKey||p.asset)||null,debut:typeof p.debut==='boolean'?p.debut:null,boostedShiny:typeof p.boostedShiny==='boolean'?p.boostedShiny:null};result.key=C.identity(result);return result;}
function passReward(raw){
 var value=text(raw),level=/^(.+?)\s+\(Level (\d+)\)$/i.exec(value),name=level?level[1]:value,form=lib.parseForm(name);
 if(species[lib.norm(form.base)])return {type:'encounter',name:name,quantity:1,...(level?{level:+level[2]}:{})};
 var quantity=/^(?:(\d+)\s*[×x]\s+(.+)|(.+?)\s*[×x]\s*(\d+))$/i.exec(value);
 if(quantity){var amount=+(quantity[1]||quantity[4]),label=text(quantity[2]||quantity[3]);if(Number.isSafeInteger(amount)&&amount>0&&amount<=1e9&&!/[|,×·]/.test(label))return {type:/\b(candy|ball|stardust|xp|energy|pass|incubator|revive|potion|coin|pok[eé]coin|incense|lure|egg|berry)\b/i.test(label)?'item':'other',name:label,quantity:amount};}
 return value;
}
function splitRewards(v){return String(v).split(/\s+·\s+/).map(function(x){return passReward(x.trim());}).filter(function(x){return x!==''&&!/^[-–—]+$/.test(typeof x==='string'?x:'x');});}
function passFields(tickets){
 var stages=new Map(),other=[];
 (tickets||[]).forEach(function(row){var value=typeof row==='string'?row:row&&row.text||'',m=/^Rank (\d+)(?:\s+(Deluxe))?\s*:\s*(.+)$/i.exec(value);if(!m){other.push(row);return;}var rank=+m[1],stage=stages.get(rank)||{rank:rank};var pair=/^Free:\s*(.*?)\s*\|\s*Deluxe:\s*(.*)$/i.exec(m[3]);if(pair){stage.free=splitRewards(pair[1]);stage.deluxe=splitRewards(pair[2]);}else if(m[2])stage.deluxe=splitRewards(m[3]);else stage.rewards=splitRewards(m[3]);stages.set(rank,stage);});
 return {tickets:other,passes:stages.size?[{title:'GO Pass rewards',stages:Array.from(stages.values()).sort(function(a,b){return a.rank-b.rank;})}]:[]};
}
/* A Pokémon tied to a dated activity (for example one day of a two-day event) is shown in that activity. Its no-day
   encounter for the same method is a duplicate only when the dated activities carrying that method together cover every
   date of the event; otherwise the Pokémon may also appear on other days, so the no-day encounter stays. A specific
   access on a dropped encounter ("If you're lucky") moves onto the dated encounters. pokemonRefs are read here as well,
   because the contract only expands them later; both use the contract's normaliser. */
function eventDates(start,end){
 var s=text(start).slice(0,10),e=text(end).slice(0,10),out=[];
 if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!/^\d{4}-\d{2}-\d{2}$/.test(e))return out;
 for(var t=Date.parse(s+'T00:00:00Z'),last=Date.parse(e+'T00:00:00Z');t<=last&&out.length<400;t+=86400000)out.push(new Date(t).toISOString().slice(0,10));
 return out;
}
function dropSupersededMain(edges,activities,span){
 var days=span?eventDates(span.start,span.end):[];if(!days.length)return edges;
 var dated=new Map();(activities||[]).forEach(function(a){if(a&&a.id&&a.id!=='main'&&a.schedule&&a.schedule.start&&a.schedule.end)dated.set(a.id,a);});
 if(!dated.size)return edges;
 var byMethod=new Map();
 function note(identityKey,method,activity){
  var m=byMethod.get(method);if(!m){m={dates:new Set(),members:new Map()};byMethod.set(method,m);}
  eventDates(activity.schedule.start,activity.schedule.end).forEach(function(d){m.dates.add(d);});
  var key=C.encounterKey(identityKey,method),list=m.members.get(key)||[];if(list.indexOf(activity.id)<0)list.push(activity.id);m.members.set(key,list);
 }
 dated.forEach(function(a){var method=C.activityMethod(a);(a.pokemonRefs||[]).forEach(function(key){note(key,method,a);});});
 edges.forEach(function(e){if(e&&e.activityId&&dated.has(e.activityId))note(e.identityKey,text(e.method),dated.get(e.activityId));});
 var out=[],moved=[];
 edges.forEach(function(e){
  var main=e&&(!e.activityId||e.activityId==='main'),method=e&&text(e.method),m=main&&byMethod.get(method),key=main&&C.encounterKey(e.identityKey,method);
  var covered=m&&days.every(function(d){return m.dates.has(d);}),targets=covered&&m.members.get(key);
  if(!targets){out.push(e);return;}
  var access=C.specificAccess(e.access);
  if(access)targets.forEach(function(activityId){moved.push({identityKey:e.identityKey,method:method,activityId:activityId,access:access});});
 });
 return out.concat(moved);
}
function sourceActivityAlias(activity,curated){
 var peers=curated.filter(function(candidate){return C.activityMethod(activity)===C.activityMethod(candidate)&&activity.schedule&&candidate.schedule&&
  ['start','end','timeBasis','timeZone'].every(function(key){return activity.schedule[key]===candidate.schedule[key];});});
 return peers.length===1?peers[0].id:null;
}
function adapt(ev,details,info){
 if(ev.schemaVersion===1){var raw=Object.assign({},ev,{pokemon:(ev.pokemon||[]).map(function(p){return p.name?p:Object.assign({},p,{name:names[String(p.speciesId)]||String(p.speciesId)});})});return C.normalize(raw);}
 details=details||{};info=info||{};var id=text(ev.id||ev.eventId),title=text(ev.name||ev.t||ev.title);if(!id||!title)throw Error('Event requires a stable source ID and title');
 var fields=details.fields||{},roster=[],edges=[];
 /* The owner's curated split always wins; without one, the days the importer read from the sources are shown. */
 var activities=Array.isArray(ev.activities)&&ev.activities.length?ev.activities:(Array.isArray(details.activities)?details.activities:[]);
 // Explicit structured Pokémon and methods are authoritative. Legacy featured art stays in "Featured Pokémon".
 (details.pokemon||[]).concat(ev.pokemon||ev.featured||ev.art||[]).flatMap(function(item){if(typeof item==='string')return item.split(/,\s*|\s+and\s+/i);if(item&&typeof item.name==='string'&&/,|\s+and\s+/i.test(item.name))return item.name.split(/,\s*|\s+and\s+/i).map(function(name){return Object.assign({},item,{name:name});});return [item];}).filter(function(item){var name=typeof item==='string'?item:item&&item.name||item&&item.n||'';return !/\ball (?:four|[2-9]|forms|formes)\b/i.test(name);}).forEach(function(item){var p=pokemon(item);if(!p.speciesId)return;roster.push(p);var methods=typeof item==='object'&&Array.isArray(item.methods)?item.methods:[];if(typeof item==='object'&&item.role==='raid_boss')methods=['raid'];if(typeof item==='object'&&item.role==='max_boss')methods=['max'];if(!methods.length)methods=['other'];methods.forEach(function(method){edges.push({identityKey:p.key,method:method,activityId:typeof item==='object'?item.activityId:undefined,access:typeof item==='object'?item.access:undefined});});});
 (details.encounters||[]).concat(ev.encounters||[]).forEach(function(edge){edges.push(edge);});
 var rosterIndex=new Map();roster.forEach(function(p){var prior=rosterIndex.get(p.key);rosterIndex.set(p.key,prior?Object.assign({},p,prior,{assetKey:prior.assetKey||p.assetKey}):p);});roster=Array.from(rosterIndex.values());var explicit=new Set(edges.filter(function(e){return e.method!=='other';}).map(function(e){return e.identityKey;}));edges=edges.filter(function(e){return e.method!=='other'||!explicit.has(e.identityKey);});
 /* Curated activities keep their IDs. Match generated edges by the exact
    schedule and encounter method, and keep independent source activities. */
 var sourceActivities=Array.isArray(details.activities)?details.activities:[];
 var aliases=new Map();
 if(activities!==sourceActivities){
  activities=activities.slice();
  var curated=activities.slice();
  sourceActivities.forEach(function(a){
   var alias=sourceActivityAlias(a,curated);
   if(alias)aliases.set(a.id,alias);
   else if(!activities.some(function(b){return b.id===a.id;}))activities.push(a);
  });
 }
 var shown=new Set(activities.map(function(a){return a&&a.id;}));
 edges=edges.map(function(e){return aliases.has(e.activityId)?Object.assign({},e,{activityId:aliases.get(e.activityId)}):e;})
  .filter(function(e){return !e.activityId||e.activityId==='main'||shown.has(e.activityId);});
 if(!sourceActivities.length)edges=dropSupersededMain(edges,activities,schedule(ev)||{start:wall(ev.s||ev.start),end:wall(ev.e||ev.end)});
 var notes=(ev.notes||ev.p||[]).filter(function(n){return typeof n==='string'&&!(lib.isPlaceholder&&lib.isPlaceholder(n));});
 var rows={};Object.keys(fields).forEach(function(k){rows[k]=(fields[k]||[]).filter(function(r){return r&&text(r.text);});});
 var result={schemaVersion:1,eventId:id,aliases:unique([].concat(ev.aliases||[],ev.aliasIds||[],details.aliases||[]).filter(Boolean)),family:C.classify(title,ev.kind),title:title,lifecycle:ev.lifecycle||'announced',attendance:lib.attendanceOf(ev)==='in-person'?'in-person':'',location:ev.location||ev.place||ev.where||ev.region||null,image:text(ev.img||ev.image||details.image)||null,notes:notes,schedule:null,pokemon:unique(roster),encounters:edges,activities:activities,bonuses:unique([].concat(ev.bonuses||[],rows.bonuses||[])),research:unique([].concat(details.researchTasks||[],rows.research||[])),passes:ev.passes||[],tickets:unique([].concat(ev.tickets||[],rows.tickets||[])),sources:unique([].concat(ev.sources||[],details.sources||[],info.source?[info.source]:[],ev.link||ev.sourceUrl?[{url:ev.link||ev.sourceUrl,name:ev.source||'Event source'}]:[])),internalValidation:{highlights:Array.isArray(details.highlights)?details.highlights:[],warnings:[],lifecycleDeclared:typeof ev.lifecycle==='string',conflicts:[].concat(details.conflicts||[],details.encounterConflicts||[]),fields:rows,info:info.info||[],...(Array.isArray(details.supersededPhaseIds)?{supersededPhaseIds:details.supersededPhaseIds}:{}),detailRefs:[].concat(ev.detailIds||[],ev.season&&ev.season.detailId||[]),legacyDates:{start:wall(ev.s||ev.start),end:wall(ev.e||ev.end)}}};
 var ranks=passFields(result.tickets);if(ranks.passes.length){result.tickets=ranks.tickets;result.passes=result.passes.concat(ranks.passes);}
 try{result.schedule=schedule(ev);return C.normalize(result);}catch(error){if(!/schedule|IANA|local|boundary|offset/i.test(error.message))throw error;result.schedule=null;result.internalValidation.warnings.push(error.message);return C.normalize(result);}
}
function retain(previous,next){if(!previous)return next;if(previous.eventId!==next.eventId)throw Error('Cannot retain data across identities');var out=Object.assign({},next);if(previous.internalValidation&&previous.internalValidation.imageReviewed&&!(next.internalValidation&&next.internalValidation.imageReviewed)){out.image=previous.image||null;out.internalValidation=Object.assign({},next.internalValidation,{imageReviewed:true});}if(previous.lifecycle==='cancelled'&&!(next.internalValidation&&next.internalValidation.lifecycleDeclared))out.lifecycle='cancelled';if(next.lifecycle!=='cancelled'&&next.completeness!=='complete'){
 ['bonuses','research','passes','tickets','notes'].forEach(function(k){if(!out[k]||!out[k].length)out[k]=(previous[k]||[]).slice();});
 if(next.completeness!=='complete'){var seen=new Map();(previous.pokemon||[]).concat(next.pokemon||[]).forEach(function(p){var old=seen.get(p.key);var merged=Object.assign({},old||{},p);if(old){['debut','boostedShiny','assetKey'].forEach(function(k){if(p[k]===null||p[k]===undefined)merged[k]=old[k];});if(p.shiny==='unknown'&&!(next.internalValidation&&next.internalValidation.conflicts||[]).some(function(c){return c.identityKey===p.key;}))merged.shiny=old.shiny;}seen.set(p.key,merged);});out.pokemon=Array.from(seen.values());
 var superseded=new Set((next.internalValidation&&next.internalValidation.supersededPhaseIds||[]).filter(function(id){return /^src-/.test(id);}));
 var acts=new Map();(previous.activities||[]).filter(function(a){return !superseded.has(a.id);}).concat(next.activities||[]).forEach(function(a){acts.set(a.id,a);});
 var curated=Array.from(acts.values()).filter(function(a){return !/^src-/.test(a.id);});
 var aliases=new Map();
 acts.forEach(function(a){
  if(!/^src-/.test(a.id))return;
  var alias=sourceActivityAlias(a,curated);
  if(alias){aliases.set(a.id,alias);acts.delete(a.id);}
 });
 out.activities=Array.from(acts.values());
 out.encounters=unique((previous.encounters||[]).filter(function(e){return !superseded.has(e.activityId);})
  .concat(next.encounters||[]).map(function(e){return aliases.has(e.activityId)?Object.assign({},e,{activityId:aliases.get(e.activityId)}):e;}));
 // The importer has already separated shared and dated encounters. The
 // legacy per-method duplicate heuristic applies only to curated rows.
 if(!out.activities.some(function(a){return /^src-/.test(a.id);}))out.encounters=dropSupersededMain(out.encounters,out.activities,out.schedule||previous.schedule||(next.internalValidation&&next.internalValidation.legacyDates));}
 if(!out.schedule)out.schedule=previous.schedule||null;if(!out.image&&!(next.internalValidation&&next.internalValidation.imageReviewed))out.image=previous.image||null;
 }out.aliases=unique((previous.aliases||[]).concat(next.aliases||[]));out.sources=unique((previous.sources||[]).concat(next.sources||[]));return C.normalize(out);}

/* When a verified source ties Gimmighoul to Coin Bag, the encountered form
   is Roaming, not the default Chest. This is view-only identity repair,
   generic to future sourced Coin Bag events, and never mutates Collection. */
function coinBagRoaming(model,details){
 var fields=details&&details.fields||model.internalValidation&&model.internalValidation.fields||{};
 var confirmed=['bonuses','shiny'].some(function(k){return (fields[k]||[]).some(function(row){
  var t=text(row&&row.text||row),status=row&&row.status||'';
  return /\bcoin bag\b/i.test(t)&&/\bgimmighoul\b/i.test(t)&&
    (!status||['official','verified','corroborated','single'].indexOf(status)>=0);
 });});
 if(!confirmed)return model;
 var original=(model.pokemon||[]).filter(function(p){return String(p.speciesId)==='999'&&!p.formId&&!p.costumeId;});
 var oldKeys=new Set(original.map(function(p){return p.key;}));
 // The loose importer classified the Coin Bag's ordinary "Gimmighoul"
 // source illustration as a wild Chest Form. Remove only base-form wild/other
 // edges, not independently sourced raids, eggs or costumes.
 var encounters=(model.encounters||[]).filter(function(e){
  return !oldKeys.has(e.identityKey)||!['wild','other'].includes(e.method);
 });
 var inUse=new Set(encounters.map(function(e){return e.identityKey;}));
 var pokemon=(model.pokemon||[]).filter(function(p){return !oldKeys.has(p.key)||inUse.has(p.key);});
 var roaming=pokemon.find(function(p){return String(p.speciesId)==='999'&&lib.norm(p.formId)==='roaming'&&!p.costumeId;});
 if(!roaming){roaming=pokemonForCoinBag();pokemon.push(roaming);}
 if(!encounters.some(function(e){return e.identityKey===roaming.key&&e.access==='Coin Bag';})){
  encounters.push({identityKey:roaming.key,method:'other',activityId:'main',access:'Coin Bag'});
 }
 return C.normalize(Object.assign({},model,{pokemon:pokemon,encounters:encounters}));
}
function pokemonForCoinBag(){return pokemon({speciesId:'999',name:'Gimmighoul (Roaming Form)',formId:'roaming',collectionName:'Gimmighoul (Roaming Form)',shiny:'unknown'});}

/* An explicitly complete sourced egg pool takes precedence over a stale
   catalogue's broader/merged egg roster. Only egg edges are replaced; any
   independently sourced raids, wild spawns, Collection IDs remain intact. */
function reconcileSourcedEggs(model,details){
 // The combined source read model may merge prose from several pages while
 // retaining the one complete source-specific hatch roster separately.
 var source=details&&details.eggPool||details;
 var eggNotes=source&&source.fields&&source.fields.eggs||[];
 var complete=eggNotes.some(function(row){
  var t=text(row&&row.text||row),status=row&&row.status||'';
  return /\bthe following pok[eé]mon hatch from\b|\bthese pok[eé]mon will hatch from\b/i.test(t)&&
    (!status||['official','verified','corroborated','single'].indexOf(status)>=0);
 });
 if(!complete)return model;
 var sourceEggs=(source.encounters||[]).filter(function(e){return e&&e.method==='egg';});
 if(!sourceEggs.length)return model;
 var sourcePokemon=new Map((source.pokemon||[]).map(function(p){return [p.key,p];}));
 if(sourceEggs.some(function(e){return !sourcePokemon.has(e.identityKey);}))return model;
 var oldEggs=(model.encounters||[]).filter(function(e){return e.method==='egg';});
 var oldKeys=new Set(oldEggs.map(function(e){return e.identityKey;}));
 var kept=(model.encounters||[]).filter(function(e){return e.method!=='egg';});
 var retainedKeys=new Set(kept.map(function(e){return e.identityKey;}));
 var roster=(model.pokemon||[]).filter(function(p){return !oldKeys.has(p.key)||retainedKeys.has(p.key);});
 var have=new Set(roster.map(function(p){return p.key;}));
 sourceEggs.forEach(function(e){var p=sourcePokemon.get(e.identityKey);if(!have.has(p.key)){roster.push(p);have.add(p.key);}});
 var encounters=kept.concat(sourceEggs.map(function(e){
  return {identityKey:e.identityKey,method:'egg',activityId:'main',access:e.access||'unknown'};
 }));
 return C.normalize(Object.assign({},model,{pokemon:roster,encounters:encounters}));
}
function collectionName(p){
 var prefixes={alola:'Alolan',galar:'Galarian',hisui:'Hisuian',paldea:'Paldean',mega:'Mega',primal:'Primal',gmax:'Gigantamax',gigantamax:'Gigantamax',shadow:'Shadow',purified:'Purified',dynamax:'Dynamax'};
 var name=p.collectionName||p.name||p.speciesId,form=lib.parseForm(name);
 if(p.costumeId){var label=p.label||p.costumeId;if(name.toLowerCase().indexOf(label.toLowerCase())<0)name+=' ('+label+')';return name;}
 // Explicit species/form identities map to the name understood by /api/art.
 // Both legacy labels and structured imports use these names on every event/raid.
 var exactFormNames={'382|primal':'Primal Kyogre','383|primal':'Primal Groudon','888|crownedsword':'Crowned Sword Zacian','889|crownedshield':'Crowned Shield Zamazenta','999|roaming':'Gimmighoul (Roaming Form)','999|roamingform':'Gimmighoul (Roaming Form)','999|chest':'Gimmighoul (Chest Form)','999|chestform':'Gimmighoul (Chest Form)'};
 // Form IDs from different sources contain separators inconsistently. Only
 // *artwork display* normalises the key; encounter and Collection IDs do not change.
 var formKey=String(p.speciesId||'')+'|'+lib.norm(p.formId||'');
 if(p.formId&&exactFormNames[formKey])return exactFormNames[formKey];
 if(p.formId&&/-shadow$|-purified$|-dynamax$/.test(p.formId))return null;
 if(!p.formId||p.formId==='base'||form.key||form.special)return name;
 if(prefixes[p.formId])return prefixes[p.formId]+' '+name;
 if(p.formId==='mega-x'||p.formId==='mega-y')return 'Mega '+name+' '+p.formId.slice(-1).toUpperCase();
 return null; // An unrecognized form can never inherit base-species ownership.
}
return {adapt:adapt,pokemon:pokemon,schedule:schedule,retain:retain,collectionName:collectionName,configureSpecies:configureSpecies,configureCostumes:configureCostumes,costumeDescriptors:costumeDescriptors,passFields:passFields,coinBagRoaming:coinBagRoaming,reconcileSourcedEggs:reconcileSourcedEggs};
}));
