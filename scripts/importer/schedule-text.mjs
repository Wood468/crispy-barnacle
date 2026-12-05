// Dates and times written in words. Shared by announcements.mjs (event schedules) and phases.mjs (per-day phases);
// kept apart so encounters.mjs can use it without an import cycle.
import {parseDateRange} from './world.mjs';
import clock from '../../public/event-clock.js';
// Dates a source wrote in words but no structured schedule carried ("The Max Battle Day event will take place on
// December 5, 2026 from 2 pm to 5 pm", or a Leek Duck address such as raidhour20261118 with "6:00 p.m. to 7:00 p.m.").
// Player-local; without a time of day the whole days are used. Null when no date is found.
// "2:00 p.m. to 5:00 p.m.", and "2 to 5 pm" (the first time takes the second's half of the day, or a.m. when that
// would put it after the end: "11 to 2 pm").
export const TIMES=/\b(\d{1,2})(?::(\d\d))?\s*(?:([ap])\.?\s*m\.?)?(?:\s+local time)?\s*(?:to|until|–|-)\s*(?:approximately\s+)?(\d{1,2})(?::(\d\d))?\s*([ap])\.?\s*m\b/i;
export const clockOf=(h,m,ap)=>String((+h%12)+(ap.toLowerCase()==='p'?12:0)).padStart(2,'0')+':'+(m||'00');
// Lines about buying, ticket sales or expiry give other dates than the event's own ("Ticketing opens November 20",
// "Expires January 31, 2027"), so they are never the schedule.
export const NOT_EVENT_DATE=/\bticketing\b|\bon sale\b|\bsales?\b|\bpurchas|\bbuy\b|\bexpir(?:e|es|ed|y|ation)\b|\bredeem|\bclaim(?:ed)? (?:it |them )?by\b/i;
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
// The first time range in a line as clock strings: "2:00 p.m. to 5:00 p.m." -> 14:00-17:00; "9 p.m. to 1 a.m." is overnight.
export function clockRange(text){
 const t=TIMES.exec(String(text||''));if(!t)return null;
 const endClock=clockOf(t[4],t[5],t[6]);let startClock=clockOf(t[1],t[2],t[3]||t[6]);
 if(!t[3]&&startClock>endClock)startClock=clockOf(t[1],t[2],'a');
 return {startClock,endClock,overnight:endClock<=startClock};
}
