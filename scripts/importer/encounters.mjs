// Conservative activity extraction: only published list entries with known exact identities.
// Narrative text remains prose. No substring species matching, costume guesses or blanket shiny boosts.
import {isAllowedOgImage} from '../../src/image-policy.js';
import {htmlToLines,decode} from './text.mjs';
import {namesSpecies} from '../artwork-match.mjs';
import adapter from '../../public/event-adapter.js';
import contract from '../../public/event-contract.js';
import {phaseMarker,endsPhase,isRare,PHASE_HINT} from './phases.mjs';
import {clockRange} from './schedule-text.mjs';
import {parseDateRange} from './world.mjs';
const HEADS=[['wild',/^(?:wild encounters|in the wild|wild pok[eé]mon|wild spawns|spawns|rotating habitat hours)$/i],['raid',/^(?:(?:(?:one|two|three|four|five|[1-5])-star |mega |shadow )?raids(?: encounters)?|raid hour(?::.*)?)$/i],['max',/^(?:(?:(?:one|two|three|four|five|[1-5])-star )?(?:max|dynamax|gigantamax) battles(?::.*)?)$/i],['egg',/^(?:(?:2|5|7|10|12)\s*km )?eggs(?: hatches)?$/i],['incense',/^(?:(?:mighty|ticket(?:[- ]?holders?|[- ]?only)|all trainers|free)\s+)*incense(?: encounters?| pok[eé]mon| spawns)?$/i],['lure',/^lure(?: encounters)?$/i],['research',/^research encounters$/i]];
export function methodForHeading(text){return HEADS.find(([,pattern])=>pattern.test(text))?.[0]||null;}
const METHOD_LABEL={bonus:'Event bonuses',wild:'Wild encounters',raid:'Raids',max:'Max Battles',egg:'Eggs',incense:'Incense',lure:'Lure encounters',research:'Research encounters'};
// A phase with insufficient date evidence is held in diagnostics, outside the published roster.
export function extractEncounters(input,options={}){
 const lines=Array.isArray(input)?input:htmlToLines(input);
 return readEncounters(lines,options,!!options.span);
}
function readEncounters(lines,{dex=[],names=[],costumes=[],costumeCodes=new Map(),span=null,sourceUrl='',featuredMethod=null}={},phased){
 adapter.configureSpecies(dex);adapter.configureCostumes(costumes);
 const known=new Map(dex.map(p=>[p[1].toLowerCase(),{name:p[1],speciesId:String(p[0])}]));
 // Supplementary artwork/reward names are candidate labels, not a new Dex.
 // The real importer includes every Dex name in this list: overwriting those
 // entries would discard speciesId, and exact Crowned/Dynamax names would
 // become truthy, untyped aliases that bypass the form-specific resolver.
 names.forEach(name=>{if(typeof name==='string'&&!known.has(name.toLowerCase()))known.set(name.toLowerCase(),{name});});
 costumes.forEach(p=>{if(p&&p.name&&p.label)[p.name+' ('+p.label+')',p.name+' wearing '+p.label,p.name+' wearing a '+p.label,p.name+' wearing an '+p.label,p.name+' wearing the '+p.label].forEach(k=>known.set(k.toLowerCase(),{name:p.name,label:p.label,costume:true}));});
 const speciesByDex=new Map(dex.map(p=>[Number(p[0]),p[1]]));
 const pokemon=new Map(),encounters=[];let method=null,methodLevel=0,access='unknown';
 // Phase state: a heading marker lasts until a heading of the same or higher level; a paragraph marker lasts over the
 // list lines (and "You might even encounter" lead-ins) that follow it; a label line ("Raid Hour: Monday, November 9
 // Zacian") is its own phase. rare: the list after "You might even encounter ..." (any event, phased or not).
 const multiDay=phased&&String(span.start||'').slice(0,10)<String(span.end||'').slice(0,10);
 let phase=null,rare=false,sectionClock=null,shared=false,sharedHeading=false;
 const activities=new Map(),hints=[],unresolved=[];
 const marker=text=>multiDay?phaseMarker(text,{span,sectionClock}):null;
 const unresolvedMarker=text=>multiDay&&!endsPhase(text)&&(/^(?:day\s+\d|(?:morning|afternoon|evening)\s+phase|(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b)|\b(?:featured|appear|available|encounter)\b.*\bon\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.test(text));
 function activityFor(ph,m){
  if(!ph||!m)return 'main';
  const label=(ph.label||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  const id='src-'+m+'-'+ph.date.replace(/-/g,'')+
   (label&&methodForHeading(ph.label)!==m?'-'+label:'')+
   (ph.schedule?'-'+ph.schedule.start.slice(11,16).replace(':','')+'-'+ph.schedule.end.slice(0,10).replace(/-/g,'')+ph.schedule.end.slice(11,16).replace(':',''):'');
  if(!activities.has(id))activities.set(id,{id,kind:'day',presentation:'schedule',encounterMethod:m,title:ph.prefix+' · '+(ph.label||METHOD_LABEL[m]||m),phaseDate:ph.date,...(ph.endDate?{phaseEndDate:ph.endDate}:{}),...(ph.additional||ph.sharedMethod===m?{additional:true}:{}),...(ph.schedule?{schedule:ph.schedule}:{}),...(sourceUrl?{sourceUrl}:{})});
  return id;
 }
 const addEdge=(identityKey,m,ph)=>{
  if(ph?.unresolved){if(!unresolved.some(x=>x.method===m&&x.heading===ph.unresolved))unresolved.push({method:m,heading:ph.unresolved,sourceUrl});return;}
  encounters.push({identityKey,method:m,activityId:activityFor(ph,m),access:m==='incense'?access:rare?"If you're lucky":'unknown',...(shared&&!ph?{shared:true}:{})});
 };
 // Access is a section-level claim only when the publisher explicitly says
 // free/all Trainers or ticket holders; the event's general ticket status
 // must never turn an ordinary incense encounter into a paid encounter.
 const headingAccess=text=>/\bticket[- ]?(?:only|holders?|holding)\b|\bpaid\b/i.test(text)?'paid':
   /\ball trainers\b|\bfree\b/i.test(text)?'free':'unknown';
 const incenseAccessText=text=>/\b(?:incense|attract|encounters?)\b/i.test(text) ? headingAccess(text) : 'unknown';
 for(const line of lines){
  if(line.t==='h'){
    rare=false;shared=false;
    let retainPeerMethod=false;
    if(multiDay){
     if(phase&&(phase.origin==='p'||(line.level||2)<=phase.level))phase=null;
     if(unresolvedMarker(line.text)&&hints.length<3)hints.push(line.text.slice(0,120));
     const ph=marker(line.text);
     if(ph&&!ph.tail){
      // A shared method heading explicitly covers the event. The peer dates
      // immediately following it are subdivisions of that same section.
      retainPeerMethod=sharedHeading&&(line.level||2)===methodLevel;
      const sharedMethod=sharedHeading&&(line.level||2)>=methodLevel?method:null;
      phase={...ph,origin:'h',level:line.level||2,...(sharedMethod?{sharedMethod}:{})};
     }else if(unresolvedMarker(line.text)){
      retainPeerMethod=sharedHeading&&(line.level||2)===methodLevel;
      phase={unresolved:line.text.slice(0,120),origin:'h',level:line.level||2};
     }
    }
    const scope=multiDay&&/\s+(?:[–—-]\s+)?(?:both days|all days|every day|throughout the event)$/i.exec(line.text);
    const next=methodForHeading(scope?line.text.slice(0,scope.index):line.text)||(/^(?:event )?bonuses$/i.test(line.text)?'bonus':null)||(/^featured pok[eé]mon$/i.test(line.text)?featuredMethod:null);
    if(next){
      method=next;methodLevel=line.level||2;access=method==='incense'?headingAccess(line.text):'unknown';sectionClock=null;
      sharedHeading=!!scope;
      if(sharedHeading){phase=null;shared=true;}
    }
    else if(method==='incense'&&/\bticket\b/i.test(line.text)&&/\b(?:unown|latias|latios|mighty|incense)\b/i.test(line.text)){
      // A nested "Unown Ticket" or "Mighty Latias and Latios Ticket"
      // subheading remains within the sourced Incense pool.
      access='paid';
    }else if(!retainPeerMethod&&(!line.level||line.level<=methodLevel)){method=null;methodLevel=0;access='unknown';sectionClock=null;sharedHeading=false;}
    continue;
  }
  // Which phase this line belongs to, and whether it starts a rare list.
  let linePhase=null,lineLabelMethod=null,text=line.text;
  if(multiDay&&['li','p'].includes(line.t)){
   if(method&&PHASE_HINT.test(line.text)&&hints.length<3)hints.push(line.text.slice(0,120));
   const ph=endsPhase(line.text)?null:marker(line.text);
   if(endsPhase(line.text)){phase=null;rare=false;shared=true;}
   else if(ph&&ph.tail){shared=false;linePhase=ph;text=ph.tail;lineLabelMethod=methodForHeading(ph.label);if(line.t==='p'){phase=null;rare=false;}}
   else if(ph&&line.t==='p'){shared=false;phase={...ph,origin:'p'};rare=false;}
   else if(line.t==='p'&&unresolvedMarker(line.text)){shared=false;phase={unresolved:line.text.slice(0,120),origin:'p'};rare=false;}
   else if(line.t==='p'){if(isRare(line.text))rare=true;else{rare=false;if(phase&&phase.origin==='p')phase=null;}}
   if(!linePhase)linePhase=phase;
   // A named sub-window can introduce its encounter list in a paragraph.
   // Limit prose extraction to names explicitly following 'including'.
   const namedList=linePhase?.endDate&&/\bencounter\b.*?\bincluding\s+(.+?)(?:,?\s+and more!?|[.!]?$)/i.exec(text);
   if(namedList){
    if(/\badditional\b/i.test(text))linePhase={...linePhase,additional:true};
    text=namedList[1];
   }
   if(line.t==='p'&&ph&&!ph.tail)continue;
   // A time range with no date of its own ("from 6:00 p.m. to 7:00 p.m.") is the section's clock for label lines.
   if(line.t==='p'&&!ph){const c=clockRange(line.text);if(c&&!parseDateRange(line.text))sectionClock=c;}
  }else if(line.t==='p'){rare=isRare(line.text);}
  if(method==='incense'&&line.t==='p'){
    const explicit=incenseAccessText(line.text);
    if(explicit!=='unknown')access=explicit;
  }
  // Official lists may run a tier label and its Pokémon together in one line ("One-Star Raids Alolan Diglett* Female Frillish*"):
  // the label sets the method for that line only.
  let lineMethod=lineLabelMethod||method;
  const tier=/^((?:(?:one|two|three|four|five|six|[1-6])-star|mega|shadow|super mega)\s+(?:raids|max battles))\s+(?=\S)/i.exec(text);
  if(tier&&['li','p'].includes(line.t)&&!lineLabelMethod){lineMethod=methodForHeading(tier[1]);text=text.slice(tier[0].length);}
  if(lineMethod==='bonus'){
   if(line.t==='li'&&linePhase&&!linePhase.unresolved&&text.trim()){
    const a=activities.get(activityFor(linePhase,'bonus'));
    a.notes=[...new Set([...(a.notes||[]),text.trim()])];
   }
   continue;
  }
  if(!lineMethod||!['li','p'].includes(line.t))continue;
  // Exact costume identities named by icon file (pm25.fGOFEST_2024_STIARA) + alt text win over any bare species name on the same line.
  // Leek Duck also writes the alt as "Sun Crown Pikachu": then the exact icon code (dex|CODE) names the costume, but only
  // when that code is already a known costume (approved artwork manifest); an unknown code never invents one.
  // pokemon_icons/ refs (raid boss cards, but also sidebars) count only when the item's own text names that species.
  const iconed=(line.icons||[]).filter(ref=>ref.crop!==false||namesSpecies(text,speciesByDex.get(ref.dex))).map(ref=>({ref:ref.label?ref:{...ref,label:costumeCodes.get(ref.dex+'|'+ref.code)||''},species:speciesByDex.get(ref.dex)})).filter(x=>x.species&&x.ref.label);
  for(const {ref,species} of iconed){const p=adapter.pokemon({name:species,speciesId:String(ref.dex),costume:true,label:ref.label,collectionName:species+' ('+ref.label+')',shiny:'unknown',boostedShiny:null}),prior=pokemon.get(p.key);pokemon.set(p.key,prior?{...prior,...p}:p);addEdge(p.key,lineMethod,linePhase);}
  // The icons name only their own species: other names on the same line are still read below, but a name for an
  // iconed species ("Sun Crown Pikachu", or a bare "Pikachu" beside the costume icon) is that icon, not a second identity.
  const iconSpecies=iconed.map(x=>x.species.toLowerCase());
  for(const item of text.split(/,\s*|\s+and\s+|\*\s*/i)){
   // Leek Duck rows append the stat card ("Registeel 100% IV CP Level 20 1398 Counters"): only the name is identity.
   let label=item.replace(/\s+\d+%\s*IV\s+CP\b.*$/i,'').replace(/\s+Counters$/i,'').trim(),shiny='unknown',boostedShiny=null;
   if(iconSpecies.length){const words=' '+label.toLowerCase().replace(/[^a-z0-9.'’:-]+/g,' ')+' ';if(iconSpecies.some(name=>words.includes(' '+name+' ')))continue;}
   const claim=/\s*\((shiny available|boosted shiny|increased shiny (?:chance|odds)|not shiny eligible)\)$/i.exec(label);
   if(claim){shiny=/not /i.test(claim[1])?'no':'yes';boostedShiny=/boosted|increased/i.test(claim[1])?true:null;label=label.slice(0,claim.index).trim();}
   const candidate=known.get(label.toLowerCase());
   // An art-only alias lacks a species identity. Resolve its explicit form
   // against a real Dex base first; retain unknown aliases only as a final
   // conservative fallback after the declared form checks below.
   let declared=candidate&&candidate.speciesId?candidate:null;
   if(!declared){
    // "Zacian (Crowned Sword)": a published form of a known species is an exact identity (never a costume guess or a base-species substitute).
    const form=/^(.+?)\s+\(((?:crowned (?:sword|shield)|(?:altered|origin|incarnate|therian|attack|defense|speed|normal|sky|land|east|west|black|white)(?: forme?)?|alolan|galarian|hisuian|paldean))\)$/i.exec(label);
    const base=form&&known.get(form[1].toLowerCase());
    if(base&&base.speciesId&&!base.costume)declared={name:label,speciesId:base.speciesId};
    // Dynamax / Gigantamax rows name the species; the Max Battle heading is the evidence for the treatment.
    const dyn=/^(dynamax|gigantamax)\s+(.+)$/i.exec(label),dbase=dyn&&known.get(dyn[2].toLowerCase());
    if(!declared&&dbase&&dbase.speciesId&&!dbase.costume&&lineMethod==='max')declared={name:label,speciesId:dbase.speciesId};
   }
   if(!declared){
    // Published Crowned Sword Zacian / Crowned Shield Zamazenta names are
    // exact form identities, not ordinary Zacian or Zamazenta sprites.
    const crowned=/^Crowned (Sword|Shield) (Zacian|Zamazenta)$/i.exec(label);
    const base=crowned&&known.get(crowned[2].toLowerCase());
    if(base&&base.speciesId&&((crowned[1].toLowerCase()==='sword'&&crowned[2].toLowerCase()==='zacian')||(crowned[1].toLowerCase()==='shield'&&crowned[2].toLowerCase()==='zamazenta')))declared={name:label,speciesId:base.speciesId,formId:'crowned-'+crowned[1].toLowerCase(),collectionName:label};
   }
   if(!declared){
     // Published Unown letters are exact form identities: "Unown W" is
     // never an ordinary Unown base sprite or an invented costume.
     const unown=/^Unown\s+([A-Z!?])$/i.exec(label),base=unown&&known.get('unown');
     if(base&&base.speciesId&&!base.costume)declared={name:label,speciesId:base.speciesId,formId:unown[1].toLowerCase(),collectionName:label};
   }
   if(!declared){
     // Preserve gender explicitly named by the publisher. It is an
     // encounter identity even when no approved variant artwork is available.
     const g=/^(?:(female|male)\s+(.+)|(.+?)\s*\((female|male)\)|(.+?)\s*([♀♂]))$/i.exec(label);
     const base=g&&known.get((g[2]||g[3]||g[5]).toLowerCase());
     if(base&&base.speciesId&&!base.costume){
      const gender=(g[1]||g[4]||(g[6]==='♀'?'female':'male')).toLowerCase();
      const name=gender[0].toUpperCase()+gender.slice(1)+' '+base.name;
      declared={name,speciesId:base.speciesId,formId:gender,collectionName:name};
     }
   }
   if(!declared)declared=candidate||null;
   if(!declared)continue;
   if(lineMethod==='max'&&!declared.costume&&declared.speciesId&&!/^(?:dynamax|gigantamax)\b|\(/i.test(declared.name))declared={...declared,name:'Dynamax '+declared.name};
   const p=adapter.pokemon({...declared,shiny,boostedShiny}),prior=pokemon.get(p.key);
   pokemon.set(p.key,prior?{...prior,...p,shiny:p.shiny==='unknown'?prior.shiny:p.shiny}:p);
   addEdge(p.key,lineMethod,linePhase);
  }
 }
 // "Pyukumuku, originally discovered in the Alola region, makes its Pokémon GO debut. ... and it can be Shiny if you're lucky!"
 // One named Pokémon this page already lists, as the subject of a singular debut sentence: debut, and Shiny when the same
 // line says "it can be Shiny". Plural or unnamed claims ("Both can be Shiny", "The following Pokémon") stay prose.
 for(const line of lines){
  if(line.t==='h')continue;
  const m=/^([^,.!?]+?)(?:,[^.!?]*,)?\s+(?:makes|will make) its Pok[eé]mon GO debut\b/i.exec(String(line.text||''));
  if(!m)continue;
  const named=[...pokemon.values()].filter(p=>!p.costumeId&&String(p.name).toLowerCase()===m[1].trim().toLowerCase());
  if(named.length!==1)continue;
  const p=named[0],shiny=/\bit can be shiny\b/i.test(line.text)&&!/\bnot\b[^.!?]*\bshiny\b/i.test(line.text);
  pokemon.set(p.key,{...p,debut:true,...(shiny&&p.shiny==='unknown'?{shiny:'yes'}:{})});
 }
 const used=new Set(encounters.map(e=>e.identityKey));
 return {pokemon:[...pokemon.values()].filter(p=>used.has(p.key)),encounters,activities:[...activities.values()],phaseHints:hints,unresolvedPhases:unresolved};
}
export function mergeEncounters(results){
 const pokemon=new Map(),encounters=[],conflicts=[],disputed=new Set(),activities=new Map();
 // Dated activities by id, the most trusted source first (its title and times win).
 const rank=r=>r?.source?.trust==='official'?0:r?.source?.trust==='community'?1:2;
 const ordered=[...results].sort((a,b)=>rank(a)-rank(b));
 const slots=new Map();
 for(const result of ordered)for(const a of result.fields?.eventEncounters?.activities||[]){
  if(!a?.id||activities.has(a.id))continue;
  const method=contract.activityMethod(a),slot=method+'|'+(a.phaseDate||a.schedule?.start?.slice(0,10))+'|'+a.title.split(' · ').at(-1).toLowerCase();
  // With conflicting clocks for the same named phase, only the best
  // available publisher's clock is accepted. Equal-rank distinct windows
  // remain distinct activities.
  if(slots.has(slot)&&slots.get(slot)<rank(result))continue;
  slots.set(slot,rank(result));activities.set(a.id,a);
 }

 for(const result of results){for(const p of result.fields?.eventEncounters?.pokemon||[]){const old=pokemon.get(p.key);if(old&&old.shiny!=='unknown'&&p.shiny!=='unknown'&&old.shiny!==p.shiny){pokemon.set(p.key,{...old,shiny:'unknown',boostedShiny:null});conflicts.push({field:'shiny',identityKey:p.key});disputed.add(p.key);}else pokemon.set(p.key,old?{...old,...p,shiny:p.shiny==='unknown'?old.shiny:p.shiny,debut:typeof p.debut==='boolean'?p.debut:old.debut??null}:p);}encounters.push(...(result.fields?.eventEncounters?.encounters||[]));}
 disputed.forEach(key=>{const p=pokemon.get(key);pokemon.set(key,{...p,shiny:'unknown',boostedShiny:null});});
 // Validation and deduplication share the exact runtime contract.
 // An explicit, source-backed free/ticket access for the same Pokémon,
 // method and activity supersedes an earlier unclassified (unknown) edge.
 // Independent free and ticket encounters are NOT collapsed together.
 const unresolvedPhases=results.flatMap(r=>r.fields?.eventEncounters?.unresolvedPhases||[]);
 const scopedMethods=new Set([...activities.values()].map(a=>contract.activityMethod(a)));
 const affectedMethods=new Set(unresolvedPhases.map(row=>row.method));
 const selectedEdges=encounters.filter(e=>{
  if(e.activityId&&e.activityId!=='main')return activities.has(e.activityId);
  if(e.shared||(!affectedMethods.has(e.method)&&!scopedMethods.has(e.method)))return true;
  // A flat list cannot confirm availability throughout a changing event.
  // Unscoped encounters from the same source and method can coexist with its
  // dated ones (for example a week-long raid pool alongside Raid Hours).
  return !affectedMethods.has(e.method)&&results.some(r=>{
   const extracted=r.fields?.eventEncounters;
   return extracted?.activities?.some(a=>contract.activityMethod(a)===e.method&&(a.additional||/\b(?:raid|max battle) hour\b/i.test(a.title)))&&extracted.encounters.includes(e);
  });
 });
 const keyed=e=>[e.identityKey,e.method,e.activityId||'main'].join('|');
 const explicit=new Set(selectedEdges.filter(e=>e.access&&e.access!=='unknown').map(keyed));
 const knownAccess=selectedEdges.filter(e=>(e.access&&e.access!=='unknown')||!explicit.has(keyed(e)));
 const used=new Set(knownAccess.map(e=>e.identityKey));
 const normalized=contract.normalize({schemaVersion:1,eventId:'source-merge',title:'Source merge',pokemon:[...pokemon.values()].filter(p=>used.has(p.key)),encounters:knownAccess,activities:[...activities.values()]});
 return {pokemon:normalized.pokemon,encounters:normalized.encounters,activities:normalized.activities,encounterConflicts:conflicts,unresolvedPhases};
}

/** Restore only explicitly sourced, dated bosses from the curated activity schedule.
 *  The importer may flatten form labels from a publisher's icon markup;
 *  a verified Raid/Max Hour title remains the exact species/form evidence.
 *  Works for all events carrying the standard activity contract.
 */
export function reconcileActivityEncounters(existing, activities, options={}) {
 if (!Array.isArray(activities) || !activities.length) return existing;
 const rows=[];
 for (const activity of activities) {
  const kind=activity.kind;
  if (kind!=='raid-hour' && kind!=='max-battle-hour') continue;
  if (activity.schedule?.timeBasis!=='player-local' || !/^https:\/\//.test(activity.sourceUrl||'')) continue;
  const suffix=kind==='raid-hour'?'Raid Hour':'Max Battle Hour';
  const title=String(activity.title||'');
  if (!title.endsWith(' · '+suffix)) continue;
  const published=title.slice(0,-(' · '+suffix).length).trim();
  // Two bosses with a shared explicit Max variant: "Dynamax Latias & Latios".
  const duo=/^(Dynamax|Gigantamax) ([^&]+?)\s*&\s*([^&]+)$/i.exec(published);
  const names=duo?[duo[1]+' '+duo[2].trim(),duo[1]+' '+duo[3].trim()]:[published];
  rows.push({text:kind==='raid-hour'?'Raids':'Max Battles',t:'h',level:2});
  for(const name of names) rows.push({text:name,t:'li'});
 }
 if (!rows.length) return existing;
 const verified=extractEncounters(rows,{...options,span:null});
 if (!verified.encounters.length) return existing;
 const accepted=new Map(verified.pokemon.map(p=>[p.key,p]));
 const typed=new Set(verified.encounters.map(e=>{
  const p=accepted.get(e.identityKey);
  return p?e.method+'|'+p.speciesId:'';
 }).filter(Boolean));
 const existingPokemon=existing.pokemon||[],byKey=new Map(existingPokemon.map(p=>[p.key,p]));
 // A source icon marked an ordinary Regidrago as a Max encounter: replace it
 // only in the same method, never erase its possible ordinary wild/raid use.
 const retained=(existing.encounters||[]).filter(e=>{
  const p=byKey.get(e.identityKey);
  return !(p && !p.formId && typed.has(e.method+'|'+p.speciesId));
 });
 const used=new Set(retained.map(e=>e.identityKey));
 const pokemon=existingPokemon.filter(p=>used.has(p.key)||!(existing.encounters||[]).some(e=>e.identityKey===p.key));
 const rebuilt=mergeEncounters([
  {fields:{eventEncounters:{pokemon,encounters:retained,activities:existing.activities||[]}}},
  {fields:{eventEncounters:{...verified,encounters:verified.encounters.map(e=>({...e,shared:true}))}}}
 ],{span:options.span||null});
 return {...rebuilt,unresolvedPhases:existing.unresolvedPhases||[],encounterConflicts:[...(existing.encounterConflicts||[]),...(rebuilt.encounterConflicts||[])]};
}

export function posterFromHtml(html,pageUrl){
 const tags=String(html).match(/<meta\b[^>]*>/gi)||[];
 for(const tag of tags){if(!/\b(?:property|name)\s*=\s*["']og:image["']/i.test(tag))continue;const m=/\bcontent\s*=\s*(["'])(.*?)\1/i.exec(tag);if(!m)continue;try{const url=new URL(decode(m[2]),pageUrl);if(isAllowedOgImage(url.href))return url.href;}catch{}}
 return null;
}
