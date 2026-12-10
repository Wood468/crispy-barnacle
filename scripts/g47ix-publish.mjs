#!/usr/bin/env node
// Read incoming image text, refresh evidence-backed suggestions and stage each unique candidate for owner review.
import { createHash } from "node:crypto";
import { canPublishInfographic, holdUnverifiedMedia, projectReviewQueue, publicReviewId } from "./infographic-publication.mjs";
import { publicInfographicCaption as caption } from "../src/infographic-privacy.js";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { writeFileSync, readFileSync, lstatSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { matchEvent } from "./g47ix-review.mjs";

const GODEDUPE = createRequire(import.meta.url)("../public/dedupe.js");
const GOLIB = createRequire(import.meta.url)("../public/lib.js");

const DISCORD_FILE = process.env.DISCORD_FILE || "infographics.json";
const REG = process.env.REGISTRY_FILE || "data/g47ix-infographics-review.json";
const INFO = process.env.EVENT_INFO_FILE || "public/event-info.json";
const DATA = process.env.EVENTS_FILE || "public/data.json";
const DETAILS = process.env.EVENT_DETAILS_FILE || "public/event-details.json";
const QUEUE = process.env.QUEUE_FILE || "public/infographic-queue.json";
const WEEKLY = process.env.WEEKLY_FILE || "public/weekly.json";
const IMG_DIR = process.env.IMAGE_DIR || "public/infographics/g47ix";
// Pictures that may not be published, and their list, are written here (never inside the repository) and uploaded to private R2.
const HELD_DIR = process.env.HELD_DIR || join(tmpdir(), "g47ix-held");
const MAX_PER_RUN = +process.env.G47IX_MAX_PER_RUN || 60;
const MAX_BYTES = 6 * 1024 * 1024;
const HARD_MAX = 40 * 1024 * 1024; // above this the picture is refused; between 6 and 40 MB it is shrunk first
const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

export function distinctiveTokens(title) {
  const stop = new Set(["pokemon", "pokémon", "event", "events", "raid", "raids", "battle", "battles", "day", "hour", "go", "the", "and", "in", "of", "2026"]);
  return String(title || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(/\s+/).filter(t => t.length > 2 && !stop.has(t));
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
// Dates written in the picture ("13 Oct", "October 13th"), as month-day pairs.
export function datesIn(text) {
  const out = [], t = String(text || "").toLowerCase();
  const mon = "(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*";
  const year = "(?:[, ]+((?:19|20)\\d{2}))?";
  for (const m of t.matchAll(new RegExp("\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+" + mon + "\\b" + year, "g"))) {
    out.push([MONTHS[m[2]], +m[1], ...(m[3] ? [+m[3]] : [])]);
  }
  for (const m of t.matchAll(new RegExp("\\b" + mon + "\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b" + year, "g"))) {
    out.push([MONTHS[m[1]], +m[2], ...(m[3] ? [+m[3]] : [])]);
  }
  return out.filter(([mo, d]) => mo >= 0 && d >= 1 && d <= 31);
}
function dateHit(ev, found) {
  if (!ev || !ev.s || !ev.e || !found.length) return false;
  const s = Date.parse(ev.s), e = Date.parse(ev.e);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return false;
  const years = new Set([new Date(s).getUTCFullYear(), new Date(e).getUTCFullYear()]);
  return found.some(([mo, d, statedYear]) => [...years].some(year => {
    if (statedYear && year !== statedYear) return false;
    const day = new Date(Date.UTC(year, mo, d)).toISOString().slice(0, 10);
    return day >= String(ev.s).slice(0, 10) && day <= String(ev.e).slice(0, 10);
  }));
}
function monHit(ev, ocrText) {
  const names = (ev && ev.art || []).map(a => String(a.n || "").toLowerCase()).filter(n => n.length > 3);
  const hay = String(ocrText || "").toLowerCase();
  return names.filter(n => hay.includes(n));
}

// Decide from several independent signals. Auto-propose only when at least two different kinds of evidence agree
// (caption, name in the picture, a date in the picture inside the event window, a featured Pokémon in the picture,
// posted around the event) and the best event clearly beats the runner-up. Everything else goes to the owner's review list.
// Rotating 5-star, Mega and Shadow raid bosses can carry infographics too. Ids match raidSlots() in public/dash.js.
const slug = n => String(n || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export function raidSlots(rotation, now = Date.now()) {
  const out = [];
  for (const r of rotation || []) {
    if (new Date(r.e).getTime() < now - 7 * 864e5) continue;
    for (const [k, label] of [["five", "5-star raids"], ["mega", "Mega raids"], ["shadow", "Shadow raids"]]) {
      const boss = String(r[k] || "").replace(/, to .*/, "").trim(); if (!boss) continue;
      out.push({ id: "raid:" + slug(boss) + ":" + String(r.s).slice(0, 10), t: boss + (k === "five" ? " 5-star raids" : " raids"), s: r.s, e: r.e, kind: "raid" });
    }
  }
  return out;
}
// Stat cards and counter charts name a Pokémon but not an event. Suggest the current or coming events that feature it.
export function monGuesses(ocrText, events, now = Date.now()) {
  const hay = " " + String(ocrText || "").toLowerCase().replace(/[^a-z0-9é]+/g, " ") + " ";
  const out = [];
  for (const ev of events || []) {
    if (!ev || !ev.id || (ev.e && Date.parse(ev.e) < now - 3 * 864e5)) continue;
    const names = (ev.art || []).map(a => String(a.n || "").toLowerCase()).filter(n => n.length > 3);
    if (ev.kind === "raid") { const boss = String(ev.t || "").toLowerCase().replace(/ (5-star )?raids$/, "").replace(/^(mega|shadow|primal) /, ""); if (boss.length > 3) names.push(boss); }
    const hits = [...new Set(names.filter(n => hay.includes(" " + n.replace(/[^a-z0-9é]+/g, " ") + " ")))];
    if (!hits.length) continue;
    const live = ev.s && ev.e && Date.parse(ev.s) <= now + 864e5 && Date.parse(ev.e) >= now;
    out.push({ eventId: ev.id, eventTitle: ev.t || ev.title, score: Math.min(0.9, 0.3 + 0.15 * hits.length + (live ? 0.1 : 0) + (ev.kind === "raid" ? 0.05 : 0)), via: hits.slice(0, 2).join(", ") });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}
// The event calendar is intentionally compact; event-details.json also contains newly announced
// Leek Duck events that may not yet have a calendar card. Include those names in matching so a
// newly discovered infographic can be linked for manual review instead of being marked unmatched.
const MONTH_NUM = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
function eventWindow(details) {
  const text = (details?.fields?.dates || []).map(x => x.text || "").join(" ");
  const months = Object.keys(MONTH_NUM).join("|");
  const re = new RegExp("\\b(" + months + ")\\s+(\\d{1,2}),?\\s+(\\d{4})\\s+(?:to|through|[-–])\\s+(?:(" + months + ")\\s+)?(\\d{1,2}),?\\s+(\\d{4})\\b", "i");
  const m = re.exec(text);
  if (!m) return {};
  const sm = MONTH_NUM[m[1].toLowerCase()], em = MONTH_NUM[(m[4] || m[1]).toLowerCase()];
  return { s: new Date(Date.UTC(+m[3], sm - 1, +m[2])).toISOString().slice(0, 16), e: new Date(Date.UTC(+m[6], em - 1, +m[5], 23, 59)).toISOString().slice(0, 16) };
}
export function detailsAsEvents(details) {
  const out = [];
  for (const [id, detail] of Object.entries(details?.events || {})) {
    const title = String(detail?.name || "").trim();
    if (!title) continue;
    out.push({ id, t: title, ...eventWindow(detail), kind: "event", sources: detail.sources || [] });
  }
  return out;
}

// A raid boss guide / counter chart: say so in the picture, or name a boss from the current rotation. Only a hint for suggestions:
// it never counts as a signal toward an automatic link, and raid slots repeat across dates, so a date in the picture ranks them.
const RAID_GUIDE = /raid guide|counters?\b|\b5[- ]?star\b|5★|mega raid|shadow raid|raid boss/i;
export function raidSuggest(text, events, now = Date.now()) {
  const raids = (events || []).filter(e => e && e.kind === "raid");
  if (!raids.length) return [];
  const guide = RAID_GUIDE.test(String(text || ""));
  const found = datesIn(text);
  return monGuesses(text, found.length ? raids.filter(event => dateHit(event, found)) : raids, now).map(g => {
    const ev = raids.find(e => e.id === g.eventId), dated = ev && dateHit(ev, found);
    return { eventId: g.eventId, eventTitle: g.eventTitle, score: Math.min(0.95, g.score + (guide ? 0.1 : 0) + (dated ? 0.2 : 0)), via: g.via, why: ["names " + g.via, guide && "looks like a raid guide", dated && "date in the picture is in this raid window"].filter(Boolean).join("; ") };
  }).sort((a, b) => b.score - a.score).slice(0, 2);
}

function imageHeading(text) {
  return String(text || "").trim().split(/\s+/).slice(0, 18).join(" ");
}
function evidenceMatch(candidate, text, events) {
  const dates = datesIn(String(text || "").slice(0, 320) + " " + candidate.title);
  return matchEvent({ title: candidate.title, heading: imageHeading(text) }, events, {
    dateFits: event => dates.length && event.s && event.e ? dateHit(event, dates) : null
  });
}
export function decide(candidate, ocrText, events, now = Date.now()) {
  const r = decideBase(candidate, ocrText, events, now);
  if (r.match) return r;
  const text = [candidate.title, imageHeading(ocrText)].filter(Boolean).join(" ");
  const suggestions = RAID_GUIDE.test(text) ? raidSuggest(text, events, now) : [];
  if (!suggestions.length) return r;
  return { confident: false, match: null, guess: { ...suggestions[0], alternatives: suggestions },
    score: 0, signals: [], reason: "Possible raid guide. Verify the boss and raid dates before linking." };
}
function decideBase(candidate, ocrText, events, now) {
  const text = imageHeading(ocrText);
  const match = evidenceMatch(candidate, ocrText, events);
  if (!match) {
    const dates = datesIn(String(ocrText || "").slice(0, 320));
    const compatible = dates.length ? events.filter(event => !event.s || !event.e || dateHit(event, dates)) : events;
    const g = monGuesses(text, compatible, now);
    return g.length ? { confident: false, match: null, guess: { ...g[0], alternatives: g }, score: 0, signals: [], reason: "No event name in the picture, but it shows " + g[0].via + ". Check these events." }
      : { confident: false, match: null, score: 0, signals: [], reason: "No event name found in the caption or image text." };
  }
  const ev = events.find(e => e.id === match.eventId);
  const need = distinctiveTokens(match.eventTitle);
  const words = new Set(distinctiveTokens(text));
  const hits = need.filter(t => words.has(t));
  const inImage = need.length ? hits.length / need.length : 0;
  const signals = [];
  let score = 0;
  if (candidate.title && matchEvent({ title: candidate.title }, [ev])) { signals.push("caption names the event"); score += 1; }
  if (inImage >= 0.5 && hits.length >= 1) { signals.push("picture text names the event"); score += inImage >= 0.8 ? 3 : 2; }
  if (dateHit(ev, datesIn(ocrText))) { signals.push("date in the picture is inside the event"); score += 2; }
  const ms = monHit(ev, ocrText); if (ms.length) { signals.push("shows " + ms.slice(0, 2).join(", ")); score += 1; }
  const pub = Date.parse(candidate.publishedAt || "");
  if (ev && ev.s && ev.e && Number.isFinite(pub) && pub >= Date.parse(ev.s) - 21 * 864e5 && pub <= Date.parse(ev.e) + 3 * 864e5) { signals.push("posted around the event"); score += 1; }
  const second = (match.alternatives || [])[1];
  const clear = !second || match.score - second.score >= 0.15;
  const confident = match.confidence === "high" && signals.length >= 2 && score >= 3 && clear && signals.some(x => /picture/.test(x));
  const reason = confident ? "Several signals agree: " + signals.join("; ") + "." :
    match.confidence !== "high" ? "Match is not strong enough (" + match.confidence + ")." :
    !clear ? "Two events look alike. Please choose." :
    signals.length < 2 ? "Only one signal agrees." : "The image text does not clearly name the event.";
  return { confident, match, event: ev, score, signals, reason };
}

// Dates of an event as event-info.json stores them: start / end as YYYY-MM-DD, plus where they came from (dateSource).
// Pictures are matched to events by title as a fallback, and a recurring event ("Super Mega Raid Day") has the same title every time,
// so the entry's own dates are what tell one instance from the next (see GODEDUPE.findEventInfo). No event date means no date field:
// a picture's post date is not used because posters appear weeks before the event and would make a correct match look like another instance.
const DAY = /^\d{4}-\d{2}-\d{2}/;
export function eventDates(ev) {
  const s = DAY.exec(String(ev && ev.s || "")), e = DAY.exec(String(ev && ev.e || ""));
  if (!s) return null;
  return { start: s[0], end: e && e[0] > s[0] ? e[0] : s[0], dateSource: String(ev.src || "event") };
}
// Every event with a known date window, from the same files the app reads. Used to date pictures approved in the app and for the one-off backfill.
// `now` defaults to 0 on purpose: raidSlots then keeps every historical rotation slot, which the backfill needs to date old entries.
// Neither caller passes `now` today: publish's main builds its list from raidSlots directly, and g47ix-apply.mjs uses this default (every slot).
export function datedEvents({ data, details, world } = {}, now = 0) {
  const tag = (list, src) => (list || []).map(e => ({ ...e, src }));
  return [...tag(data && data.events, "data.json"), ...tag(worldAsEvents(world).filter(w => DAY.test(w.s)), "world-events.json"), ...tag(raidSlots(data && data.rotation, now), "rotation"), ...tag(detailsAsEvents(details).filter(d => d.s), "event-details.json")];
}
// Published JSON and the public review feeds must not disclose channel/message
// deep links. The review registry retains its stable candidate IDs and image
// attribution, but not Discord channel URLs in this public repository.
export function publicSourceUrl(value) {
  // Reuse the tested browser policy: handles subdomains, URL userinfo, encoded
  // paths, backslashes, trailing dots and invalid-port Discord channel URLs.
  return GOLIB.publicLink(value);
}

export function sanitizePublicInfographicSources(info) {
  for (const event of Object.values(info.events || {})) {
    if (!event || typeof event !== "object") continue;
    if (event.source && event.source.url && !publicSourceUrl(event.source.url)) delete event.source.url;
    for (const graphic of event.infographics || []) {
      if (graphic && graphic.sourceUrl && !publicSourceUrl(graphic.sourceUrl)) delete graphic.sourceUrl;
    }
  }
  for (const season of Object.values(info.seasons || {})) {
    for (const graphic of season.infographics || []) {
      if (graphic?.sourceUrl && !publicSourceUrl(graphic.sourceUrl)) delete graphic.sourceUrl;
    }
  }
  // Persistent boss guides use the same public-only source policy as events.
  // An owner-approved private Discord URL must never reach public JSON.
  for (const guide of info.pokemonGuides || []) {
    for (const graphic of guide.infographics || []) {
      if (graphic && graphic.sourceUrl && !publicSourceUrl(graphic.sourceUrl)) delete graphic.sourceUrl;
    }
  }
  return info;
}

export function sanitizeRegistrySources(reg) {
  for (const candidate of reg.candidates || []) {
    if (candidate && candidate.url && !publicSourceUrl(candidate.url)) delete candidate.url;
  }
  return reg;
}

export function addToEventInfo(info, event, graphic) {
  const sourceUrl = publicSourceUrl(graphic.sourceUrl);
  info.events = info.events || {};
  const title = String(event.t || event.title || "").toLowerCase(), when = eventDates(event);
  // A title match is only reused for the same instance: a dated entry whose window is clearly another one (next month's repeat) is left alone.
  const sameTitle = k => (info.events[k].names || []).some(n => String(n).toLowerCase() === title) && !(when && info.events[k].start && GODEDUPE.instanceApart(info.events[k], when));
  let key = Object.keys(info.events).find(k => k === event.id || sameTitle(k));
  if (!key) {
    key = event.id;
    info.events[key] = { names: [event.t || event.title], source: { label: graphic.creator || "G47IX", trust: "community", ...(sourceUrl ? { url: sourceUrl } : {}), observed: graphic.observed }, tickets: [], info: [], infographics: [] };
  }
  const e = info.events[key];
  // Dates are written once. An entry that already has them keeps them: the title match above only reuses an entry for the same instance
  // (instanceApart), so a later picture joining it must not move its window; a different instance gets its own entry.
  if (when && !e.start) Object.assign(e, when);
  e.infographics = e.infographics || [];
  if (e.infographics.some(g => g.url === graphic.url)) return false;
  const who = graphic.creator || "G47IX";
  e.infographics.push({ label: "Infographic · " + who, url: graphic.url, source: who, ...(sourceUrl ? { sourceUrl: sourceUrl } : {}), alt: graphic.alt });
  return true;
}

// Discord mirror candidate -> registry candidate. The creator is only known if the owner names them (DISCORD_CREATOR);
// without it the image is never auto-proposed, so nobody is credited wrongly.
// The last months of the Discord channel (written just before this runs, because Discord picture links expire).
export function mergeHistory(reg, history, creator, now = Date.now()) {
  reg.candidates = reg.candidates || [];
  let added = 0;
  for (const d of (history && history.items) || []) {
    const dc = discordCandidate(d, creator); if (!dc) continue;
    const old = dc.publishedAt && now - Date.parse(dc.publishedAt) > 14 * 864e5;
    const have = reg.candidates.find(c => c.id === dc.id);
    if (have) { if (!have.ocrChecked && dc.imageUrl) have.imageUrl = dc.imageUrl; continue; } // fresh link for one not yet read
    if (old) dc.history = true;
    reg.candidates.push(dc); added++;
  }
  reg.candidates.sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")));
  return added;
}
export function discordCandidate(d, creator) {
  if (!d || !d.image_url || !d.message_id) return null;
  // A message that is only a link (Discord shows the picture's own address as the text) has no caption: use the file name instead ("Dmax_LAKE.png" becomes "Dmax LAKE").
  const nice = f => decodeURIComponent(String(f || "").split(/[?#]/)[0].split("/").pop()).replace(/\.(png|jpe?g|webp|gif)$/i, "").replace(/[_-]+/g, " ").trim();
  const caption = String(d.text || "").replace(/https?:\/\/\S+/gi, " ").replace(/\s+/g, " ").trim() || nice(d.title) || nice(d.image_url);
  return { id: "discord:" + d.message_id, source: "discord", creator: creator || "", title: caption, url: d.message_url || ("https://discord.com/channels/@me/" + d.channel_id + "/" + d.message_id), publishedAt: d.timestamp || null, imageUrl: d.image_url, reviewStatus: "needs_review", decision: "pending" };
}

async function download(url) {
  if (String(url).startsWith("local:")) { // a picture sent to the Telegram bot, saved by scripts/tg-inbox.mjs
    const file = String(url).slice(6), ext = (/\.(png|jpe?g|webp)$/i.exec(file) || [])[1];
    if (!ext || !file.startsWith("data/tg-inbox/") || file.includes("..")) throw new Error("Not a saved picture");
    const buf = await readFile(file); if (buf.length > HARD_MAX) throw new Error("Image larger than 40 MB");
    return { ...fitSize(buf, ext.toLowerCase().replace("jpeg", "jpg")), contentHash: imageHash(buf) };
  }
  const r = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { "user-agent": "GO-Field-Notes-Infographic-Review/1.0" } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const type = String(r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!EXT[type]) throw new Error("Not a png, jpeg or webp image: " + type);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > HARD_MAX) throw new Error("Image larger than 40 MB");
  return { ...fitSize(buf, EXT[type]), contentHash: imageHash(buf) };
}
// A picture over 6 MB used to be skipped, so it never got a suggestion. Now it is scaled down (still large enough to read).
function fitSize(buf, ext) {
  if (buf.length <= MAX_BYTES) return { buf, ext };
  const src = join(tmpdir(), "g47ix-huge." + ext), dst = join(tmpdir(), "g47ix-huge-out.webp");
  writeFileSync(src, buf);
  execFileSync("convert", [src, "-resize", "2400x4000>", "-quality", "85", dst], { timeout: 90000, stdio: "ignore" });
  const out = readFileSync(dst);
  if (!out.length || out.length > MAX_BYTES) throw new Error("Image larger than 6 MB even after shrinking");
  return { buf: out, ext: "webp" };
}
function ocr(file) {
  try { return execFileSync("tesseract", [file, "stdout", "-l", "eng", "--psm", "11"], { encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "ignore"] }); }
  catch { return ""; }
}
// Older pictures are kept as smaller web images so three months of history does not bloat the site.
function shrink(buf, ext) {
  if (buf.length < 700 * 1024) return { buf, ext };
  try {
    const src = join(tmpdir(), "g47ix-big." + ext), dst = join(tmpdir(), "g47ix-small.webp");
    writeFileSync(src, buf);
    execFileSync("convert", [src, "-resize", "1400x1400>", "-quality", "82", dst], { timeout: 60000, stdio: "ignore" });
    const out = readFileSync(dst);
    return out.length && out.length < buf.length ? { buf: out, ext: "webp" } : { buf, ext };
  } catch { return { buf, ext }; }
}
export const imageHash = bytes => createHash("sha256").update(bytes).digest("hex");
const safeId = s => String(s).replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 60).toLowerCase();

// G47IX's weekly "what is on this week" picture and monthly overview (file named like OCT_CONTENT_G47IX.png). They are for the
// home page, not for one event, so they never go to the review list.
const MONTH_NAMES = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
export const isWeekly = c => /\bweekly\b/i.test(String(c && c.title || ""));
export const isMonthly = c => {
  const t = String((c && c.title) || "") + " " + String((c && c.imageUrl) || "").split("?")[0];
  return new RegExp("(?:^|[^a-z])(?:" + MONTH_NAMES + ")[ _-]*content", "i").test(t) || /\bmonthly\b/i.test(t);
};
export const isOverview = c => isWeekly(c) || isMonthly(c);
// A monthly overview named for a LATER month (the November picture, posted in October) waits until that month starts.
const MONTH_ORDER = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export function monthOfPicture(c) {
  const m = String((c && c.title) || "").concat(" ", String((c && c.imageUrl) || "").split("?")[0]).match(new RegExp("(" + MONTH_NAMES + ")[ _-]*content", "i"));
  return m ? MONTH_ORDER.indexOf(m[1].slice(0, 3).toLowerCase()) : -1;
}
export function comingMonth(c, now) {
  const idx = monthOfPicture(c); if (idx < 0) return false;
  const cur = Number(new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", month: "numeric" }).format(new Date(now))) - 1;
  const ahead = (idx - cur + 12) % 12;
  return ahead >= 1 && ahead <= 6;
}
export function buildWeekly(reg, now = Date.now()) {
  const clean = t => String(t || "").replace(/^tr\s+/i, "").replace(/\s+/g, " ").trim().slice(0, 80);
  const pick = (test, days, max, kind, label) => (reg.candidates || []).filter(c => c.stagedPath && c.decision !== "rejected" && !(kind === "month" && comingMonth(c, now)) && (c.overview === kind || (test(c) && !c.overview && Date.parse(c.publishedAt || "") > now - days * 864e5)))
    .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0)).slice(0, max)
    .map(c => ({ id: c.id, kind, title: kind === "month" ? label(c) : clean(c.title), image: c.stagedPath, post: publicSourceUrl(c.url), publishedAt: c.publishedAt }));
  const monthName = c => { const m = String(c.title || "").concat(" ", String(c.imageUrl || "").split("?")[0]).match(new RegExp("(" + MONTH_NAMES + ")[ _-]*content", "i")); return m ? "Month overview: " + m[1].slice(0, 1).toUpperCase() + m[1].slice(1).toLowerCase() : "Month overview"; };
  // One picture per button, newest first: a picture you chose stays eligible (and is shown when it is the newest of its kind), but a newer one of the same kind replaces it instead of stacking behind it.
  const items = [...pick(isWeekly, 10, 1, "week"), ...pick(isMonthly, 40, 1, "month", monthName)];
  return { updated: new Date(now).toISOString(), items };
}

// A staged picture whose file is gone (it never reached R2, or was lost) is fetched again from its own post, so the data that points at it
// stays valid. Nothing but the file is touched: no review status, decision, match or creator changes, so this can never approve or publish anything.
// A fresh link comes from the latest Discord read (links expire); the file keeps the exact path the registry already names.
const STAGED_NAME = /^\/infographics\/g47ix\/([a-z0-9][a-z0-9._-]*)\.(png|jpg|jpeg|webp)$/i;
export const localPictureReady = file => { try { const st = lstatSync(file); return st.isFile() && st.size > 0; } catch { return false; } };
export function missingStaged(reg, ready) {
  return (reg.candidates || []).filter(c => c.decision !== "rejected" && STAGED_NAME.test(String(c.stagedPath || "")) && !ready(c.stagedPath));
}
export async function restoreMissingPictures(reg, historyItems, { ready, fetchPicture, convertTo, save, max = 10 }) {
  const fresh = new Map(); for (const d of historyItems || []) if (d && d.message_id && d.image_url) fresh.set("discord:" + d.message_id, d.image_url);
  const out = { restored: [], failed: [] };
  for (const c of missingStaged(reg, ready).slice(0, max)) {
    try {
      const want = STAGED_NAME.exec(c.stagedPath)[2].toLowerCase().replace("jpeg", "jpg");
      const url = fresh.get(c.id) || c.imageUrl; if (!url) throw new Error("no link");
      let pic = await fetchPicture(url);
      if (pic.ext !== want) pic = await convertTo(pic, want);
      if (pic.ext !== want || !pic.buf || !pic.buf.length) throw new Error("wrong format");
      await save(c.stagedPath, pic.buf); out.restored.push(c.id);
    } catch (err) { out.failed.push(c.id + " (" + err.message + ")"); }
  }
  return out;
}
function toWebp(pic) { // only ever used to give a re-fetched picture the .webp name the registry already holds
  const src = join(tmpdir(), "g47ix-restage." + pic.ext), dst = join(tmpdir(), "g47ix-restage-out.webp");
  writeFileSync(src, pic.buf);
  execFileSync("convert", [src, "-resize", "2400x4000>", "-quality", "85", dst], { timeout: 90000, stdio: "ignore" });
  return { buf: readFileSync(dst), ext: "webp" };
}

// World and in-person events (public/world-events.json) as the same shape the matcher reads. They are only ever used for suggestions a person confirms.
export function worldAsEvents(world) {
  return ((world && world.events) || []).filter(w => w && w.id && w.name).map(w => ({ id: w.id, t: w.name, s: (w.start || "") + "T00:00", e: (w.end || w.start || "") + "T23:59", p: [w.place || "", w.area || ""], place: w.place || "", scope: w.scope || "", sources: w.sources || [] }));
}
export function worldGuess(c, worldEvents) {
  const m = evidenceMatch(c, c.ocrText, worldEvents);
  return m && m.score >= 0.5 && m.nameOverlap !== 0 ? { ...m, method: "picture text to world and in-person events", confidence: m.confidence } : null;
}

// Collapse aliases only with an explicit ID relationship or a shared event
// article and compatible occurrence dates. A recurring title is not an alias.
export function canonicalMatchingEvents(events, catalogue = {}) {
  const explicit = new Map((catalogue.events || []).map(row =>
    [row.eventId, [...(row.aliases || []), ...(row.internalValidation?.detailRefs || [])]]));
  const output = [];
  for (const event of [...events].sort((a, b) => Number(!!b.s) - Number(!!a.s))) {
    const ids = new Set([event.id, ...(event.detailIds || []), ...(explicit.get(event.id) || [])]);
    const urls = [event.sourceUrl, ...(event.sources || []).map(src => src.url)].filter(url =>
      /^https:\/\/(?:www\.)?(?:leekduck\.com\/events|pokemongo\.com\/news)\//i.test(url || ""))
      .map(url => url.replace(/[?#].*|\/$/g, "").toLowerCase());
    const same = output.filter(row => {
      const a = eventDates(event), b = eventDates(row);
      if (a && b && (a.end < b.start || b.end < a.start)) return false;
      const place = GOLIB.norm(event.place || ""), earlierPlace = GOLIB.norm(row.place || "");
      if (place && earlierPlace && place !== earlierPlace) return false;
      if ([...ids].some(id => row.aliasIds.includes(id))) return true;
      if (event.scope && row.scope && event.scope !== row.scope) return false;
      if (place !== earlierPlace && GOLIB.norm(event.t) !== GOLIB.norm(row.t)) return false;
      if (a && b && a.start !== b.start) return false;
      if ((!a || !b) && GOLIB.norm(event.t) !== GOLIB.norm(row.t)) return false;
      return urls.some(url => row.sourceUrls.includes(url));
    });
    if (same.length !== 1) {
      if (same.length === 0 || event.s) output.push({ ...event, aliasIds: [...ids], sourceUrls: urls });
      continue;
    }
    same[0].aliasIds = [...new Set([...same[0].aliasIds, ...ids])];
    same[0].sourceUrls = [...new Set([...same[0].sourceUrls, ...urls])];
  }
  return output;
}

export function suggestSeason(candidate, seasons, now = Date.now()) {
  const rows = seasons.filter(row => row.label === "Season" && row.id?.startsWith("season:") &&
    Date.parse(row.e) > now && Date.parse(row.s) < now + 200 * 864e5)
    .map(row => ({ ...row, t: row.name }));
  const match = evidenceMatch(candidate, candidate.ocrText, rows);
  return match ? { seasonId: match.eventId, title: match.eventTitle } : null;
}

export function refreshSuggestion(candidate, events, seasons, now = Date.now()) {
  if (candidate.decision === "rejected" || ["published", "approved", "proposed", "weekly", "repost"].includes(candidate.reviewStatus)) return;
  const decision = decide(candidate, candidate.ocrText, events, now);
  const season = suggestSeason(candidate, seasons, now);
  const specificEvent = season && decision.match &&
    GOLIB.norm(decision.match.eventTitle) !== GOLIB.norm(season.title);
  candidate.seasonGuess = specificEvent ? null : season;
  candidate.eventMatch = candidate.seasonGuess ? null : decision.match || decision.guess || null;
  candidate.reviewNote = candidate.seasonGuess ? "Season title matches the catalogue. Confirm the attachment." : decision.reason;
  candidate.reviewStatus = candidate.seasonGuess || candidate.eventMatch ? "needs_review" : "unmatched";
  candidate.signals = candidate.seasonGuess ? [] : decision.signals || [];
  candidate.matchScore = decision.score || 0;
  return decision;
}

// A picture with no publication permission still waits for the owner, privately, until discarded.
const waiting = c => ["needs_review", "unmatched"].includes(c.reviewStatus);
export function buildHeldQueue(reg) {
  const items = (reg.candidates || []).filter(c => c.privatePicture && waiting(c) && c.decision !== "rejected" && !canPublishInfographic(c)).map(c => ({
    id: publicReviewId(c.id), held: true, picture: c.privatePicture, title: caption(c.title).slice(0, 160), source: c.source || "unknown",
    publishedAt: c.publishedAt || "", text: caption(c.ocrText).slice(0, 700)
  }));
  return { updated: new Date().toISOString(), items };
}

// Why each recent unpublishable picture is or is not in the owner's list. Counts only, so it can go in the public log.
export function heldTally(reg, now = Date.now(), days = 7) {
  const out = { waiting: 0, repeat: 0, discarded: 0, unread: 0, other: 0 };
  for (const c of reg.candidates || []) {
    if (canPublishInfographic(c) || !(Date.parse(c.publishedAt || "") > now - days * 864e5)) continue;
    const key = c.decision === "rejected" ? "discarded" : c.reviewStatus === "repost" ? "repeat"
      : !waiting(c) ? "other" : c.privatePicture ? "waiting" : "unread";
    out[key]++;
  }
  return out;
}

export function matchingRepost(candidate, registry) {
  if (!candidate.contentHash && !candidate.stagedHash) return null;
  return registry.find(other => other.id !== candidate.id &&
    (other.stagedPath || (other.privatePicture && !canPublishInfographic(candidate))) &&
    other.decision !== "rejected" && other.reviewStatus !== "repost" &&
    (candidate.contentHash && other.contentHash
      ? candidate.contentHash === other.contentHash
      : candidate.stagedHash && candidate.stagedHash === other.stagedHash)) || null;
}

function approvedFor(candidate, event, info) {
  if (candidate.reviewStatus === "published" &&
      (candidate.publishedEvents || [candidate.publishedEvent]).some(id => event.aliasIds.includes(id))) return true;
  // The older confident review route records "proposed" in the registry.
  // A merged owner PR is evidenced by its exact attachment in event-info.
  return candidate.reviewStatus === "proposed" && event.aliasIds.some(id =>
    Object.hasOwn(info?.events || {}, id) && info.events[id].infographics?.some(image => image.url === candidate.stagedPath));
}

export function possibleReplacement(candidate, registry, events, info) {
  const occurrence = events.find(event => event.id === candidate.eventMatch?.eventId);
  if (!occurrence || !candidate.stagedHash) return null;
  return registry.find(other => other.id !== candidate.id && other.stagedHash &&
    other.stagedHash !== candidate.stagedHash && approvedFor(other, occurrence, info)) || null;
}

// Keep owner/AI annotations in the registry. Only catalogue-backed, currently
// corroborated guesses are emitted by the live pipeline.
export function withAi(c, guesses, events) {
  const ai = (Array.isArray(c.aiMatch) ? c.aiMatch : []).filter(g => g && g.eventId).map(g => ({ eventId: String(g.eventId), eventTitle: String(g.eventTitle || g.eventId), score: 1 }));
  if (!events) {
    const ids = new Set(ai.map(g => g.eventId));
    return [...ai, ...guesses.filter(g => !ids.has(String(g.eventId)))];
  }
  const seen = new Set();
  return guesses.flatMap(guess => {
    const hits = events.filter(event => event.aliasIds.includes(guess.eventId));
    if (hits.length !== 1 || seen.has(hits[0].id)) return [];
    const event = hits[0];
    seen.add(event.id);
    return [{ ...guess, eventId: event.id, eventTitle: event.t, occurrenceDate: String(event.s || "").slice(0, 10) }];
  });
}

function annotateRevision(candidate, registry, events, info) {
  const prior = possibleReplacement(candidate, registry, events, info);
  if (prior) {
    candidate.replacementFor = prior.id;
    candidate.reviewNote += " Possible revision of an approved infographic. Compare before replacing it.";
  } else delete candidate.replacementFor;
}

export function buildQueue(reg, events) {
  const items = (reg.candidates || []).filter(c => c.stagedPath && ["needs_review", "unmatched", "published"].includes(c.reviewStatus) && c.decision !== "rejected").map(c => ({
    linked: c.reviewStatus === "published",
    id: c.id, title: String(c.title || "").slice(0, 160), image: c.stagedPath, post: publicSourceUrl(c.url), creator: c.creator || "", source: c.source || "unknown", publishedAt: c.publishedAt || "",
    note: c.reviewNote || "", history: !!c.history, signals: c.signals || [], text: String(c.ocrText || "").slice(0, 700),
    ...(typeof c.stagedHash === "string" && /^[a-f0-9]{64}$/.test(c.stagedHash) ? { imageHash: c.stagedHash } : {}),
    ...(c.seasonGuess && c.reviewStatus !== "published" ? { seasonGuess: c.seasonGuess } : {}),
    ...(c.replacementFor ? { replacementFor: c.replacementFor } : {}),
    guesses: c.reviewStatus === "published" ? [] : withAi(c, (c.eventMatch && c.eventMatch.alternatives) || (c.eventMatch ? [{ eventId: c.eventMatch.eventId, eventTitle: c.eventMatch.eventTitle, score: c.eventMatch.score }] : []), events)
  }));
  return { updated: new Date().toISOString(), items };
}

async function main() {
  const reg = JSON.parse(await readFile(REG, "utf8"));
  const info = JSON.parse(await readFile(INFO, "utf8"));
  const dataJson = JSON.parse(await readFile(DATA, "utf8"));
  let eventDetails = {};
  try { eventDetails = JSON.parse(await readFile(DETAILS, "utf8")); } catch { /* optional on older previews */ }
  const eventMap = new Map();
  for (const event of [...(dataJson.events || []).map(e => ({ ...e, src: "data.json" })), ...detailsAsEvents(eventDetails).map(e => (e.s ? { ...e, src: "event-details.json" } : e)), ...raidSlots(dataJson.rotation).map(e => ({ ...e, src: "rotation" }))]) {
    if (!event || !event.id) continue;
    const previous = eventMap.get(event.id);
    eventMap.set(event.id, previous ? { ...previous, ...event, t: previous.t || event.t, art: previous.art || event.art } : event);
  }
  const readOptional = async file => { try { return JSON.parse(await readFile(file, "utf8")); } catch { return {}; } };
  const seasons = (await readOptional("public/season.json")).items || [];
  let worldEvents = [];
  try { worldEvents = worldAsEvents(JSON.parse(await readFile(process.env.WORLD_FILE || "public/world-events.json", "utf8"))); } catch { /* optional */ }
  const cutoff = Date.now();
  const events = canonicalMatchingEvents([...eventMap.values(), ...worldEvents].filter(event =>
    !event.e || !Number.isFinite(Date.parse(event.e)) || Date.parse(event.e) >= cutoff),
    await readOptional("public/events-v1.json"));
  try {
    const dc = discordCandidate(JSON.parse(await readFile(DISCORD_FILE, "utf8")), process.env.DISCORD_CREATOR || "");
    if (dc && !(reg.candidates || []).some(c => c.id === dc.id)) { reg.candidates = reg.candidates || []; reg.candidates.push(dc); }
  } catch { /* no Discord file yet */ }
  try { const n = mergeHistory(reg, JSON.parse(await readFile(process.env.DISCORD_HISTORY_FILE || "infographics-history.json", "utf8")), process.env.DISCORD_CREATOR || ""); if (n) console.log("History: " + n + " older pictures added for review."); } catch { /* no history this run */ }
  await mkdir(IMG_DIR, { recursive: true });
  let historyItems = []; try { historyItems = JSON.parse(await readFile(process.env.DISCORD_HISTORY_FILE || "infographics-history.json", "utf8")).items || []; } catch { /* no history this run */ }
  const healed = await restoreMissingPictures(reg, historyItems, {
    ready: p => localPictureReady(join(IMG_DIR, p.split("/").pop())),
    fetchPicture: download, convertTo: async (pic, want) => want === "webp" ? toWebp(pic) : pic,
    save: (p, buf) => writeFile(join(IMG_DIR, p.split("/").pop()), buf)
  });
  if (healed.restored.length) console.log("Fetched again " + healed.restored.length + " staged picture(s) missing from R2.");
  if (healed.failed.length) console.log("::warning title=G47IX::Could not restore " + healed.failed.length + " staged picture(s).");
  const restored = new Set(healed.restored);
  const recent = Date.now() - 30 * 864e5;
  for (const c of reg.candidates || []) {
    if (!c.stagedPath || c.decision === "rejected") continue;
    if (restored.has(c.id)) { delete c.stagedHash; delete c.contentHash; }
    const activeApproval = events.some(event => approvedFor(c, event, info));
    if (!activeApproval && Date.parse(c.publishedAt || c.discoveredAt || "") < recent) continue;
    if (!c.stagedHash && /^\/infographics\/g47ix\/[a-z0-9.-]+$/i.test(c.stagedPath)) {
      try { c.stagedHash = imageHash(await readFile(join(IMG_DIR, c.stagedPath.split("/").pop()))); } catch { /* no byte proof */ }
    }
    if (!c.ocrChecked || c.reviewStatus === "published") continue;
    const duplicate = matchingRepost(c, reg.candidates);
    if (duplicate && (duplicate.reviewStatus === "published" ||
        String(duplicate.publishedAt || "") < String(c.publishedAt || ""))) {
      c.reviewStatus = "repost";
      c.repostOf = duplicate.id;
      continue;
    }
    refreshSuggestion(c, events, seasons);
    annotateRevision(c, reg.candidates, events, info);
  }
  const proposed = [];
  let checked = 0, held = 0;
  await mkdir(join(HELD_DIR, "pictures"), { recursive: true });
  // Discord links expire, so prefer the one from this run's channel read.
  const freshLinks = new Map(historyItems.filter(d => d?.message_id && d.image_url).map(d => ["discord:" + d.message_id, d.image_url]));
  for (const c of reg.candidates || []) {
    if (!c.imageUrl || c.decision === "rejected" || ["proposed", "approved", "published", "repost"].includes(c.reviewStatus) || (c.ocrChecked && (canPublishInfographic(c) ? c.stagedPath : c.privatePicture || !waiting(c)))) continue;
    try {
      if (++checked > MAX_PER_RUN) break; // the rest wait for the next run
      const { buf, ext, contentHash } = await download(freshLinks.get(c.id) || c.imageUrl);
      const small = c.history ? shrink(buf, ext) : { buf, ext };
      c.contentHash = contentHash;
      c.stagedHash = imageHash(small.buf);
      const duplicate = matchingRepost(c, reg.candidates);
      if (duplicate) { c.reviewStatus = "repost"; c.repostOf = duplicate.id; continue; }
      const tmp = join(tmpdir(), "g47ix-" + safeId(c.id) + "." + ext);
      await writeFile(tmp, buf);
      const text = ocr(tmp).replace(/\s+/g, " ").trim();
      c.ocrChecked = true; c.ocrText = text.slice(0, 1500);
      const name = safeId(publicReviewId(c.id)) + "." + small.ext;
      if (!canPublishInfographic(c)) {
        refreshSuggestion(c, events, seasons);
        c.reviewNote = "Publication held pending verified creator credit and public-use permission.";
        if (!waiting(c)) continue;
        const kept = c.stagedHash + "." + small.ext;
        await writeFile(join(HELD_DIR, "pictures", kept), small.buf);
        c.privatePicture = kept; held++;
        continue;
      }
      await writeFile(join(IMG_DIR, name), small.buf);
      c.stagedPath = "/" + IMG_DIR.replace(/^public\//, "") + "/" + name;
      if (isOverview(c)) { c.reviewStatus = "weekly"; continue; }
      const decision = refreshSuggestion(c, events, seasons);
      annotateRevision(c, reg.candidates, events, info);
      // Preserve the existing reviewed PR path for well-supported new event
      // posters. Revisions and seasons stay in the app for explicit approval.
      if (decision?.confident && !c.history && !c.seasonGuess && !c.replacementFor && c.creator &&
          addToEventInfo(info, decision.event, { url: c.stagedPath, sourceUrl: c.url,
            observed: new Date().toISOString().slice(0, 10), alt: decision.event.t + " infographic", creator: c.creator })) {
        c.reviewStatus = "proposed";
        proposed.push(decision.event.t);
      }
    } catch (err) { c.reviewNote = "Could not check image: " + err.message; }
  }
  const heldQueue = buildHeldQueue(reg);
  await writeFile(join(HELD_DIR, "queue.json"), JSON.stringify(heldQueue) + "\n");
  // Counts only: this log is public.
  const tally = heldTally(reg);
  console.log("::notice title=Private review::" + heldQueue.items.length + " waiting, " + held + " saved this run. Last 7 days: " + Object.entries(tally).map(([k, n]) => n + " " + k).join(", ") + ".");
  await writeFile(REG, JSON.stringify(sanitizeRegistrySources(reg), null, 2) + "\n");
  await writeFile(QUEUE, JSON.stringify(projectReviewQueue(buildQueue(reg, events), reg), null, 1) + "\n");
  const weekly = buildWeekly({candidates:(reg.candidates || []).filter(canPublishInfographic)});
  await writeFile(WEEKLY, JSON.stringify(projectReviewQueue(weekly,reg), null, 1) + "\n");
  holdUnverifiedMedia(info,reg,seasons,new Date().toISOString().slice(0,10),(await readOptional("public/events-v1.json")).events);
  await writeFile(INFO, JSON.stringify(sanitizePublicInfographicSources(info), null, 2) + "\n");
  console.log(proposed.length ? "Proposed for review: " + proposed.join(", ") : "Updated infographic review suggestions.");
}
if (import.meta.url === "file://" + process.argv[1]) main().catch(e => { console.error(e.message); process.exit(1); });
