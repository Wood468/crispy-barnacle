// Finds events the live feed does not list: in-person, regional and exclusive events, and new announcements.
// Read from write-ups that matched no feed event. Each gets a place, an area, dates and the sources that mention it.
import { createRequire } from "node:module";
import { similar } from "./compare.mjs";
import { sourceFor } from "./sources.mjs";
const dd = createRequire(import.meta.url)("../../public/dedupe.js"); // the same rule the app and the daily audit use

const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
const MONRE = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

// First date range in the text: "Oct 24 and 25", "October 24–25, 2026", "Tuesday, October 27, at 10 a.m. to Sunday, November 1, 2026".
// A range whose end has no year and falls before its start crosses New Year ("December 28 – January 3"); a start
// without a year takes the end's ("December 28 – January 3, 2027" starts in 2026). With no year written at all, and when
// `today` (YYYY-MM-DD) is given, a date more than about six months before it is next year's ("January 16", read in December).
export function parseDateRange(text, yearHint = new Date().getUTCFullYear(), today = "") {
  const t = String(text || "");
  const found = [];
  const mdy = new RegExp("\\b" + MONRE + "\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d|:)(?:,?\\s+(20\\d\\d))?", "gi");
  for (let m; (m = mdy.exec(t));) {
    const mo = MON[m[1].slice(0, 3).toLowerCase()], d = +m[2]; if (d < 1 || d > 31) continue;
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 24);
    const same = after.match(/^(?:\s*,\s*\d{1,2}(?:st|nd|rd|th)?)*\s*,?\s*(?:–|-|—|and|or|to|through|&)\s*(\d{1,2})(?!\d|:|\s*(?:a\.?m|p\.?m|[a-z]{3}))/i); // also "November 6, 7, or 8" (separate ticketed days)
    const ty = m[3] ? +m[3] : (after.match(/^\s*(?:(?:–|-|—|and|to|through|&)\s*\d{1,2}(?:st|nd|rd|th)?)?,?\s+(20\d\d)\b/) || [])[1];
    found.push({ idx: m.index, mo, d, y: ty ? +ty : null, d2: same ? +same[1] : null });
  }
  const dmy = new RegExp("\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+" + MONRE + "\\b(?:,?\\s+(20\\d\\d))?", "gi");
  for (let m; (m = dmy.exec(t));) { const d = +m[1]; if (d >= 1 && d <= 31) found.push({ idx: m.index, mo: MON[m[2].slice(0, 3).toLowerCase()], d, y: m[3] ? +m[3] : null, d2: null }); }
  found.sort((a, b) => a.idx - b.idx);
  if (!found.length) return null;
  const y0 = found.find(f => f.y)?.y || yearHint;
  const a = found[0];
  const b = a.d2 && a.d2 >= a.d ? null : found.find(f => f !== a && f.idx - a.idx < 140);
  const written = !!(a.y || (b && b.y));
  let start = iso(a.y || y0, a.mo, a.d), end = start;
  if (a.d2 && a.d2 >= a.d) end = iso(a.y || y0, a.mo, a.d2);
  else if (b) {
    // Only the end has a year ("December 28 – January 3, 2027"): the start is that year, or the one before.
    if (!a.y && b.y) start = iso(b.mo < a.mo || (b.mo === a.mo && b.d < a.d) ? b.y - 1 : b.y, a.mo, a.d);
    const sy = +start.slice(0, 4);
    const e = iso(b.y || sy, b.mo, b.d);
    if (e >= start) end = e;
    // The end has no year of its own ("December 28, 2026 – January 3"): it crosses New Year.
    else if (!b.y) end = iso(sy + 1, b.mo, b.d);
  }
  if (!written && /^\d{4}-\d{2}-\d{2}$/.test(today) && Date.parse(start) < Date.parse(today) - 183 * 864e5) {
    const next = value => (+value.slice(0, 4) + 1) + value.slice(4);
    start = next(start); end = next(end);
  }
  return { start, end };
}

// [pattern, label, area]
const PLACES = [
  ["Changi|Singapore", "Singapore", "Asia"], ["Tokyo", "Tokyo, Japan", "Asia"], ["Sendai|Tohoku", "Sendai and Tohoku, Japan", "Asia"], ["Osaka", "Osaka, Japan", "Asia"], ["Yokohama", "Yokohama, Japan", "Asia"], ["Japan", "Japan", "Asia"],
  ["Seoul", "Seoul, South Korea", "Asia"], ["Busan", "Busan, South Korea", "Asia"], ["South Korea|Korea", "South Korea", "Asia"], ["New Taipei", "New Taipei, Taiwan", "Asia"], ["Taichung", "Taichung, Taiwan", "Asia"], ["Hsinchu", "Hsinchu, Taiwan", "Asia"], ["Tainan", "Tainan, Taiwan", "Asia"], ["Taoyuan", "Taoyuan, Taiwan", "Asia"], ["Taipei", "Taipei, Taiwan", "Asia"], ["Kaohsiung", "Kaohsiung, Taiwan", "Asia"], ["Taiwan", "Taiwan", "Asia"],
  ["Hong Kong", "Hong Kong", "Asia"], ["Bangkok", "Bangkok, Thailand", "Asia"], ["Thailand", "Thailand", "Asia"], ["Jakarta", "Jakarta, Indonesia", "Asia"], ["Indonesia", "Indonesia", "Asia"], ["Kuala Lumpur", "Kuala Lumpur, Malaysia", "Asia"], ["Malaysia", "Malaysia", "Asia"],
  ["Manila", "Manila, Philippines", "Asia"], ["Philippines", "Philippines", "Asia"], ["Mumbai", "Mumbai, India", "Asia"], ["Delhi", "Delhi, India", "Asia"], ["India", "India", "Asia"], ["Vietnam|Hanoi|Ho Chi Minh", "Vietnam", "Asia"], ["Shanghai", "Shanghai, China", "Asia"],
  ["Boston", "Boston, USA", "Americas"], ["Chicago", "Chicago, USA", "Americas"], ["New York", "New York, USA", "Americas"], ["Los Angeles", "Los Angeles, USA", "Americas"], ["San Francisco", "San Francisco, USA", "Americas"], ["Las Vegas", "Las Vegas, USA", "Americas"], ["Seattle", "Seattle, USA", "Americas"], ["Dallas", "Dallas, USA", "Americas"],
  ["Mexico City", "Mexico City, Mexico", "Americas"], ["Mexico", "Mexico", "Americas"], ["São Paulo|Sao Paulo", "São Paulo, Brazil", "Americas"], ["Brazil", "Brazil", "Americas"], ["Toronto", "Toronto, Canada", "Americas"], ["Vancouver", "Vancouver, Canada", "Americas"], ["Canada", "Canada", "Americas"],
  ["Buenos Aires", "Buenos Aires, Argentina", "Americas"], ["Santiago", "Santiago, Chile", "Americas"], ["Bogot[aá]", "Bogotá, Colombia", "Americas"], ["Lima", "Lima, Peru", "Americas"], ["United States|USA|U\\.S\\.", "USA", "Americas"],
  ["London", "London, UK", "Europe"], ["Paris", "Paris, France", "Europe"], ["Toulouse", "Toulouse, France", "Europe"], ["Berlin", "Berlin, Germany", "Europe"], ["Nuremberg", "Nuremberg, Germany", "Europe"], ["Madrid", "Madrid, Spain", "Europe"], ["Malaga|Málaga", "Málaga, Spain", "Europe"], ["Marseille", "Marseille, France", "Europe"], ["Lyon", "Lyon, France", "Europe"], ["Munich", "Munich, Germany", "Europe"], ["Incheon", "Incheon, South Korea", "Asia"], ["Nagasaki|Fukuoka|Fukushima", "Japan", "Asia"], ["Barcelona", "Barcelona, Spain", "Europe"], ["Valencia", "Valencia, Spain", "Europe"],
  ["Rome", "Rome, Italy", "Europe"], ["Milan", "Milan, Italy", "Europe"], ["Amsterdam", "Amsterdam, Netherlands", "Europe"], ["Noordwijk", "Noordwijk, Netherlands", "Europe"], ["Brussels", "Brussels, Belgium", "Europe"], ["Transinne", "Transinne, Belgium", "Europe"], ["Stockholm", "Stockholm, Sweden", "Europe"], ["Warsaw", "Warsaw, Poland", "Europe"], ["Lisbon", "Lisbon, Portugal", "Europe"], ["Europe", "Europe", "Europe"],
  ["Brisbane", "Brisbane, Australia", "Oceania"], ["Sydney", "Sydney, Australia", "Oceania"], ["Melbourne", "Melbourne, Australia", "Oceania"], ["Perth", "Perth, Australia", "Oceania"], ["Adelaide", "Adelaide, Australia", "Oceania"], ["Australia", "Australia", "Oceania"], ["Auckland", "Auckland, New Zealand", "Oceania"], ["New Zealand", "New Zealand", "Oceania"]
].map(([p, label, area]) => ({ re: new RegExp("\\b(?:" + p + ")\\b", "i"), label, area }));

export function placeOf(title, text) {
  for (const hay of [title, String(text || "").slice(0, 700)]) {
    const hits = PLACES.map(p => ({ p, i: hay.search(p.re) })).filter(x => x.i >= 0).sort((a, b) => a.i - b.i);
    if (hits.length) return { place: hits[0].p.label, area: hits[0].p.area };
  }
  return null;
}
// For a stop line, the city beats the country: "Taiwan: October 17–18, Taichung Central Park" is Taichung.
function placeOfStop(t) {
  const hits = PLACES.map(p => ({ p, i: t.search(p.re) })).filter(x => x.i >= 0).sort((a, b) => (b.p.label.includes(",") - a.p.label.includes(",")) || a.i - b.i);
  return hits.length ? { place: hits[0].p.label, area: hits[0].p.area } : null;
}
export const IN_PERSON = /pok[eé]mon[ -]run|city safari|safari zone|wild area|go fest|go tour|pok[eé]xciting|airport|in[- ]person|taking place at|venue|know before you go|anniversary|collaborat|partners? with|museum|stadium|pok[eé]mon center|go lab|\blab\b|tour\b|festival of lights|exclusive|only available in|limited to|stamp rall(?:y|ies)/i;
export const SKIP_NEWS = /this week in|news this week|weekly roundup|pok[eé]mon news/i;
// News about the game or its services, not an event a Trainer can attend. Only the shapes seen so far: ticketing posts
// ("A refreshed ticketing experience is here", "live-events-ticketing-improvements"), and app/feature updates that name
// no venue, Wild Area, Global, Fest, Tour or city. Notices about a real event ("Notice Regarding Gameplay in Osaka During
// ... Wild Area: Global", "Friday experience update for ... Wild Area: Mexico City") are not caught. Checked on the title
// and the page address, so a post with a non-English title is caught by its slug.
const TICKETING = /\bticketing\b/i;
const APP_UPDATE = /\b(?:app|feature|features)\s+(?:update|updates|improvements?|changes?)\b|\bnew features?\b/i;
const EVENT_SIGNAL = /\bwild area\b|\bglobal\b|\bfest\b|\btour\b|\bsafari\b|\bcity\b/i;
function newsText(text) {
  const t = String(text || "");
  return TICKETING.test(t) || (APP_UPDATE.test(t) && !EVENT_SIGNAL.test(t) && !placeOf(t, ""));
}
// A venue, city or named in-person series: the post is about an event, whatever else its wording says.
export function hasEventSignal(text) { return EVENT_SIGNAL.test(String(text || "")) || !!placeOf(String(text || ""), ""); }
// A round-up of several upcoming events' dates ("Save the dates for next Season's Community Days!"), not one event.
export function isRoundupNews(title) {
  const t = String(title || "");
  // Plural dates for what comes next; "Celebrate the year with every Pokémon from Community Days" is an event.
  return /\b(?:save the )?dates for (?:the )?(?:next|upcoming|this)\b/i.test(t) && !hasEventSignal(t);
}
export function isNewsNotEvent(title, url = "") {
  let slug = ""; try { slug = new URL(url).pathname.split("/").filter(Boolean).pop() || ""; } catch { /* no address */ }
  return newsText(title) || newsText(slug.replace(/[-_]+/g, " "));
}
const SKIP = /community day|spotlight hour|raid hour|raid day|max monday|battle league|go pass|season |research breakthrough|shadow raid/i;

// A long marketing headline ("Ready, set, GO! Join the Pokémon RUN 30 event near you!") is not the event's name: use the series name in it.
export function seriesName(t) {
  const m = /pok[eé]mon[ -]run(?:\s+\d+)?/i.exec(t);
  return m && t.length > m[0].length + 8 ? m[0].replace(/\s+/g, " ").replace(/^pok[eé]mon[ -]run/i, "Pokémon RUN") : t;
}
export function cleanTitle(t) { return String(t || "").replace(/\s*[—–|-]\s*Pok[eé]mon GO\s*$/i, "").replace(/\s+/g, " ").trim(); }

// Official news headlines make long names ("Celebrate the Festival of Lights with the return of Pikachu...!"). Keep the part that names the event.
export function tidyName(name) {
  let t = String(name || "").replace(/\s+/g, " ").trim();
  if (t.length <= 38) return t;
  const before = t;
  t = t.replace(/^(?:Celebrate|Join)\s+(?:the\s+)?/i, "");
  t = t.split(/\s+[—–]\s+|\s+for a chance\b|\s+with the return of\b|\s+and get\b/i)[0];
  t = t.replace(/[!.\s]+$/, "").trim();
  if (t.length < 8) return before;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// An explicitly open-ended source has a published start, not an assumed one-day finish.
function ongoingStart(page, today) {
  const text = [page.title || "", ...(page.lines || []).slice(0, 35).map(line => line.text || "")].join(" ").slice(0, 7000);
  if (!/\b(?:no\s+(?:(?:planned|announced|scheduled)\s+)?end\s+date|no\s+planned\s+ending|until\s+further\s+notice)\b/i.test(text)) return null;
  const date = new RegExp("\\b(?:beginning|starting(?:\\s+on)?|available\\s+from|since)\\s+(" +
    MONRE + "\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\s*,?\\s*20\\d{2})\\b", "i").exec(text);
  if (!date) return { start: "", datesKnown: false };
  const range = parseDateRange(date[1], +today.slice(0, 4), today);
  if (!range) return { start: "", datesKnown: false };
  let start = range.start;
  const after = text.slice(date.index + date[0].length, date.index + date[0].length + 70);
  const time = /^\s*,?\s*(?:at\s+)?(\d{1,2}):(\d{2})\s*([ap])\.?m\.?\s*(PST|PDT|UTC|GMT)\b/i.exec(after);
  if (time && +time[1] >= 1 && +time[1] <= 12 && +time[2] <= 59) {
    const hour = (+time[1] % 12) + (time[3].toLowerCase() === "p" ? 12 : 0);
    const offset = { PST: "-08:00", PDT: "-07:00", UTC: "Z", GMT: "Z" }[time[4].toUpperCase()];
    start += "T" + String(hour).padStart(2, "0") + ":" + time[2] + ":00" + offset;
  }
  return { start, datesKnown: true };
}

// Distinct city activities from one permanent announcement retain exact source provenance.
// Use specific cities in the headline, never its language URL as a location guess.
export function ongoingStopsFromPage(page, today = new Date().toISOString().slice(0, 10)) {
  const title = seriesName(cleanTitle(page.title));
  const start = ongoingStart(page, today);
  if (!start || !start.datesKnown || !(IN_PERSON.test(title) ||
    IN_PERSON.test((page.lines || []).slice(0, 10).map(line => line.text || "").join(" ")))) return [];
  const places = [], seen = new Set();
  const hits = PLACES.map(p => ({ p, index: title.search(p.re) }))
    .filter(x => x.index >= 0 && (x.p.label.includes(",") || x.p.label === "Singapore" || x.p.label === "Hong Kong"))
    .sort((a, b) => a.index - b.index);
  for (const hit of hits) if (!seen.has(hit.p.label)) {
    seen.add(hit.p.label); places.push(hit.p);
  }
  if (places.length < 2) return [];
  const series = /stamp\s+rall(?:y|ies)/i.test(title) ? "Pokémon GO Stamp Rally" : tidyName(title);
  return places.map(p => ({
    name: series + ": " + p.label.split(",")[0],
    place: p.label, area: p.area, scope: "regional",
    start: start.start, end: "", datesKnown: true, ongoing: true,
    url: page.url, source: page.source
  }));
}

// One write-up -> one world-events entry, or null when it is not a regional or new event.
export function fromPage(page, today = new Date().toISOString().slice(0, 10)) {
  const title = seriesName(cleanTitle(page.title));
  const text = (page.lines || []).map(l => l.text).join(" ");
  const datedLines = (page.lines || []).slice(0, 40).map(l => String(l.text || ""));
  const dateText = [...(page.fields?.dates || []), ...datedLines].join(" . ");
  // An event's published date range beats a list of individual ticket days.
  // On official venue pages the DATE section often lists Friday, Saturday and
  // Sunday separately; parsing only its first two entries silently ends the
  // entire event on Saturday. Prefer an explicit event-window sentence near
  // the top of the same article, not later unrelated activity dates.
  const explicitWindow = datedLines.slice(0, 20).find(line =>
    line.length <= 280 &&
    /\b(?:event|wild area|visits|taking place|takes place|held|celebrat)/i.test(line) &&
    /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\s*(?:–|—|-|to|through)\s*\d{1,2}\b/i.test(line)
  );
  const ongoing = ongoingStart(page, today);
  const range = ongoing ? null : parseDateRange(explicitWindow || dateText, +today.slice(0, 4), today);
  const where = placeOf(title, text);
  // A global stream can mention the physical venue it celebrates; its own title takes precedence.
  // Do not turn an online Twitch broadcast into a second in-person stop at that venue.
  const virtual = /\btwitch\s+(?:broadcast|livestream|live stream)\b|\bvirtual\s+(?:event|broadcast)\b|\bonline\s+broadcast\b/i.test(title);
  const regional = !virtual && (IN_PERSON.test(title) || (!!where && IN_PERSON.test(text.slice(0, 600))));
  if (SKIP_NEWS.test(title)) return null;
  if (SKIP.test(title) && !where) return null;
  if (!regional && !range) return null;
  if (!regional) return { name: title, place: "", area: "Worldwide", scope: "global", start: range.start, end: range.end, datesKnown: true, url: page.url, source: page.source };
  // No venue found but dated: the structured record carries no location, so it is not venue-bound. It is Global
  // (play from anywhere), whatever its title says. An undated, venue-less announcement stays regional until a place is known.
  if (!where && range) return { name: title, place: "", area: "Worldwide", scope: "global", start: range.start, end: range.end, datesKnown: true, url: page.url, source: page.source };
  if (ongoing && where) return { name: title, place: where.place, area: where.area, scope: "regional", start: ongoing.start, end: "", datesKnown: ongoing.datesKnown, ongoing: true, url: page.url, source: page.source };
  return { name: title, place: where ? where.place : "", area: where ? where.area : "Worldwide", scope: "regional", start: range ? range.start : "", end: range ? range.end : "", datesKnown: !!range, url: page.url, source: page.source };
}

// A tour or series lists its stops, one per line: "Taiwan: October 17–18, 2026, Taichung Central Park". Each stop becomes its own entry,
// so the app shows every date and city instead of only the first one. Needs two or more stops in different places on different dates.
export function stopsFromPage(page, today = new Date().toISOString().slice(0, 10)) {
  const title = seriesName(cleanTitle(page.title));
  const text = (page.lines || []).map(l => l.text).join(" ");
  if (SKIP_NEWS.test(title) || !(IN_PERSON.test(title) || IN_PERSON.test(text.slice(0, 1500)))) return [];
  const stops = [], seen = new Set();
  for (const l of page.lines || []) {
    // Official announcements sometimes put multiple city/date stops in one paragraph.
    // Split before applying the per-stop length limit so the full paragraph is not discarded.
    const segments = String(l.text || "").split(/,\s*and\s+at\b/i);
    for (const segment of segments) {
      const t = String(segment || "").trim();
      if (t.length < 12 || t.length > 220) continue;
      const range = parseDateRange(t, +today.slice(0, 4), today), where = range && placeOfStop(t);
      if (!where) continue;
      const key = where.place + "|" + range.start;
      if (seen.has(key)) continue;
      seen.add(key); stops.push({ where, range });
    }
  }
  if (stops.length < 2 || new Set(stops.map(s => s.where.place)).size < 2 || new Set(stops.map(s => s.range.start)).size < 2) return [];
  const city = s => s.where.place.split(",")[0], count = {};
  for (const s of stops) count[city(s)] = (count[city(s)] || 0) + 1;
  return stops.map(s => ({ name: title + ": " + city(s) + (count[city(s)] > 1 ? " (" + s.range.start + ")" : ""), place: s.where.place, area: s.where.area, scope: "regional", start: s.range.start, end: s.range.end, datesKnown: true, url: page.url, source: page.source }));
}
// A venue list with a date range per venue, under country headings:
//   "Singapore"  /  "Changi Airport: November 7, 2026 – February 28, 2027"  /  "Jewel: November 7, 2026 – January 31, 2027"
// Each venue becomes its own entry named "<series>: <venue>". Needs two or more venue lines; a heading is a short line that names a place.
export function venueStopsFromPage(page, today = new Date().toISOString().slice(0, 10)) {
  const title = cleanTitle(page.title).replace(/^pok[eé]mon go\s+(?:joins|partners with)\s+/i, "").replace(/[!.\s]+$/, "");
  const text = (page.lines || []).map(l => l.text).join(" ");
  if (SKIP_NEWS.test(title) || !(IN_PERSON.test(title) || IN_PERSON.test(text.slice(0, 1500)))) return [];
  const stops = [], seen = new Set();
  let ctx = null;
  for (const l of page.lines || []) {
    const t = String(l.text || "").replace(/^[\s•\-–]+/, "").trim();
    const head = t.replace(/^\[|\]$/g, "").trim();
    if (head.length >= 3 && head.length <= 30 && !/[\d:]/.test(head)) { const w = placeOf(head, ""); ctx = w && w.place.toLowerCase().includes(head.toLowerCase().split(/\s+/)[0]) ? w : null; continue; }
    const m = ctx && /^([^:]{3,50}):\s+(.{6,90})$/.exec(t);
    if (!m || /\d/.test(m[1])) continue;
    const range = parseDateRange(m[2], +today.slice(0, 4), today);
    if (!range) continue;
    const venue = /^[^a-z]+$/.test(m[1]) ? m[1].toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()) : m[1].trim();
    const key = ctx.place + "|" + venue;
    if (seen.has(key)) continue;
    seen.add(key); stops.push({ name: title + ": " + venue, place: ctx.place + " (" + venue + ")", area: ctx.area, scope: "regional", start: range.start, end: range.end, datesKnown: true, url: page.url, source: page.source });
  }
  return stops.length >= 2 ? stops : [];
}
// One write-up -> its entries: every stop of a multi-stop event, otherwise the single entry fromPage finds.
export function entriesFromPage(page, today) {
  if (isNewsNotEvent(page.title, page.url)) return [];
  const ongoing = ongoingStopsFromPage(page, today);
  if (ongoing.length) return ongoing;
  const venues = venueStopsFromPage(page, today);
  if (venues.length) return venues;
  const stops = stopsFromPage(page, today);
  if (stops.length) return stops;
  const one = fromPage(page, today);
  return one ? [one] : [];
}

// A record of public/regional-events.json with its own world id and its own source was checked against that source by hand.
// Its place, area and dates win over anything a feed or listing says. A symbol, so it is never written to the feed.
const CURATED = Symbol("curated");

export function regionalSeedEntries(seed) {
  const fallbackUrl = String(seed?.source?.url || "").trim();
  return (Array.isArray(seed?.events) ? seed.events : []).map(event => {
    const source = event?.source || "serebii";
    const sourceObject = source && typeof source === "object" && !Array.isArray(source) ? source : null;
    const url = String(sourceObject?.url || event?.url || fallbackUrl).trim();
    return {
      name: event.name, place: event.place, area: event.area, scope: event.scope || "regional",
      mode: event.mode || "", start: event.start, end: event.end, datesKnown: true, url, source, worldId: event.worldId || "",
      ...(sourceObject && event.worldId ? { curated: true } : {})
    };
  });
}

// Seed records may carry a per-event source object; normalise it before it reaches the public feed.
export function worldSourceRecord(entry, sources = {}) {
  const raw = entry?.source;
  const object = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  const url = String(object?.url || entry?.url || "").trim();
  const label = [object?.name, object?.label].find(value => typeof value === "string" && value.trim())?.trim() || "";
  const sourceNameMatch = label
    ? Object.entries(sources).find(([, name]) => typeof name === "string" && name.toLowerCase() === label.toLowerCase())
    : null;
  const id = typeof raw === "string" && raw.trim()
    ? raw.trim()
    : (typeof object?.id === "string" && object.id.trim()
      ? object.id.trim()
      : sourceNameMatch?.[0] || sourceFor(url)?.id || (/serebii\.net/i.test(url) || /serebii/i.test(label) ? "serebii" : "unknown"));
  return { id, name: label || sources[id] || id, url };
}

function placeDetailScore(place) {
  const value = String(place || "").trim();
  if (!value) return 0;
  const words = value.toLowerCase().match(/[a-z0-9]+/g) || [];
  return words.length + (value.includes(",") ? 2 : 0) + (/\([^)]*\)/.test(value) ? 3 : 0);
}

// Different boss articles from one publisher can overlap completely.
// Their shared publisher title suffix and battle terminology are no evidence of identity.
function separateBattlePages(a,b) {
  if(a?.id!==b?.id||!a?.url||!b?.url||normUrl(a.url)===normUrl(b.url))return false;
  const battlePage=url=>/\/(?:events|event)\/[^/?#]*(?:raids?|(?:max|raid)-battles?)[^/?#]*/i.test(url);
  return battlePage(a.url)&&battlePage(b.url);
}

// Two places that name different cities, whatever their venues or dates: "Chicago, USA" and "Gwangju, South Korea
// (National Gwangju Science Museum)". The venue in brackets is left out, so a word such as "Museum" shared with an event
// title cannot make two cities look alike. A title that names the other's city still allows the pair. Places on different
// continents differ even when one is only a country ("South Korea" has no city word to compare).
function separateCities(a, b) {
  const city = e => dd.placeTokens(String(e.place || "").split("(")[0]);
  const x = city(a), y = city(b), words = e => dd.tokens(e.name);
  const xs = Object.keys(x), ys = Object.keys(y);
  if (xs.some(k => y[k]) || xs.some(k => words(b)[k]) || ys.some(k => words(a)[k])) return false;
  const continent = e => e.place && e.area !== "Worldwide" ? String(e.area || "") : "";
  if (continent(a) && continent(b) && continent(a) !== continent(b)) return true;
  return !!xs.length && !!ys.length;
}

// A listing that gives a curated record's own days and place but the year before or after is a typo there
// ("December 18 to August 31, 2026" for an event ending in August 2027), not a second event.
function yearTypoOf(curated, entry) {
  const day = value => String(value || "").slice(5, 10), year = value => +String(value || "").slice(0, 4);
  const place = String(entry.place || "").trim();
  return !!place && (place === curated.place || isMoreSpecificPlace(curated.place, place)) &&
    day(entry.start) === day(curated.start) && day(entry.end) === day(curated.end) &&
    Math.abs(year(entry.start) - year(curated.start)) === 1;
}

export function mergeWorld(entries, sources) {
  const out = [];
  // Pages that give exactly one listing and back exactly one curated record: both describe one event, however the
  // headline is worded. A page with several stops keeps them apart.
  const count = list => list.reduce((map, e) => map.set(normUrl(e.url), (map.get(normUrl(e.url)) || 0) + 1), new Map());
  const listed = count(entries.filter(x => !x.curated)), checked = count(entries.filter(x => x.curated));
  // Curated records first, so every listing is compared with the checked place and dates.
  for (const e of [...entries.filter(x => x.curated), ...entries.filter(x => !x.curated)]) {
    const src = worldSourceRecord(e, sources);
    const stableId = typeof e.worldId === "string" && /^w-[a-z0-9-]+$/.test(e.worldId) ? e.worldId : "";
    const hit = out.find(o => {
      if (o.sources.some(prior => separateBattlePages(prior, src))) return false;
      if (!similar(o.name, e.name)) return false;
      if (separateCities(o, e)) return false;
      if (!!o.ongoing !== !!e.ongoing) return false; // a ticketed day is not the ongoing activity
      const onePage = o[CURATED] && !e.curated && listed.get(normUrl(e.url)) === 1 && checked.get(normUrl(e.url)) === 1;
      if (o.name !== e.name && !onePage && o.sources.some(x => x.url === src.url)) return false;
      if (o.start && e.start && !(o.start <= (e.end || e.start) && e.start <= (o.end || o.start)) &&
        !(o[CURATED] && yearTypoOf(o, e))) return false;
      // A shared series title/date is not enough to merge two distinct destinations.
      // Reuse the app's place-aware identity rule, but only let its explicit location
      // conflicts veto the existing source-title match. Country/city nesting still joins.
      const identity = dd.same(o, e);
      if (identity.verdict === "different" && (identity.why === "different places" || identity.why === "titles name different places")) return false;
      return true;
    });
    if (hit) {
      if (stableId && !out.some(o => o !== hit && o.id === stableId)) hit.id = stableId;
      if (e.mode) {
        if (hit.mode && hit.mode !== e.mode) throw new Error(`Conflicting world-event modes for ${hit.id || hit.name}: ${hit.mode} vs ${e.mode}`);
        hit.mode = e.mode;
      }
      if (!hit.sources.some(s => s.url === src.url)) hit.sources.push(src);
      if (hit[CURATED]) continue; // a listing adds its link; the checked facts stay
      if (!hit.start && e.start) { hit.start = e.start; hit.end = e.end; hit.datesKnown = true; }
      else if (hit.start && e.start && hit.datesKnown !== false && e.datesKnown !== false) {
        // Once place, title and overlapping dates have established the SAME
        // event, a later source may contain its fuller published date range.
        // Do not let the first matched single-day ticket/update truncate it.
        // Accept only plausible, explicitly sourced ranges; the separate
        // calendar-identity check above still prevents different cities or
        // non-overlapping occurrences from being joined.
        const existingEnd = hit.end || hit.start, incomingEnd = e.end || e.start;
        const plausible = (start, end) => /^20\d{2}-\d{2}-\d{2}$/.test(start) &&
          /^20\d{2}-\d{2}-\d{2}$/.test(end) &&
          (Date.parse(end) - Date.parse(start)) / 864e5 >= 0 &&
          (Date.parse(end) - Date.parse(start)) / 864e5 <= 366;
        if (plausible(hit.start, existingEnd) && plausible(e.start, incomingEnd)) {
          hit.start = hit.start < e.start ? hit.start : e.start;
          hit.end = existingEnd > incomingEnd ? existingEnd : incomingEnd;
          hit.datesKnown = true;
        }
      }
      const identity = dd.same(hit, e);
      if (identity.verdict === "same" && identity.why === "same dates, same series, one place inside the other" && placeDetailScore(e.place) > placeDetailScore(hit.place)) {
        const currentSeries = String(hit.name || "").split(":")[0].trim().toLowerCase();
        const incomingSeries = String(e.name || "").split(":")[0].trim().toLowerCase();
        if (currentSeries && currentSeries === incomingSeries && e.name) hit.name = e.name;
        hit.place = e.place;
        hit.area = e.area || hit.area;
      } else if (!hit.place && e.place) { hit.place = e.place; hit.area = e.area; }
      if (hit.ongoing || e.ongoing) { hit.ongoing = true; hit.end = ""; }
      continue;
    }
    const slug = stableId || ("w-" + e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50));
    let id = slug; for (let n = 2; out.some(o => o.id === id); n++) id = slug + "-" + (e.start || n);
    out.push({ id, name: e.name, place: e.place, area: e.area, scope: e.scope, ...(e.mode ? { mode: e.mode } : {}), start: e.start, end: e.end, datesKnown: e.datesKnown, ...(e.ongoing ? { ongoing: true } : {}), sources: [src], ...(e.curated ? { [CURATED]: true } : {}) });
  }
  return out.map(o => ({ ...o, status: o.sources.some(s => s.id === "official") ? "official" : o.sources.length > 1 ? "corroborated" : "single" }));
}

// Two entries built from the same write-up in one run are that announcement's separate stops (venues, cities), never one event:
// returns their id pairs as "different" rulings so the duplicate check cannot join "Mall Exploration: SM Davao" with "...: SM Marikina".
// A country/region label contained in a city/venue label is a less-specific view of the same stop,
// not a second destination from the same announcement. Keep separate cities and venues as separate stops.
function isMoreSpecificPlace(candidate, current) {
  const specific = String(candidate || "").trim().toLowerCase().replace(/\s+/g, " ");
  const broad = String(current || "").trim().toLowerCase().replace(/\s+/g, " ");
  return !!specific && !!broad && specific !== broad && specific.includes(broad);
}

export function sameWriteupRulings(world) {
  const out = [];
  for (let i = 0; i < world.length; i++) for (let j = i + 1; j < world.length; j++) {
    const a = world[i], b = world[j];
    const sameWriteup = (a.sources || []).some(x => (b.sources || []).some(y => normUrl(x.url) === normUrl(y.url)));
    if (!sameWriteup) continue;
    const identity = dd.same(a, b);
    const nestedPlaceAlias = identity.verdict === "same" && (isMoreSpecificPlace(a.place, b.place) || isMoreSpecificPlace(b.place, a.place));
    if (!nestedPlaceAlias) out.push([a.id, b.id]);
  }
  return out;
}

// Whether an entry from the previous world-events file is kept when this run's sources did not list it.
// Normally for 30 days after it was last seen; an entry whose official page is on data/watch-pages.json (a hand-added tour leg, say)
// stays until its own end date passes. `watchUrls` is a Set of normalised page URLs (trailing slash, see normUrl).
export const normUrl = u => String(u || "").trim().toLowerCase().replace(/\/?$/, "/");
// Match the same official article across language-localised news URLs.
export function sharedArticleKey(url) {
  const normal = normUrl(url);
  try {
    const u = new URL(normal);
    if (/^(?:www\.)?pokemongo\.com$/i.test(u.hostname)) {
      const match = /^\/(?:[a-z]{2}(?:[_-][a-z]{2,5})?\/)?news\/([a-z0-9_-]+)\/?$/i.exec(u.pathname);
      if (match) return "pokemongo-news:" + match[1].toLowerCase();
    }
  } catch { /* keep exact URL for unknown sources */ }
  return normal;
}

// Curated watch pages must survive the discovery cap, while preserving source order within each group.
export function prioritizeWatchedPages(pages, watchedUrls = []) {
  const watched = new Set([...watchedUrls].map(normUrl));
  return [...pages].sort((a, b) => Number(watched.has(normUrl(b.url))) - Number(watched.has(normUrl(a.url))));
}
export function preserveWorldSources(current, previous = [], { watchUrls = new Set(), today = new Date().toISOString().slice(0, 10) } = {}) {
  const priorById = new Map((previous || []).filter(event => event && event.id).map(event => [event.id, event]));
  const identity = ["id", "name", "place", "area", "scope", "start", "end"];
  return (current || []).map(event => {
    const prior = priorById.get(event.id);
    if (!prior) return event;
    const same = key => String(event[key] || "") === String(prior[key] || "");
    // A finished event is history: it keeps every source it was published with, even after its watch page is removed.
    const ended = !event.ongoing && !!event.end && event.end < today;
    // When that removed page was the official one, what is left is a listing's wording of the same id and dates, so the
    // published name, place and dates stay too.
    const lostOfficial = ended && !!prior.end && prior.end < today && event.start <= prior.end && prior.start <= event.end &&
      (prior.sources || []).some(source => source.id === "official") && !(event.sources || []).some(source => source.id === "official");
    if (lostOfficial) {
      event = { ...event };
      for (const key of identity) if (prior[key] !== undefined) event[key] = prior[key];
    } else if (!identity.every(same)) return event;

    // Carry forward only exact, previously recorded source objects. Current event facts
    // (name, destination, dates and scope) always come from this run's source results.
    const currentSources = Array.isArray(event.sources) ? event.sources : [];
    const currentByUrl = new Map(currentSources.filter(source => source?.url).map(source => [normUrl(source.url), source]));
    const sources = [];
    // Keep the last-good attribution order (official, corroborating sources, etc.),
    // preferring any refreshed current-run object for the same URL.
    for (const source of Array.isArray(prior.sources) ? prior.sources : []) {
      const url = source?.url ? normUrl(source.url) : "";
      if (!source?.id || !url || !(ended || watchUrls.has(url))) continue;
      const refreshed = currentByUrl.get(url);
      const candidate = refreshed || source;
      if (!sources.some(existing => normUrl(existing?.url) === url)) sources.push(candidate);
    }
    for (const source of currentSources) {
      const url = source?.url ? normUrl(source.url) : "";
      if (url && !sources.some(existing => normUrl(existing?.url) === url)) sources.push(source);
    }
    const status = sources.some(source => source.id === "official")
      ? "official"
      : sources.length > 1 ? "corroborated" : "single";
    return { ...event, sources, status };
  });
}

// What sources list this run, minus entries past the cutoff. An ended regional (in-person) entry already in the catalogue
// stays, in its fresh form, as history: e.g. Pokémon RUN 30: Singapore, a stop of the split RUN 30 page, which keepOldWorld's
// split rule would otherwise drop. Ended regional entries not yet in the catalogue (old Serebii rows) are not added.
export function currentWorld(listed, oldWorld, cutoff) {
  const known = new Set((oldWorld || []).map(o => o.id));
  // One run can list a stop twice: Pokémon RUN 30's page has a "Malaysia" line, and the curated record names Kuala
  // Lumpur. The published entry keeps the first one's id with the second one's name and venue. When the id is listed,
  // keep the curated record past the cutoff too, so collapseWorld can still join the pair.
  const ids = new Set(listed.map(w => w.id));
  const published = w => !!w.place && (oldWorld || []).some(o => ids.has(o.id) && o.name === w.name && o.place === w.place &&
    o.start === w.start && (o.sources || []).some(x => (w.sources || []).some(y => normUrl(x.url) === normUrl(y.url))));
  return listed.filter(w => w.ongoing || !w.start || (w.end || w.start) >= cutoff || (w.scope === "regional" && (known.has(w.id) || published(w))));
}

export function keepOldWorld(o, { cutoff, today, now = Date.now(), watchUrls = new Set(), splitUrls = new Set() }) {
  const srcs = o.sources || [];
  if (!srcs.length || !srcs.some(x => /official/i.test(x.name || "") || x.auto) || /this week|news this week/i.test(o.name)) return false;
  const ended = !!o.start && !(o.ongoing && !o.end) && (o.end || o.start) < cutoff;
  const splitArticles = new Set([...splitUrls].map(sharedArticleKey));
  if (srcs.some(x => splitArticles.has(sharedArticleKey(x.url)))) return false; // includes translated country-only aliases
  // Ended in-person/regional events stay as history (the catalogue and its tests rely on them); the app hides ended events.
  // An ongoing event with no published end has not ended. Only ended global events age out after the cutoff.
  if (ended) return o.scope === "regional";
  if (now - Date.parse(o.seen || 0) < 30 * 864e5) return true;
  const notEnded = (o.ongoing && !o.end) || (!!o.start && (o.end || o.start) >= today);
  return notEnded && srcs.some(x => /official/i.test(x.name || "") && watchUrls.has(normUrl(x.url)));
}

// The same event kept under two ids (a title changed between runs, two sources worded it differently) becomes one entry.
// `rules` are the owner's own rulings from data/event-aliases.json. Returns { events, merged: [{ kept, dropped, why }] }.
export function collapseWorld(world, rules = null) {
  const rank = e => (e[CURATED] ? 1000 : 0) + (e.sources || []).length * 10 + (e.place ? 3 : 0) + (e.status === "official" ? 5 : 0) - String(e.id || "").length / 100;
  const dated = world.filter(w => w.start), merged = [], drop = new Set();
  // Do not collapse an ongoing venue activity with its finite ticketed counterpart.
  const lifecyclePairs = [];
  for (let i = 0; i < dated.length; i++) for (let j = i + 1; j < dated.length; j++) {
    const a=dated[i],b=dated[j];
    if (!!a.ongoing !== !!b.ongoing || (a.sources||[]).some(x=>(b.sources||[]).some(y=>separateBattlePages(x,y)))) lifecyclePairs.push([a.id,b.id]);
  }
  const safeRules = lifecyclePairs.length
    ? { ...(rules || {}), different: [...((rules || {}).different || []), ...lifecyclePairs] }
    : rules;
  for (const g of dd.groups(dated, safeRules, rank)) {
    for (const { event: d, why } of g.dupes) {
      const k = g.keep;
      if (d.mode) {
        if (k.mode && k.mode !== d.mode) throw new Error(`Conflicting world-event modes for ${k.id || k.name}: ${k.mode} vs ${d.mode}`);
        k.mode = d.mode;
      }
      for (const s of d.sources || []) if (!(k.sources || []).some(x => x.url === s.url)) (k.sources = k.sources || []).push(s);
      if (k[CURATED]) { drop.add(d); merged.push({ kept: k.id, dropped: d.id, why }); continue; }
      if (isMoreSpecificPlace(d.place, k.place) && placeDetailScore(d.place) > placeDetailScore(k.place)) {
        k.place = d.place;
        k.area = d.area || k.area;
        const city = String(d.place).split(/[,(]/)[0].trim().toLowerCase();
        if (city && String(d.name || "").toLowerCase().includes(city) && !String(k.name || "").toLowerCase().includes(city)) k.name = d.name;
      } else if (!k.place && d.place) { k.place = d.place; k.area = d.area || k.area; }
      const span = e => (Date.parse(e.end || e.start) - Date.parse(e.start)) / 864e5;
      if (span(k) > 3 * 365 && span(d) <= 3 * 365) k.end = d.end; // a typo year (2076) on one copy
      if (k.scope === "global" && d.scope === "regional" && d.place) { /* keep the keeper's scope */ }
      if (k.ongoing || d.ongoing) { k.ongoing = true; k.end = ""; }
      drop.add(d); merged.push({ kept: k.id, dropped: d.id, why });
    }
  }
  const events = world.filter(w => !drop.has(w)).map(w => ({ ...w, status: (w.sources || []).some(s => s.id === "official") ? "official" : (w.sources || []).length > 1 ? "corroborated" : w.status || "single" }));
  return { events, merged };
}
