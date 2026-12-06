// Finds the moves an event hands out for a limited time ("Evolve Zorua during the event ... to get Zoroark with the exclusive
// Fast Attack Sucker Punch", "Pokémon caught during the event will know X") and writes them to public/event-moves.json.
// These are NOT added to any Pokémon's normal moveset: the app shows them only while the window is open.
// Run: node scripts/event-moves.mjs
import { readFile, writeFile } from "node:fs/promises";

const slug = t => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const NAME = "[A-Z][\\wéÉ'’.-]*(?:\\s+(?:of\\s+)?[A-Z][\\wéÉ'’.-]*){0,2}";   // "Zoroark", "Mr. Mime", "Mega Charizard X"
const MOVE = "[A-Z][\\w'’-]*(?:\\s+(?:of\\s+|the\\s+)?[A-Z][\\w'’-]*){0,3}\\+?";   // "Sucker Punch", "Blast Burn", "Night Shade+"

// Every string worth reading in one event: the schedule's own notes and the importer's compared details.
export function textsOf(ev, details) {
  const out = [];
  for (const k of ["p", "notes"]) for (const t of ev?.[k] || []) if (typeof t === "string") out.push(t);
  const walk = v => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (k !== "sources" && k !== "status") walk(x);
  };
  if (details) { walk(details.fields); }
  return [...new Set(out.map(t => t.replace(/\b([ap])\.m\./gi, "$1m").replace(/\s+/g, " ").trim()).filter(Boolean))];
}

const sentences = t => t.split(/(?<=[.!?])\s+(?=[A-Z])/);

// A local clock time written in the text ("until 8:00 p.m.") on the event's last day; otherwise the event's own end.
function windowEnd(sentence, ev) {
  const end = String(ev.e || ev.end || "");
  const after = /up to (\d+)\s*hours? after/i.exec(sentence);
  if (after && end) { const d = new Date(end + "Z"); d.setUTCHours(d.getUTCHours() + Number(after[1])); return d.toISOString().slice(0, 16); }
  const clock = /until\s+(\d{1,2})(?::(\d{2}))?\s*([ap])m\b/i.exec(sentence);
  if (clock && end) {
    let h = Number(clock[1]) % 12 + (/p/i.test(clock[3]) ? 12 : 0);
    return end.slice(0, 10) + "T" + String(h).padStart(2, "0") + ":" + (clock[2] || "00");
  }
  return end.slice(0, 16);
}

// Keywords match in any case; names and moves must start with a capital letter, so the pattern is built letter by letter.
const k = w => w.replace(/[a-z]/gi, c => `[${c.toLowerCase()}${c.toUpperCase()}]`);
const MOVE_INTRO = `(?:${k("the")}\\s+(?:${k("move")}\\s+)?|(?:${k("the")}\\s+)?(?:${k("exclusive")}\\s+)?(?:${k("fast")}|${k("charged")})\\s+${k("attack")}\\s+)?`;
const KNOW = `${k("will")}|${k("can")}`;
const HAVE = `${k("know")}|${k("learn")}`;   // "will have Mega Level 1" is not a move, so "have" is left out

// One sentence -> the moves it hands out, or [].
export function movesInSentence(s) {
  const out = [];
  const cleanMove = m => m.replace(/\s+(?:and|or|during|in|for|to|from|when)$/i, "").trim();
  const EV = `\\b${k("evolve")}|\\b${k("evolving")}|\\b${k("evolved")}`;
  // "Evolve Zorua during the event ... to get Zoroark with the exclusive Fast Attack Sucker Punch."
  let m = new RegExp(`(?:${EV})\\s+(?:(?:${k("a")}|${k("an")}|${k("the")})\\s+)?(${NAME})\\b[^.]*?\\b(?:${k("to get")}|${k("into")}|${k("get")}|${k("getting")}|${k("receive")})\\s+(?:(?:${k("a")}|${k("an")})\\s+)?(${NAME})\\b[^.]*?\\b(?:(?:${k("exclusive")}|${k("special")}|${k("new")})\\s+)?(Fast|Charged|fast|charged)\\s+${k("attack")}\\s+(${MOVE})`).exec(s);
  if (m) out.push({ acquisition: "EVOLVE", pokemon: m[1], target: m[2], kind: m[3].toLowerCase(), move: cleanMove(m[4]) });
  // "Evolve Zorua ... will know/learn/have X" (no named target: the evolution itself)
  if (!m) {
    m = new RegExp(`(?:${EV})\\s+(?:(?:${k("a")}|${k("an")}|${k("the")})\\s+)?(${NAME})\\b[^.]*?\\b(?:${KNOW})\\s+(?:${HAVE})\\s+${MOVE_INTRO}(${MOVE})`).exec(s);
    if (m) out.push({ acquisition: "EVOLVE", pokemon: m[1], target: "", kind: "", move: cleanMove(m[2]) });
  }
  // "Pokémon caught / hatched during the event will know X"  /  "Machamp caught during the event will know X"
  if (!out.length) {
    m = new RegExp(`(?:(${NAME})\\s+)?(?:${k("caught")}|${k("hatched")}|${k("encountered")})\\s+(?:${k("during")}|${k("in")}|${k("from")}|${k("throughout")})\\b[^.]*?\\b(?:${KNOW})\\s+(?:${HAVE})\\s+${MOVE_INTRO}(${MOVE})`).exec(s);
    if (m) out.push({ acquisition: "CATCH", pokemon: /^(?:Pokémon|Pokemon|Wild|Any|All)$/.test(m[1] || "") ? "" : (m[1] || ""), target: "", kind: "", move: cleanMove(m[2]) });
  }
  return out;
}

// "The following featured attacks will be available when evolving these Pokémon from Saturday, December 12, at 9:00 a.m
// local time to Sunday, December 13, 2026, at 9:00 p.m." states one window for every evolution move listed under it,
// often wider than the event's own catching hours.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const STAMP = "(?:[a-z]{3,6}day,?\\s+|(?:sat|sun|mon|tue|wed|thu|fri)\\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s+(\\d{1,2}),?(?:\\s+20\\d\\d,?)?\\s+(?:at\\s+)?(\\d{1,2})(?::(\\d\\d))?\\s*([ap])\\.?\\s?m\\b\\.?(?:\\s+local\\s+time)?";
export function evolveWindow(texts, ev) {
  const year = String(ev.s || ev.start || "").slice(0, 4);
  const re = new RegExp("featured\\s+attacks?\\b[^.]{0,80}?\\bwhen\\s+evolving\\b[^.]{0,60}?\\bfrom\\s+" + STAMP + "\\s+(?:to|until)\\s+" + STAMP, "i");
  const at = (mon, day, h, min, ap) => `${year}-${String(MONTHS.indexOf(mon.toLowerCase()) + 1).padStart(2, "0")}-${day.padStart(2, "0")}T${String(Number(h) % 12 + (ap.toLowerCase() === "p" ? 12 : 0)).padStart(2, "0")}:${min || "00"}`;
  for (const t of texts) {
    const m = re.exec(t);
    if (!m || !year) continue;
    const start = at(...m.slice(1, 6));
    let end = at(...m.slice(6, 11));
    if (end < start) end = (Number(year) + 1) + end.slice(4); // the window crosses New Year
    if (end > start) return { start, end };
  }
  return null;
}

// All events -> the flat list the app reads.
function moveSources(details, move) {
  const needle = String(move.move || "").trim().toLowerCase();
  const pokemon = String(move.pokemon || "").trim().toLowerCase();
  const target = String(move.target || "").trim().toLowerCase();
  if (!needle) return [];
  const ids = new Set();
  for (const item of details?.fields?.moves || []) {
    if (!item || typeof item.text !== "string") continue;
    const text = item.text.toLowerCase();
    if (!text.includes(needle) || (pokemon && !text.includes(pokemon)) || (target && !text.includes(target))) continue;
    for (const id of item.sources || []) if (typeof id === "string") ids.add(id);
  }
  return (details?.sources || [])
    .filter(source => source && ids.has(source.id) && String(source.url || "").startsWith("https://"))
    .map(source => ({ id: source.id, name: source.name || source.id, trust: source.trust || "", url: source.url }));
}

// Duplicate schedule/detail descriptions merge source IDs so a concise schedule note cannot
// suppress the official attribution attached to the structured move field.
export function buildEventMoves(events, details = {}) {
  const moves = [];
  for (const ev of events || []) {
    const start = String(ev.s || ev.start || "").slice(0, 16);
    const byId = new Map();
    const texts = textsOf(ev, details[ev.id]), stated = evolveWindow(texts, ev);
    for (const text of texts) {
      for (const sent of sentences(text)) {
        for (const x of movesInSentence(sent)) {
          const id = [ev.id, slug(x.pokemon || "any"), slug(x.target), slug(x.move)].filter(Boolean).join(":");
          const sources = moveSources(details[ev.id], x);
          if (byId.has(id)) {
            const existing = byId.get(id);
            const merged = new Map([...(existing.sources || []), ...sources].map(source => [source.id, source]));
            existing.sources = [...merged.values()];
            continue;
          }
          byId.set(id, {
            id, eventId: ev.id, eventName: ev.t || ev.name || ev.id,
            pokemon: x.pokemon, evolutionTarget: x.target, move: x.move, moveKind: x.kind,
            acquisition: x.acquisition,
            windowStart: x.acquisition === "EVOLVE" && stated ? stated.start : start,
            windowEnd: x.acquisition === "EVOLVE" && stated ? stated.end : windowEnd(sent, ev),
            evolveProject: x.acquisition === "EVOLVE",
            text: sent.slice(0, 300), sources
          });
        }
      }
    }
    moves.push(...byId.values());
  }
  return moves;
}

async function main() {
  const data = JSON.parse(await readFile("public/data.json", "utf8"));
  let details = {};
  try { details = JSON.parse(await readFile("public/event-details.json", "utf8")).events || {}; } catch {}
  const moves = buildEventMoves(data.events, details);
  let old = {};
  try { old = JSON.parse(await readFile("public/event-moves.json", "utf8")); } catch {}
  const same = JSON.stringify(old.moves || []) === JSON.stringify(moves);
  const out = { updated: same && old.updated ? old.updated : new Date().toISOString(), note: "Limited-time moves from events. Never part of a Pokémon's normal moveset; the app shows them only while the window is open. Written by scripts/event-moves.mjs.", moves };
  await writeFile("public/event-moves.json", JSON.stringify(out, null, 2) + "\n");
  console.log(`Event moves: ${moves.length} found${same ? " (unchanged)" : ""}.`);
}
if (import.meta.url === `file://${process.argv[1]}`) main();
