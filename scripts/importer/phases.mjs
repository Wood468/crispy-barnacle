// Dated phase markers are resolved only against the source event's occurrence.
import {parseDateRange} from './world.mjs';
import clock from '../../public/event-clock.js';
import {clockRange,clockOf,NOT_EVENT_DATE} from './schedule-text.mjs';

const WEEKDAYS=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const WD='(sunday|monday|tuesday|wednesday|thursday|friday|saturday)';
const MON='(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DATE=WD+',?\\s+('+MON+'\\s+\\d{1,2}(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+20\\d\\d)?)';
const DATE_RE=new RegExp('^'+DATE,'i');
const ON_DATE=new RegExp('\\bon\\s+'+DATE,'i');
const LEAD_WORD=/\b(?:featured|appear(?:s|ing)?|available|encounter(?:s|ed)?|spawn(?:s|ing)?)\b/i;
const LABEL=new RegExp('^([^:]{1,60}):\\s*'+DATE+'\\b[,.]?\\s*(.*)$','i');
const DAY_N=/^day\s+(\d{1,2})\b(?!\s*(?:[–—-]|and\b|to\b|&|through\b))/i;
const WD_HEAD=new RegExp('^'+WD+'\\b','i');
const EXPLICIT_DATE=new RegExp('^('+MON+'\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+20\\d\\d)?|\\d{1,2}\\s+'+MON+'(?:,?\\s+20\\d\\d)?|20\\d\\d-\\d{2}-\\d{2})(?=$|[\\s,:–—])','i');
const HAS_MONTH_DAY=new RegExp('\\b'+MON+'\\s+\\d','i');
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

// Lines that speak about every day of the event close a phase ("Outside of these times ... on either Saturday or Sunday!").
export function endsPhase(text){return /\beither\s+(?:on\s+)?(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\s+or\b|\bboth days\b|\beach day\b|\bevery day\b|\bthroughout the event\b|\boutside of these times\b/i.test(String(text||''));}
// "You might even encounter Piplup!", "If you're lucky, you may encounter ..." (never the Shiny footnote).
export const RARE=/^(?:you\s+(?:might|may)(?:\s+(?:even|also))*\s+encounter\b|if you(?:'|’)re lucky,?\s+you\s+(?:might|may)(?:\s+(?:even|also))*\s+encounter\b)(?![^.!?]*\bshiny\b)/i;
export function isRare(text){const t=String(text||'').trim();return RARE.test(t)&&!/\bshiny\b/i.test(t);}
// Words that suggest an event changes by day or hour. Only used for a warning, never for data.
export const PHASE_HINT=/\b(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b|\bday\s+\d\b|\bhabitat|\brotat/i;

const day=v=>String(v||'').slice(0,10);
const isDay=v=>/^\d{4}-\d{2}-\d{2}$/.test(v);
const addDays=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
const weekdayOf=d=>WEEKDAYS[new Date(d+'T00:00:00Z').getUTCDay()];
export function prefixFor(date){const d=new Date(date+'T00:00:00Z');const wd=WEEKDAYS[d.getUTCDay()];return wd[0].toUpperCase()+wd.slice(1)+', '+d.getUTCDate()+' '+MONTHS[d.getUTCMonth()];}

function dated(dateText,weekday,span){
 const start=day(span.start),r=parseDateRange(dateText,+start.slice(0,4),start);
 if(!r||r.start!==r.end)return null;
 if(weekday&&weekdayOf(r.start)!==weekday.toLowerCase())return null;
 return r.start;
}
function scheduleFor(date,text,{span,sectionClock,endDate}){
 const c=clockRange(text)||sectionClock;
 if(!c)return null;
 const zone=span.timeZone;
 const offset=/(Z|[+-]\d{2}:\d{2})$/.exec(span.start)?.[1];
 const endOffset=/(Z|[+-]\d{2}:\d{2})$/.exec(span.end)?.[1];
 if(!zone&&offset!==endOffset)return null;
 const schedule={start:date+'T'+c.startClock,end:(endDate||(c.overnight?addDays(date,1):date))+'T'+c.endClock,timeBasis:zone?'local':offset?'instant':'player-local'};
 if(zone)schedule.timeZone=zone;
 else if(offset){schedule.start+=offset;schedule.end+=offset;}
 try{clock.validateSchedule(schedule);}catch{return null;}
 return schedule;
}

// An explicitly timed sub-window states both dates and both clocks. The
// bare event-wide lead is deliberately excluded from nested activities.
const AT_CLOCK=/\bat\s+(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?/gi;
const TO_DATE=new RegExp('\\b(?:to|through|until)\\s+(?:'+WD+'[,]?\\s+)?'+MON+'\\s+\\d{1,2}', 'i');
function windowMarker(line, span) {
 const first=day(span.start), last=day(span.end);
 if(!TO_DATE.test(line))return null;
 const clocks=[...line.matchAll(AT_CLOCK)];
 if(clocks.length!==2)return null;
 const dates=parseDateRange(line,+first.slice(0,4),first);
 if(!dates||dates.start<first||dates.end>last||dates.start>=dates.end||
    (dates.start===first&&dates.end===last))return null;
 const values=clocks.map(([,h,m,ap])=>clockOf(h,m,ap));
 const schedule=scheduleFor(dates.start,'',{span,endDate:dates.end,sectionClock:{startClock:values[0],endClock:values[1]}});
 if(!schedule)return null;
 return {date:dates.start,endDate:dates.end,schedule,label:'',tail:'',
  prefix:prefixFor(dates.start)+' – '+prefixFor(dates.end)};
}

// {date, schedule, label, tail, prefix} for a line that opens a dated phase of the event, else null.
export function phaseMarker(text,{span,sectionClock}={}){
 const line=String(text||'').replace(/\s+/g,' ').trim();
 // One-day events have no phases to split.
 if(!line||!span||!isDay(day(span.start))||!isDay(day(span.end))||day(span.start)>=day(span.end))return null;
 if(NOT_EVENT_DATE.test(line))return null;
 const first=day(span.start),last=day(span.end),inSpan=d=>d&&d>=first&&d<=last;
 const window=windowMarker(line,span);
 if(window)return window;
 const opts={span,sectionClock};
 let date=null,label='',tail='',prefix='';
 const lab=LABEL.exec(line),dayN=DAY_N.exec(line),lead=LEAD_WORD.test(line)&&ON_DATE.exec(line);
 const named=/^([^:]{1,60}):\s*(.+)$/.exec(line);
 const bare=EXPLICIT_DATE.exec(line)||
  (named&&EXPLICIT_DATE.exec(named[2]))||
  (LEAD_WORD.test(line)&&EXPLICIT_DATE.exec(line.split(/\bon\s+/i).at(-1)));
 const weekdayDate=DATE_RE.exec(line);
 if(lab&&!/\d/.test(lab[1])){
  date=dated(lab[3],lab[2],span);label=lab[1].trim();tail=lab[4].trim();
  // A label line that also gives a second date ("Raids: Saturday, December 12 and Sunday, December 13") is not one day.
  if(date&&parseDateRange(line,+first.slice(0,4),first)?.end!==date)date=null;
 }else if(lead){
  const r=parseDateRange(line,+first.slice(0,4),first);
  if(!r||r.start!==r.end)return null;
  date=dated(lead[2],lead[1],span);
 }else if(dayN){
  const n=+dayN[1];if(n<1)return null;
  date=addDays(first,n-1);prefix='Day '+n;
  // "Day 2: Sunday, December 13" must agree with the span's second day.
  const w=new RegExp('\\b'+WD+'\\b','i').exec(line);if(w&&weekdayOf(date)!==w[1].toLowerCase())return null;
  if(HAS_MONTH_DAY.test(line)){const r=parseDateRange(line,+first.slice(0,4),first);if(!r||r.start!==r.end||r.start!==date)return null;}
 }else if(weekdayDate||bare){
  const dateText=weekdayDate?.[2]||bare[1];
  const range=dated(dateText,weekdayDate?.[1],span);
  const allDates=parseDateRange(line,+first.slice(0,4),first);
  if(allDates&&allDates.start!==allDates.end)return null;
  date=/^20\d\d-\d{2}-\d{2}$/.test(dateText)?dateText:range;
  if(named&&EXPLICIT_DATE.test(named[2]))label=named[1].trim();
 }else{
  const wd=WD_HEAD.exec(line);
  if(!wd||HAS_MONTH_DAY.test(line)||line.length>60)return null;
  const matches=[];for(let d=first;d<=last&&matches.length<3;d=addDays(d,1))if(weekdayOf(d)===wd[1].toLowerCase())matches.push(d);
  if(matches.length!==1)return null;
  date=matches[0];
 }
 if(!inSpan(date)||!Number.isFinite(Date.parse(date))||addDays(date,0)!==date)return null;
 const schedule=scheduleFor(date,line,opts);
 return {date,schedule,label,tail,prefix:prefix||prefixFor(date)};
}
