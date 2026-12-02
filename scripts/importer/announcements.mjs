// Publish newly discovered event articles even when no curated event or venue exists yet.
import {isAllowedOgImage} from '../../src/image-policy.js';
import {sourceFor} from './sources.mjs';
import {decode,stripSiteSuffix} from './text.mjs';
import {isNewsNotEvent,isRoundupNews,parseDateRange} from './world.mjs';
import {extractEncounters,posterFromHtml,methodForHeading} from './encounters.mjs';
import adapter from '../../public/event-adapter.js';
import contract from '../../public/event-contract.js';
import clock from '../../public/event-clock.js';
function eventObjects(html){const events=[];for(const tag of String(html).matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){try{const visit=value=>{if(Array.isArray(value)){value.forEach(visit);return;}if(!value||typeof value!=='object')return;const types=[].concat(value['@type']||[]);if(types.some(t=>typeof t==='string'&&/Event$/.test(t)))events.push(value);else if(value['@graph'])visit(value['@graph']);};visit(JSON.parse(tag[1]));}catch{/* prose fallback only; malformed machine data is never guessed */}}return events;}
export function announcementFromPage(page,options={}){
 const source=sourceFor(page.url);if(!source||source.id!==page.source||!source.pattern.test(page.url))return null;
 const url=new URL(page.url),title=String(page.title||'').trim(),structured=eventObjects(page.html),event=structured.length===1?structured[0]:null;
 const eventPath=source.id==='leekduck'&&url.pathname.startsWith('/events/')||source.id==='hub'&&url.pathname.startsWith('/post/event/');
 const officialEvent=source.id==='official'&&(contract.classify(title)!=='other'||/\bevent\b/i.test(title)||/<h[1-4][^>]*>\s*(?:Event bonuses|Wild encounters|Raids)\s*</i.test(page.html||''));
 if(!event&&!eventPath&&!officialEvent)return null;
 if(!title||/\b(?:monthly events|event calendar|events (?:in|for)|round.?up)\b/i.test(title))return null;
 // Ticketing, app and feature news is not an event, even when it names one ("... just in time for Pokémon GO Tour: Alola").
 if(!event&&isNewsNotEvent(title,page.url))return null;
 const slug=url.pathname.split('/').filter(Boolean).pop(),id=source.id+':'+slug;
 const fields=page.fields||{},extracted=extractEncounters(page.html,options);
 const location=event&&event.location,place=typeof location==='string'?location:location&&typeof location.name==='string'?location.name:null;
 const dateText=(fields.dates||[]).find(text=>typeof text==='string'&&text.length<=180)||'';
 const statusDeclared=!!(event&&typeof event.eventStatus==='string');
 const raw={schemaVersion:1,eventId:id,title:event&&typeof event.name==='string'?event.name:title,dateText:dateText,family:contract.classify(title),lifecycle:event&&/EventCancelled$/.test(event.eventStatus||'')?'cancelled':event&&/EventPostponed$/.test(event.eventStatus||'')?'postponed':'announced',attendance:event&&/OfflineEventAttendanceMode$/.test(event.eventAttendanceMode||'')?'in-person':'',location:place,image:posterFromHtml(page.html,page.url),pokemon:extracted.pokemon,encounters:extracted.encounters,activities:[],bonuses:fields.bonuses||[],research:fields.researchTasks||[],tickets:fields.tickets||[],sources:[{id:source.id,name:source.name,trust:source.trust,url:page.url}],internalValidation:{native:true,lifecycleDeclared:statusDeclared,warnings:[],fields:Object.fromEntries(Object.entries(fields).filter(([k,v])=>Array.isArray(v)&&k!=='researchTasks').map(([k,v])=>[k,v.map(text=>({text}))])),legacyDates:{start:event&&typeof event.startDate==='string'?event.startDate:'',end:event&&typeof event.endDate==='string'?event.endDate:''}}};
 if(event&&event.startDate&&event.endDate){const start=String(event.startDate),end=String(event.endDate),zone=event.eventSchedule&&event.eventSchedule.scheduleTimezone;if(/(?:Z|[+-]\d{2}:\d{2})$/.test(start)&&/(?:Z|[+-]\d{2}:\d{2})$/.test(end))raw.schedule={start,end,timeBasis:'instant'};else if(zone)raw.schedule={start,end,timeBasis:'local',timeZone:zone};}
 if(event&&event.subEvent){
  const roster=new Map(raw.pokemon.map(p=>[p.key,p])),specific=[];
  function children(nodes,parent='main'){
   [].concat(nodes||[]).forEach((node,index)=>{
    if(!node||typeof node!=='object')return;
    const identifier=typeof node.identifier==='string'?node.identifier:typeof node['@id']==='string'?node['@id']:parent+':'+index;
    const activity={id:'activity:'+identifier,parentId:parent,title:typeof node.name==='string'?node.name:'Activity',kind:methodForHeading(node.name||'')||'other'};
    if(/\b(?:rotat(?:ion|ions|ing)|habitats?)\b/i.test(activity.title)||node.additionalType==='rotation')activity.presentation='rotation';
    else if(parent!=='main'&&raw.activities.some(a=>a.id===parent&&a.presentation==='rotation'))activity.presentation='rotation';
    if(node.startDate&&node.endDate){const start=String(node.startDate),end=String(node.endDate);if(/(?:Z|[+-]\d{2}:\d{2})$/.test(start)&&/(?:Z|[+-]\d{2}:\d{2})$/.test(end))activity.schedule={start,end,timeBasis:'instant'};else if(raw.schedule&&raw.schedule.timeBasis==='local')activity.schedule={start,end,timeBasis:'local',timeZone:raw.schedule.timeZone};}
    const sub=extractEncounters(typeof node.description==='string'?node.description:'',options);
    for(const p of sub.pokemon){const prior=roster.get(p.key);roster.set(p.key,prior?{...prior,...p,shiny:p.shiny==='unknown'?prior.shiny:p.shiny}:p);}
    const access=typeof node.isAccessibleForFree==='boolean'?(node.isAccessibleForFree?'free':'paid'):'unknown';
    specific.push(...sub.encounters.map(e=>({...e,activityId:activity.id,access})));
    raw.activities.push(activity);children(node.subEvent,activity.id);
   });
  }
  children(event.subEvent);const scoped=new Set(specific.map(e=>e.identityKey+'|'+e.method));raw.pokemon=[...roster.values()];raw.encounters=raw.encounters.filter(e=>!scoped.has(e.identityKey+'|'+e.method)).concat(specific);
 }
 if(event&&event.description)raw.notes=[decode(String(event.description).replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim()];
 if(event&&event.image){const image=[].concat(event.image).map(v=>typeof v==='string'?v:v&&v.url).find(v=>typeof v==='string'&&isAllowedOgImage(v));if(image)raw.image=image;}
 if(event&&event.offers)raw.tickets=[].concat(event.offers).filter(o=>o&&typeof o==='object').map(o=>({title:typeof o.name==='string'?o.name:'Ticket',url:typeof o.url==='string'?o.url:null,...(o.price!==undefined&&Number.isFinite(Number(o.price))&&Number(o.price)>=0&&/^[A-Z]{3}$/.test(o.priceCurrency||'')?{price:{amount:Number(o.price),currency:o.priceCurrency}}:{})}));
 const ranks=adapter.passFields(raw.tickets);if(ranks.passes.length){raw.passes=ranks.passes;raw.tickets=ranks.tickets;}
 for(const activity of raw.activities){if(activity.schedule){try{clock.validateSchedule(activity.schedule);}catch(error){raw.internalValidation.warnings.push(activity.id+': '+error.message);activity.schedule=null;}}}
 // Invalid dates do not erase a newly announced event or invent an interval.
 try{return contract.normalize(raw);}catch(error){if(!/schedule|IANA|boundary|offset|local/i.test(error.message))throw error;raw.schedule=null;raw.internalValidation.warnings.push(error.message);return contract.normalize(raw);}
}

// Dates a source wrote in words but no structured schedule carried ("The Max Battle Day event will take place on
// December 5, 2026 from 2 pm to 5 pm", or a Leek Duck address such as raidhour20261118 with "6:00 p.m. to 7:00 p.m.").
// Player-local; without a time of day the whole days are used. Null when no date is found.
// "2:00 p.m. to 5:00 p.m.", and "2 to 5 pm" (the first time takes the second's half of the day, or a.m. when that
// would put it after the end: "11 to 2 pm").
const TIMES=/\b(\d{1,2})(?::(\d\d))?\s*(?:([ap])\.?\s*m\.?)?(?:\s+local time)?\s*(?:to|until|–|-)\s*(?:approximately\s+)?(\d{1,2})(?::(\d\d))?\s*([ap])\.?\s*m\b/i;
const clockOf=(h,m,ap)=>String((+h%12)+(ap.toLowerCase()==='p'?12:0)).padStart(2,'0')+':'+(m||'00');
// Lines about buying, ticket sales or expiry give other dates than the event's own ("Ticketing opens November 20",
// "Expires January 31, 2027"), so they are never the schedule.
const NOT_EVENT_DATE=/\bticketing\b|\bon sale\b|\bsales?\b|\bpurchas|\bbuy\b|\bexpir(?:e|es|ed|y|ation)\b|\bredeem|\bclaim (?:it |them )?by\b/i;
export function scheduleFromText(texts,url='',today=new Date().toISOString().slice(0,10)){
 // A sale line that itself gives the event's hours ("Tickets on sale now: Saturday, December 5, 2026, 2 to 5 pm") is kept.
 const lines=(texts||[]).map(t=>String(t||'')).filter(t=>t&&(!NOT_EVENT_DATE.test(t)||TIMES.test(t)));
 // The caller's order is kept (Dates rows first); within it a line with both a date and a time range wins.
 let dates=null,timeText='';
 for(const pass of [t=>TIMES.test(t),()=>true]){
  for(const text of lines){if(!pass(text))continue;const r=parseDateRange(text,+today.slice(0,4),today);if(r){dates=r;timeText=text;break;}}
  if(dates)break;
 }
 if(!dates){let slug='';try{slug=new URL(url).pathname.split('/').filter(Boolean).pop()||'';}catch{}
  const m=/(20\d\d)-?(0[1-9]|1[0-2])-?(0[1-9]|[12]\d|3[01])(?!\d)/.exec(slug);if(!m)return null;
  dates={start:m[1]+'-'+m[2]+'-'+m[3],end:m[1]+'-'+m[2]+'-'+m[3]};timeText=lines.find(t=>TIMES.test(t))||'';}
 const t=TIMES.exec(timeText);
 let endDate=dates.end;
 const endClock=t?clockOf(t[4],t[5],t[6]):'23:59';
 let startClock=t?clockOf(t[1],t[2],t[3]||t[6]):'00:00';
 if(t&&!t[3]&&startClock>endClock)startClock=clockOf(t[1],t[2],'a');
 // "9:00 p.m. to 1:00 a.m." on one day runs overnight into the next.
 if(t&&dates.start===dates.end&&endClock<=startClock)endDate=new Date(Date.parse(dates.end+'T00:00:00Z')+864e5).toISOString().slice(0,10);
 const schedule={start:dates.start+'T'+startClock,end:endDate+'T'+endClock,timeBasis:'player-local'};
 try{clock.validateSchedule(schedule);}catch{return null;}
 return schedule.end>schedule.start?schedule:null;
}
// Applied to every published detail with an announcement model, each run: the official " — Pokémon GO" suffix goes,
// a "[Canceled]" title is cancelled, a round-up of several events' dates ("Save the dates for next Season's Community
// Days!", never one naming a venue, Fest, Tour or Wild Area) or ticketing/app news is reference material rather than an event, and dates written in the source are used.
export function refineDetail(detail,{today=new Date().toISOString().slice(0,10)}={}){
 if(!detail||typeof detail!=='object')return detail;
 if(typeof detail.name==='string')detail.name=stripSiteSuffix(detail.name);
 const model=detail.normalizedEvent;if(!model||typeof model!=='object')return detail;
 model.title=stripSiteSuffix(model.title);
 const url=((model.sources||[]).find(x=>x&&x.url)||{}).url||'';
 const news=isRoundupNews(model.title)||isNewsNotEvent(model.title,url);
 if(/^\s*\[\s*cancell?ed\s*\]|^\s*cancell?ed\s*:/i.test(model.title)){model.lifecycle='cancelled';model.internalValidation={...(model.internalValidation||{}),lifecycleDeclared:true};}
 else if(news)model.lifecycle='reference';
 // Reference records (source pages, not listed events) get no derived schedule: the app would lay it over any card
 // that shares one of their IDs (a 5-day raid window over that week's Raid Hour).
 if(!model.schedule&&!news&&model.lifecycle!=='reference'){
  const texts=[model.dateText,...((detail.fields&&detail.fields.dates)||[]).map(row=>typeof row==='string'?row:row&&row.text)];
  const schedule=scheduleFromText(texts,url,today);
  if(schedule)model.schedule=schedule;
 }
 return detail;
}
