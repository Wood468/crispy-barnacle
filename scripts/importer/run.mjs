#!/usr/bin/env node
// Reads event write-ups from several sources, compares them, and writes public/event-details.json.
// Existing hand-checked data (data.json, event-info.json) is never changed; this adds a labelled "From the sources" layer.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { SOURCES, sourceFor } from "./sources.mjs";
import { discover, get, getPage } from "./discover.mjs";
import { extractFields, hasContent, researchOptions } from "./extract.mjs";
import { collectCanonicalSourceFacetAudit, worldSourceFacetCandidates } from "./source-facets-canonical-audit.mjs";
import { mergeSources } from "./compare.mjs";
import { pageTitle, htmlToLines } from "./text.mjs";
import { entriesFromPage, mergeWorld, collapseWorld, parseDateRange, placeOf, cleanTitle, tidyName, keepOldWorld, currentWorld, normUrl, sameWriteupRulings, preserveWorldSources, isNewsNotEvent, prioritizeWatchedPages, regionalSeedEntries, sharedArticleKey } from "./world.mjs";
import { matchEvent } from "../g47ix-review.mjs";
import { discoverIntl, entryFromIntlPage, INTL_PATTERN } from "./intl.mjs";
import { failRun } from "../fail-run.mjs";
import { extractEncounters, mergeEncounters, reconcileActivityEncounters, posterFromHtml } from "./encounters.mjs";
import catalogue from "../event-experience/build-catalogue.cjs";
import eventAdapter from "../../public/event-adapter.js";
import { announcementFromPage, refineDetail } from "./announcements.mjs";
import { selectArtwork } from "./artwork.mjs";
import { applyLineCorrections } from "./corrections.mjs";
import { pageArtworkIndex } from "./artwork.mjs";

const APP = process.env.APP_URL || "https://pogo.michaelpuff.com";
const OUT = process.env.OUT_FILE || "public/event-details.json";
const REPORT = process.env.REPORT_FILE || "data/importer-report.json";
const MAX_PAGES = +(process.env.MAX_PAGES || 80);
const WORLD_OUT = process.env.WORLD_FILE || "public/world-events.json";
const ARTWORK_OUT = process.env.ARTWORK_FILE || (OUT === "public/event-details.json" ? "public/event-artwork.json" : null);
const SEREBII = "https://www.serebii.net/pokemongo/reallifeevents.shtml";
const SOURCE_NAMES = Object.fromEntries(SOURCES.map(x => [x.id, x.name]).concat([["serebii", "Serebii"]]));

// Older generated snapshots used "confirmed" for agreement between multiple sources.
// Keep that distinct from official confirmation when preserving records across importer runs.
export function normaliseLegacyStatuses(value, inheritedTrust = null) {
  if (Array.isArray(value)) return value.map(item => normaliseLegacyStatuses(item, inheritedTrust));
  if (!value || typeof value !== "object") return value;
  const sourceRecords = Array.isArray(value.sources) && value.sources.some(s => s && typeof s === "object" && typeof s.id === "string");
  const trustBySource = sourceRecords
    ? new Map(value.sources.map(s => [s.id, s.trust || (s.id === "official" ? "official" : "")]))
    : inheritedTrust;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => {
    if (key === "status" && (child === "confirmed" || child === "corroborated")) {
      const ids = Array.isArray(value.sources) ? value.sources : [];
      const hasOfficial = ids.some(s =>
        (typeof s === "string" && (s === "official" || trustBySource?.get(s) === "official")) ||
        (s && typeof s === "object" && (s.id === "official" || s.trust === "official"))
      );
      return [key, hasOfficial ? "official" : "corroborated"];
    }
    return [key, normaliseLegacyStatuses(child, trustBySource)];
  }));
}

// Serebii lists real-life events in a table: name, place, dates.
export function serebiiEvents(html, today = new Date().toISOString().slice(0, 10)) {
  const out = [];
  for (const l of htmlToLines(html)) {
    if (!l.text.includes(" | ")) continue;
    const cells = l.text.split(" | ").map(c => c.trim()).filter(Boolean);
    const range = parseDateRange(cells.slice(1).join(" . "), +today.slice(0, 4), today);
    if (!range || cells[0].length < 4) continue;
    // "May 21st - June 2022" is years old; without this the day with no year of its own was read as next May.
    // Last year is still allowed, for a range that crosses New Year.
    const years = cells.slice(1).join(" ").match(/\b20\d\d\b/g);
    if (years && years.every(y => +y < +today.slice(0, 4) - 1)) continue;
    if (!placeOf(cells.join(" "), "")) continue; // no place we can pin to an area: leave it out rather than guess
    const where = placeOf(cells.join(" "), ""), plain = cells.slice(1).find(c => !/\d{4}|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.test(c)) || "";
    out.push({ name: cleanTitle(cells[0]), place: where ? where.place : plain, area: where ? where.area : "", scope: "regional", start: range.start, end: range.end, datesKnown: true, url: SEREBII, source: "serebii" });
  }
  return out;
}

// Rows Serebii lists with dates but no place we know: left out of the app, so they are named in the importer report instead of vanishing.
export function serebiiSkipped(html, today = new Date().toISOString().slice(0, 10)) {
  const out = [];
  for (const l of htmlToLines(html)) {
    if (!l.text.includes(" | ")) continue;
    const cells = l.text.split(" | ").map(c => c.trim()).filter(Boolean);
    if (cells[0].length >= 4 && parseDateRange(cells.slice(1).join(" . "), +today.slice(0, 4), today) && !placeOf(cells.join(" "), "")) out.push(l.text.slice(0, 160));
  }
  return out;
}

export async function appEvents() {
  const evs = [];
  try {
    const j = await (await fetch(APP + "/api/events", { signal: AbortSignal.timeout(20000) })).json();
    for (const e of j.events || []) evs.push({ id: String(e.id).replace(/^curated:/, ''), t: e.name, link: e.link || (e.reports || []).find(r => sourceFor(r.link))?.link || "", start: e.start, end: e.end, region: e.region || '', detailIds: [] });
  } catch { /* snapshot only */ }
  try {
    const curated = JSON.parse(await readFile("public/data.json", "utf8")).events || [];
    for (const e of curated) {
      const existing = evs.find(x => x.id === e.id);
      const detailIds = Array.isArray(e.detailIds) ? e.detailIds : [];
      const link = e.sourceUrl || e.link || "";
      if (existing) {
        existing.curated = true;
        existing.t = e.t || existing.t;
        existing.link = link || existing.link;
        existing.start = e.s || existing.start;
        existing.end = e.e || existing.end;
        existing.timeZone = e.schedule?.timeZone || e.timeZone || e.timezone;
        existing.detailIds = detailIds;
        existing.activities = Array.isArray(e.activities) ? e.activities : [];
      } else evs.push({ id: e.id, t: e.t, link, start: e.s, end: e.e, timeZone: e.schedule?.timeZone || e.timeZone || e.timezone, detailIds, activities: Array.isArray(e.activities) ? e.activities : [], curated: true });
    }
  } catch { /* no snapshot */ }
  return evs;
}

function eventWindow(event) {
  const start = String(event.start || "").slice(0, 10), end = String(event.end || event.start || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && end >= start ? { start, end } : null;
}
function pageDatesOverlapEvent(page, event) {
  const window = eventWindow(event);
  if (!window) return true;
  const ranges = pageDateRanges(page, window.start);
  if (!ranges.length) return true; // Missing source dates are unknown, not evidence of a mismatch.
  return ranges.some(range => range.start <= window.end && range.end >= window.start);
}
// A season-length event (a month or more) is never the home of a page that only covers a short part of it:
// "Choose Your Path ... during Daydream Destinations!" (15-21 Dec) names the season but is its own event.
const LONG_EVENT_DAYS = 28;
const spanDays = (start, end) => (Date.parse(end + "T00:00:00Z") - Date.parse(start + "T00:00:00Z")) / 864e5 + 1;
export function pageIsSubWindowOf(page, event) {
  const window = eventWindow(event);
  if (!window || spanDays(window.start, window.end) < LONG_EVENT_DAYS) return false;
  // Only the page's own dates (its Dates section), never a date that happens to appear in its opening lines.
  const ranges = pageDateRanges({ fields: page.fields, lines: [] }, window.start);
  return ranges.length > 0 && ranges.every(range => range.start >= window.start && range.end <= window.end &&
    spanDays(range.start, range.end) * 2 < spanDays(window.start, window.end));
}
function pageDateRanges(page, eventStart) {
  // Prefer dates extracted under a Dates heading. If none were classified, inspect only
  // early article lines that actually contain a month/day, not arbitrary prose or metadata.
  const monthDay = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;
  const lineDates = (page.lines || []).slice(0, 40).filter(line => monthDay.test(String(line.text || ""))).map(line => line.text);
  let dateTexts = [
    ...(Array.isArray(page.fields?.dates) ? page.fields.dates : []),
    ...lineDates
  ].map(value => String(value || "").trim()).filter(Boolean);
  // A page's own "Dates:" line is its window. Other lines only mention later or earlier events ("starting with Into the Wild on November 9").
  const own = dateTexts.filter(value => /^dates?\s*:/i.test(value));
  if (own.length) dateTexts = own;
  const yearHint = Number(eventStart.slice(0, 4)) || new Date().getUTCFullYear();
  return dateTexts.map(value => parseDateRange(value, yearHint)).filter(Boolean);
}

// Where a page says the event is (from its title only). "Pokémon GO Wild Area 2026: Mexico City" is the Mexico City event, never the global Into the Wild week.
export function titlePlaceConflict(page, event) {
  // A named installment ("GO Wild Area Global Meetup: Karlsruhe") is never matched by a page that does not name that installment (the shared Global page).
  const variant = String(event.t || event.name || "").split(":").slice(1).join(":").toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 4);
  const pageText = (String(page.title || "") + " " + String(page.url || "")).toLowerCase();
  if (variant.length && !variant.some(w => pageText.includes(w))) return true;
  const pagePlace = placeOf(String(page.title || ""), "");
  if (!pagePlace || !pagePlace.place.includes(",")) return false; // only a city/venue ("Mexico City, Mexico"), not a region ("Europe")
  const eventPlace = placeOf(String(event.t || event.name || "") + " " + String(event.place || ""), "");
  return !eventPlace || eventPlace.place !== pagePlace.place;
}

function eventPartNumber(value) {
  const pattern = new RegExp("\\bpart[\\s-]*(one|two|three|four|five|iv|iii|ii|i|[1-9]\\d*)\\b", "i");
  const m = pattern.exec(String(value || ""));
  if (!m) return null;
  const token = m[1].toLowerCase();
  const words = { one: 1, two: 2, three: 3, four: 4, five: 5 };
  const romans = { i: 1, ii: 2, iii: 3, iv: 4 };
  if (words[token]) return words[token];
  if (romans[token]) return romans[token];
  const n = Number(token);
  return Number.isInteger(n) && n > 0 ? n : null;
}
function pageDetailId(page) {
  try {
    const url = new URL(page.url), parts = url.pathname.split("/").filter(Boolean);
    // Stable source IDs also support non-Leek Duck write-ups. Explicitly
    // mapped Hub pages must join the curated event before fuzzy title matching.
    if (page.source === "leekduck" && /^(?:www\.)?leekduck\.com$/i.test(url.hostname) && parts.length === 2 && parts[0] === "events")
      return "leekduck:" + parts[1];
    if (page.source === "hub" && /^(?:www\.)?pokemongohub\.net$/i.test(url.hostname) && parts.length === 3 && parts[0] === "post" && parts[1] === "event")
      return "hub:" + parts[2];
    return "";
  } catch { return ""; }
}
// The live feed can list the same event under a source-derived id ("leekduck:into-the-wild-2026") next to the curated record ("into").
// A page that links to the feed record belongs to the curated record, so Event Details, Research and GO Pass read one merged entry.
function preferCurated(event, events) {
  if (!event || event.curated) return event;
  // A feed's source-derived ID may be explicitly linked by a curated
  // canonical event even when the titles differ ("Pokémon GO Wild Area
  // 2026: Global" vs "GO Wild Area: Global"). Prefer that exact relationship
  // before fuzzy name matching, so unrelated source/article snapshots cannot
  // overwrite a second, source-namespaced event record.
  const owned = events.find(e => e.curated && e !== event &&
    Array.isArray(e.detailIds) && e.detailIds.includes(event.id));
  if (owned) return owned;
  const key = v => String(v || "").toLowerCase().replace(/\b20\d\d\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const name = key(event.t || event.name);
  if (!name) return event;
  const twin = events.find(e => e.curated && e !== event && key(e.t || e.name) === name
    && String(e.start || "").slice(0, 10) <= String(event.end || event.start || "9999").slice(0, 10) && String(e.end || e.start || "9999").slice(0, 10) >= String(event.start || "").slice(0, 10));
  return twin || event;
}
export function pickEvent(page, events) {
  const pagePart = eventPartNumber(String(page.title || "") + " " + String(page.url || ""));
  const compatible = event => {
    const eventPart = eventPartNumber(event.t || event.name || "");
    return pagePart === null || eventPart === null || eventPart === pagePart;
  };
  // A Leek Duck detail ID is more precise than title matching: related Part I/II
  // write-ups can mention both date windows while containing different task tables.
  const detailId = pageDetailId(page);
  if (detailId) {
    const exact = events.find(e => Array.isArray(e.detailIds) && e.detailIds.includes(detailId) && compatible(e));
    if (exact) { const pick = preferCurated(exact, events); return pageDatesOverlapEvent(page, pick) ? { event: pick, how: "detail-id" } : null; }
  }
  const normalUrl = value => {
    const text = String(value || "");
    return text.endsWith("/") ? text : text + "/";
  };
  const direct = events.find(e => e.link && normalUrl(e.link) === normalUrl(page.url) && compatible(e));
  if (direct) { const pick = preferCurated(direct, events); return pageDatesOverlapEvent(page, pick) ? { event: pick, how: "linked" } : null; }
  let candidates = events.filter(e => compatible(e) && !titlePlaceConflict(page, e));
  // A title naming a season ("... during Daydream Destinations!") may match it; a page dated inside a short part of
  // that season is a separate event, so the season is set aside and the title is matched again (the CYP record).
  for (let tries = 0; tries < 3; tries++) {
    const m = matchEvent({ title: page.title || "" }, candidates);
    if (!m || m.confidence !== "high") return null;
    const event = candidates.find(e => e.id === m.eventId);
    const pick = preferCurated(event, events);
    if (pick && (pageIsSubWindowOf(page, event) || pageIsSubWindowOf(page, pick))) { candidates = candidates.filter(e => e !== event && e !== pick); continue; }
    if (pick && pageDatesOverlapEvent(page, pick)) return { event: pick, how: "title" };
    return null;
  }
  return null;
}


function goPassRowText(value) {
  return typeof value === "string" ? value : String(value?.text || "");
}
function isGoPassRankRow(value) {
  return /^rank \d+(?: deluxe)?:/i.test(goPassRowText(value));
}

/** Preserve the last known-good rank rows if Leek Duck's structured GO Pass markup fails. */
export function preserveGoPassRows(out, old, byEvent) {
  for (const [id, { results }] of byEvent) {
    const failedLeekDuck = results.some(result =>
      result.source?.id === "leekduck" && result.fields?.goPassParseError
    );
    if (!failedLeekDuck || !old[id] || !out[id]) continue;
    const currentFields = out[id].fields || (out[id].fields = {});
    const previousFields = old[id].fields || {};
    let retained = 0;
    for (const field of ["tickets", "bonuses"]) {
      const current = Array.isArray(currentFields[field]) ? currentFields[field] : [];
      const previous = Array.isArray(previousFields[field]) ? previousFields[field] : [];
      const seen = new Set(current.map(goPassRowText));
      const currentRanks = new Set(current.filter(isGoPassRankRow).map(row => /^rank \d+/i.exec(goPassRowText(row))[0].toLowerCase()));
      const keep = previous.filter(row => {
        if (!isGoPassRankRow(row) || seen.has(goPassRowText(row))) return false;
        // A current source's reward for a rank wins over its older snapshot.
        if (field === "tickets" && currentRanks.has(/^rank \d+/i.exec(goPassRowText(row))[0].toLowerCase())) return false;
        seen.add(goPassRowText(row));
        return true;
      });
      currentFields[field] = current.concat(keep);
      retained += keep.length;
    }
    out[id].goPassParseWarning = retained
      ? "GO Pass source parsing failed; previously published rank rewards were retained."
      : "GO Pass source parsing failed; rank rewards could not be refreshed.";
    if (retained) {
      out[id].goPassRetainedAt = old[id].goPassRetainedAt || old[id].updated || null;
      const sources = out[id].sources || (out[id].sources = []);
      for (const source of old[id].sources || []) {
        if (!sources.some(value => value.id === source.id && value.url === source.url)) sources.push(source);
      }
    }
  }
  return out;
}


// Keep source-backed research when this run cannot prove it was removed.
//
// Removal contract (only reached when this run's merged research is EMPTY):
//   * A source that was not fetched, or whose extractFields().researchParse is
//     missing, "incomplete" or truncated, is UNKNOWN: retain. (Time alone never
//     expires these.)
//   * A fully read source reporting "none" is ALSO UNKNOWN on first sight. Absence
//     of *recognised* research is not evidence of removal: a markup change,
//     JS-rendered content or a renamed heading looks identical. We retain, warn,
//     and stamp researchRetainedAt with the time retention BEGAN (kept across
//     runs, never reset to the last publish time).
//   * Removal needs positive confirmation that the absence persists: the old record
//     already carries researchRetainedAt, that first-retained time is at least
//     RETENTION_CONFIRM_DAYS before `now`, and the source is still fully read and
//     showing no research ("none"). A source with status "ok" parsed fine and
//     simply no longer lists the task, so it is an ordinary removal.
//   * An EXPLICIT denial is positive evidence and needs no wait: a fully read, non-truncated
//     page that is this event's own page (its detail id or link) whose research section says
//     "No Timed Research ..." (researchParse.explicitNone) confirms removal immediately, provided
//     every source of the task is ok, itself a denial, or "none" with researchKeywords === false
//     (no Timed/Special/Field Research or Task wording on the fully read page; a parser miss has it). Other sources supplying tasks never reach
//     here (merged research would not be empty).
//   * Report reasons: unfetched, incomplete, none-unconfirmed (retained); source-denies
//     (explicit denial), removal-confirmed (persisted 7-day "none"), source-ok-removed (source
//     parsed "ok" without the task), window-mismatch, name-mismatch (dropped).
//   * Once the event has ended (stamped task window end or current event end is
//     before today) published research is KEPT when the sources are merely unreadable or absent
//     (reason event-ended-kept: retained, no warning, no retention stamp), so a past event's detail
//     page stays complete after its source falls off discovery. Never invents tasks; positive
//     removal evidence (ok-removed, source-denies, confirmed none) still drops, ended or not.
// Only tasks with an explicit source URL are eligible; a stamped id, name or window
// date must match the current event, and unstamped legacy tasks are accepted (the
// same-id old record already identifies the event); prose is never promoted.
// `report` (optional array) receives one diagnostic entry per event that had old
// source-backed tasks while the merged result was empty.
export const RETENTION_CONFIRM_DAYS = 7;
const samePlace = (a, b) => !a || !b || a === b;
// Calendar date of an ISO date or datetime ("2026-11-14", "2026-11-14T17:00:00Z"); "" when absent.
const day = value => (typeof value === "string" ? value.slice(0, 10) : "");
function taskBelongsTo(task, id, now, event) {
  if (!samePlace(task.eventId, id) || !samePlace(task.eventName, now.name)) return "name-mismatch";
  const w = task.eventWindow;
  return !w || !event || (samePlace(day(w.start), day(event.start)) && samePlace(day(w.end), day(event.end))) ? "" : "window-mismatch";
}
// Is `source` this event's own write-up (its stable detail id, or its link)? A shared page never denies an event it merely covers.
function ownsPage(event, source) {
  if (!event || !source?.url) return false;
  const url = normUrl(source.url);
  if ([event.link, event.sourceUrl].some(link => link && normUrl(link) === url)) return true;
  const detailId = pageDetailId({ source: source.id, url: source.url });
  return !!detailId && Array.isArray(event.detailIds) && event.detailIds.includes(detailId);
}
export function preserveUnfetchedResearchTasks(out, old, byEvent, { now: runAt = new Date().toISOString(), report = [] } = {}) {
  const today = day(runAt);
  for (const [id, group] of byEvent) {
    const now = out[id], before = old[id];
    if (!now || !before || (now.researchTasks || []).length) continue;
    const backed = (before.researchTasks || []).filter(task => task && typeof task === "object" && Array.isArray(task.sourceRefs) && task.sourceRefs.some(ref => /^https:\/\//.test(ref.url || "")));
    if (!backed.length) continue;
    const health = new Map(), sources = [], srcByUrl = new Map(); let denied = false;
    const anyExplicit = group.results.some(r => r.fields?.researchParse?.explicitNone === true);
    for (const r of group.results) {
      const url = normUrl(r.source?.url || "");
      if (!url) continue;
      const p = r.fields?.researchParse, status = p?.status ?? null, truncated = !!p?.truncated;
      const ownDenial = p?.explicitNone === true && status === "explicit-none" && !truncated && ownsPage(group.event, r.source);
      if (ownDenial) denied = true;
      // Keys appear only when they explain a denial: researchKeywords as a boolean when false or when any source denied; ownsPage on denying sources.
      const src = { url: r.source.url, status, truncated, candidateRows: p?.candidateRows ?? null, headings: p?.headings ?? null, table: p?.table ?? null, ...(p?.explicitNone === true ? { explicitNone: true, ownsPage: ownsPage(group.event, r.source) } : {}), ...(typeof p?.researchKeywords === "boolean" && (p.researchKeywords === false || anyExplicit) ? { researchKeywords: p.researchKeywords } : {}), ...(typeof p?.sample === "string" ? { sample: p.sample.slice(0, 600) } : {}) };
      sources.push(src); srcByUrl.set(url, { src, keywords: p?.researchKeywords });
      // ok: parsed. none: fully read, nothing recognised (also a denial on a page that is not this event's own). denied: own page says there is none. anything else (incl. truncated): incomplete.
      const kind = truncated ? "incomplete" : status === "ok" ? "ok" : status === "none" && p?.researchKeywords === false ? "none-clean" : status === "none" || (status === "explicit-none" && !ownDenial) ? "none" : ownDenial ? "denied" : "incomplete";
      const prior = health.get(url), rank = ["ok", "denied", "none-clean", "none", "incomplete"];
      health.set(url, prior && rank.indexOf(prior) > rank.indexOf(kind) ? prior : kind);
    }
    const firstRetained = Date.parse(before.researchRetainedAt || "");
    const confirmed = Number.isFinite(firstRetained) && Date.parse(runAt) - firstRetained >= RETENTION_CONFIRM_DAYS * 864e5;
    const entry = { id, name: before.name ?? now.name, oldTasks: backed.length, retained: false, reason: "source-ok-removed", sources };
    let deniedDrop = false;
    const filtered = new Set(); // why tasks were dropped before health was consulted
    const seen = new Set();
    let incomplete = false, unconfirmed = false, confirmedNone = false, endedKept = false;
    const carried = backed.filter(task => {
      const mismatch = now.name !== before.name ? "name-mismatch" : taskBelongsTo(task, id, now, group.event);
      if (mismatch) { filtered.add(mismatch); return false; }
      const end = [day(task.eventWindow?.end), day(group.event?.end)].filter(Boolean);
      // An ended event keeps its published research (its detail page stays complete); healthy removal evidence below still drops it.
      const ended = end.some(value => value < today);
      const rawKinds = task.sourceRefs.filter(ref => /^https:\/\//.test(ref.url || "")).map(ref => health.get(normUrl(ref.url)));
      const kinds = rawKinds.map(k => k === "none-clean" ? "none" : k);
      // undefined = not fetched this run (outage): unknown, no parse warning.
      // Explicit denial by the event's own page, with every source of the task fetched and readable: removal is confirmed now.
      // Every other source must be positively healthy: parsed ok, itself a denial, or "none" with no research wording anywhere on the page (a parser miss would still show "Timed Research"/"Task").
      if (denied && rawKinds.every(k => k === "ok" || k === "denied" || k === "none-clean")) { deniedDrop = true; return false; }
      // Say exactly which guard kept the task when a source denied the research (first retained task only).
      if (anyExplicit && !entry.blockedBy) {
        const why = [];
        if (!denied) why.push(group.results.some(r => r.fields?.researchParse?.truncated && r.fields?.researchParse?.explicitNone) ? "denial-truncated" : "not-own-page");
        else task.sourceRefs.filter(ref => /^https:\/\//.test(ref.url || "")).forEach(ref => {
          const u = normUrl(ref.url), k = health.get(u), meta = srcByUrl.get(u);
          const w = k === undefined ? "source-unfetched" : k === "incomplete" ? "source-incomplete" : k === "none" ? (meta?.keywords === true ? "source-keywords" : "keywords-unknown") : "";
          if (w) { why.push(w); if (meta) meta.src.blockedBy = w; }
        });
        entry.blockedBy = [...new Set(why)];
      }
      const doubtful = kinds.some(k => k === "incomplete"), pending = kinds.some(k => k === "none") && !confirmed;
      if (!kinds.some(k => k === undefined) && !doubtful && !pending) { if (kinds.includes("none")) confirmedNone = true; return false; }
      const key = JSON.stringify([task.category, task.task, task.rewards, task.occurrence || 1]);
      if (seen.has(key)) return false;
      seen.add(key);
      if (ended) endedKept = true; else if (doubtful) incomplete = true; else if (pending) unconfirmed = true;
      return true;
    });
    if (carried.length) {
      now.researchTasks = carried;
      entry.retained = true;
      entry.reason = incomplete ? "incomplete" : unconfirmed ? "none-unconfirmed" : endedKept ? "event-ended-kept" : "unfetched";
      if (incomplete || unconfirmed) {
        now.researchParseWarning = "Research could not be confirmed this run; previously published research tasks were retained.";
        now.researchRetainedAt = before.researchRetainedAt || runAt; // when retention BEGAN
      } else if (before.researchRetainedAt && !endedKept) now.researchRetainedAt = before.researchRetainedAt;
    } else {
      entry.reason = ["window-mismatch", "name-mismatch"].find(r => filtered.has(r)) || (deniedDrop ? "source-denies" : confirmedNone ? "removal-confirmed" : "source-ok-removed");
    }
    report.push(entry);
    console.log(`research-retention ${id}: ${entry.retained ? "retained" : "dropped"} ${carried.length}/${entry.oldTasks} (${entry.reason}) sources=${sources.map(s => s.status + (s.truncated ? "+trunc" : "")).join(",") || "none"}`);
  }
  return out;
}

// The API feed can supply a lightweight copy of an already curated event.
// Never let that copy drop an exactly matched, published source-backed activity
// schedule: its typed Raid / Max Hour bosses are authoritative for form IDs.
// This is an exact canonical-ID join, not a name or species guess.
// Once an event has ended, a third-party write-up (Leek Duck removes its page afterwards) can fall off discovery.
// The re-import then rebuilt the event from the remaining sources only and silently deleted everything that page
// supplied (encounters, Pokémon, field rows), emptying a finished event's detail page. Carry forward what a
// vanished source id contributed: its source entry, its attributed field rows, and the structured encounters and
// Pokémon (which carry no per-source attribution, so only when this run produced none). Live events never reach it.
const pageHost = url => { try { return new URL(url).host.toLowerCase(); } catch { return ""; } };
const pageSlug = url => { try { return new URL(url).pathname.toLowerCase().split("/").filter(Boolean).pop() || ""; } catch { return ""; } };
// An ended event cannot change its costumes. When a still-listed page is re-read with a degraded parse that finds no
// costume identity at all (Twilight Wishes, Dec 2026: Leek Duck moved its raid icons), carry forward the costume
// Pokémon it published, with their encounters. A parse that names any costume is trusted, so a costume it drops goes.
// Plain species and forms are left to the normal import.
const encounterKey = e => [e.identityKey, e.method, e.activityId || "main"].join("|");
function keepEndedCostumes(now, before) {
  if ((now.pokemon || []).some(p => p && p.costumeId)) return;
  const missing = (before.pokemon || []).filter(p => p && p.costumeId && p.key);
  if (!missing.length) return;
  const keys = new Set(missing.map(p => p.key)), seen = new Set((now.encounters || []).map(encounterKey));
  now.pokemon = [...(now.pokemon || []), ...missing];
  now.encounters = [...(now.encounters || [])];
  // Copied as undated: the day activity they may have had is not carried with them.
  for (const e of before.encounters || []) { if (!e || !keys.has(e.identityKey)) continue; const copy = e.activityId && e.activityId !== "main" ? { ...e, activityId: "main" } : e; if (seen.has(encounterKey(copy))) continue; seen.add(encounterKey(copy)); now.encounters.push(copy); }
}
// "Ended" for retention: the event's end date (a local wall-clock date) is at least one full day before the run's UTC
// date, so it has ended in every time zone (UTC-12 to UTC+14) whatever its end time.
export const endedBy = (end, runAt) => {
  const last = day(end), run = day(runAt);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(last) || !/^\d{4}-\d{2}-\d{2}$/.test(run)) return false;
  return Date.parse(last + "T00:00:00Z") <= Date.parse(run + "T00:00:00Z") - 2 * 864e5;
};
export function preserveEndedSourceData(out, old, byEvent, { now: runAt = new Date().toISOString() } = {}) {
  for (const [id, { event }] of byEvent) {
    const now = out[id], before = old[id];
    if (!now || !before || !event || !event.end || !endedBy(event.end, runAt)) continue;
    // Compare pages by URL, not source id: one id (e.g. "official") often covers several pages, and the event's own
    // page falling off while a related page of the same id remains must still count as a vanished source.
    // A page that only moved (same id, same host, same final path segment, e.g. /news/x/ -> /en/news/x/) is not vanished.
    const current = now.sources || [];
    const present = new Set(current.map(source => normUrl(source.url)));
    const moved = source => current.some(kept => kept.id === source.id && pageHost(kept.url) === pageHost(source.url) && pageSlug(kept.url) === pageSlug(source.url));
    const lost = (before.sources || []).filter(source => source && !present.has(normUrl(source.url)) && !moved(source));
    keepEndedCostumes(now, before);
    if (!lost.length) continue;
    const lostUrls = new Set(lost.map(source => normUrl(source.url)));
    // Rows carry the page URLs they came from (urls). Older rows without urls are restored only when their source id
    // has no current page at all; a row from a still-listed page of the same id is that page's to keep or drop.
    const goneIds = new Set(lost.map(source => source.id).filter(id => !current.some(kept => kept.id === id)));
    const fromVanished = row => Array.isArray(row.urls) && row.urls.length
      ? row.urls.some(url => lostUrls.has(normUrl(url)))
      : Array.isArray(row.sources) && row.sources.some(sid => goneIds.has(sid));
    now.sources = [...current, ...lost];
    now.fields ||= {};
    for (const [key, rows] of Object.entries(before.fields || {})) {
      if (!Array.isArray(rows)) continue;
      const have = new Set((now.fields[key] || []).map(row => row && row.text));
      const keep = rows.filter(row => row && fromVanished(row) && !have.has(row.text));
      if (keep.length) now.fields[key] = [...(now.fields[key] || []), ...keep];
    }
    if (!(now.encounters || []).length && (before.encounters || []).length) {
      now.encounters = before.encounters;
      now.pokemon = before.pokemon || now.pokemon;
      now.activities = before.activities || [];
      if (before.encounterConflicts) now.encounterConflicts = before.encounterConflicts;
    }
  }
  return out;
}

// Approved costume artwork names the exact icon code of each known costume: "25|GOFEST_2024_STIARA" -> "sun crown".
export function costumeCodesFromManifest(manifest) {
  const out = new Map();
  for (const [key, entry] of Object.entries((manifest && manifest.entries) || {})) {
    const [dex, , kind] = key.split("|"), code = /^[fc]([A-Z0-9_]+)$/.exec((entry && entry.asset) || "");
    if (kind === "costume" && code && entry.label && entry.status === "approved") out.set(dex + "|" + code[1], entry.label);
  }
  return out;
}

// An entry no source re-listed is a duplicate when every page it cites was read into another event this run, either
// directly or through a redirect to that event's page, or when an owner ruling names it the same as a read event.
export function absorbedRecord(record, id, { claimedUrls = new Set(), redirects = new Map(), twinOfCurated = () => false } = {}) {
  if (twinOfCurated(id)) return true;
  const urls = (record.sources || []).map(source => normUrl(source.url || ""));
  return urls.length > 0 && urls.every(url => claimedUrls.has(url) || claimedUrls.has(redirects.get(url)));
}

// Every page the entry cites now redirects to a page read into an event this run (world list entries, which are
// otherwise kept for a while after a source stops listing them).
export function redirectedInto(record, { claimedUrls = new Set(), redirects = new Map() } = {}) {
  const urls = (record.sources || []).map(source => normUrl(source.url || ""));
  return urls.length > 0 && urls.every(url => redirects.has(url) && claimedUrls.has(redirects.get(url)));
}

// A page that now lands on a list or home page is gone, not moved: "/", "/news/", "/events/" or "/post/event/",
// after any leading locale ("/en/", "/es_MX/"). Moving to another article or a locale copy is a move.
const LISTING = new Set(["", "news", "events", "post", "post/event"]);
export function redirectedToListing(page, served) {
  try {
    const parts = new URL(served).pathname.split("/").filter(Boolean);
    if (parts.length && /^[a-z]{2}(?:[-_][a-z]{2})?$/i.test(parts[0])) parts.shift();
    return LISTING.has(parts.join("/").toLowerCase());
  } catch { return false; }
}

// Redirect checks run before anything is written, so they are bounded: about 5 s per page and 60 s in all. A page not
// checked in time is simply kept this run (unknown), never dropped.
// At most `max` pages a run; the window starts at a different place each hour (`offset`, hours since 1970 by default),
// so every page of a long list is reached within ceil(n / max) hours, however long the list.
export async function probeRedirects(unread, redirects, { getPage: fetchPage, budgetMs = 60000, perCheckMs = 5000, delayMs = 400, max = 40, offset = Math.floor(Date.now() / 36e5) } = {}) {
  const all = [...unread], first = all.length > max ? (offset * max) % all.length : 0;
  const started = Date.now(), entries = all.slice(first).concat(all.slice(0, first)).slice(0, max);
  let checked = 0;
  const within = (promise, ms) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), Math.max(0, ms));
    Promise.resolve(promise).then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
  for (const [key, url] of entries) {
    const left = budgetMs - (Date.now() - started);
    if (left <= 0) break;
    try { const { url: served } = await within(fetchPage(url, perCheckMs), Math.min(perCheckMs, left)); if (normUrl(served) !== key) redirects.set(key, normUrl(served)); } catch { /* gone, unreachable or slow: unknown, keep */ }
    checked++;
    if (delayMs && checked < entries.length) await new Promise(r => setTimeout(r, Math.min(delayMs, Math.max(0, budgetMs - (Date.now() - started)))));
  }
  return { checked, skipped: all.length - checked };
}

export function ownedByCurated(record, events) {
  const owned = new Set((events || []).flatMap(e => Array.isArray(e.detailIds) ? e.detailIds : []));
  const ids = (record.sources || []).map(source => pageDetailId({ source: sourceFor(source.url || "")?.id, url: source.url || "" }));
  return ids.length > 0 && ids.every(id => id && owned.has(id));
}

export const isWorldNews = w => isNewsNotEvent(w.name) || ((w.sources || []).length > 0 && (w.sources || []).every(source => isNewsNotEvent("", source.url)));

export function sourceBackedActivitiesFor(id, event, curatedById) {
  const record=curatedById.get(id);
  const curated=record&&Array.isArray(record.activities)?record.activities:[];
  return curated.length?curated:(Array.isArray(event?.activities)?event.activities:[]);
}

// Warning only: a multi-day event still ahead whose Pokémon all sit in one undated list although its pages talk about
// days, habitats or rotations. Owner-split events (curated activities) and hourly rotations are already handled.
export function undividedPhaseEvents({ byEvent, out, curatedById = new Map(), rotationEventIds = new Set(), today = new Date().toISOString().slice(0, 10) }) {
  const list = [];
  for (const [id, { event, results }] of byEvent) {
    const start = String(event?.start || "").slice(0, 10), end = String(event?.end || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || start >= end || end < today) continue;
    const unresolved = (results || []).flatMap(r => r.fields?.eventEncounters?.unresolvedPhases || []);
    if (unresolved.length) {
      list.push({ id, name: event.t || out[id]?.name || id, hints: unresolved.slice(0, 3).map(r => r.heading), unresolved: unresolved.slice(0, 3) });
      if (list.length >= 20) break;
      continue;
    }
    const encounters = out[id]?.encounters || [];
    if (!encounters.length || encounters.some(e => e.activityId && e.activityId !== "main")) continue;
    const hints = (results || []).flatMap(r => r.fields?.eventEncounters?.phaseHints || []);
    if (!hints.length) continue;
    const curated = curatedById.get(id);
    if (curated && Array.isArray(curated.activities) && curated.activities.length) continue;
    if (rotationEventIds.has(id) || rotationEventIds.has("cur:" + id)) continue;
    list.push({ id, name: event.t || out[id]?.name || id, hints: hints.slice(0, 3) });
    if (list.length >= 20) break;
  }
  return list;
}

// Retain dated encounter data from the same occurrence when the source
// cannot be read or parsing leaves its scope unresolved.
export function retainSourcePhases(previous, next, event, results) {
  const span = eventWindow(event);
  if (!span) return next;
  const attempted = new Map(results.map(r => [r.source?.url, r.fields?.eventEncounters]));
  const fresh = new Map((next.activities || []).map(a => [a.id, a]));
  const superseded = new Set(previous?.supersededPhaseIds || []);
  const carried = (previous?.activities || []).filter(a => {
    const date = a.phaseDate || a.schedule?.start?.slice(0, 10);
    if (!a.id?.startsWith("src-") || !a.sourceUrl || !date || date < span.start || date > span.end) return false;
    if (fresh.has(a.id)) { superseded.delete(a.id); return false; }
    const parsed = attempted.get(a.sourceUrl);
    const matching = parsed?.activities?.filter(b => fresh.has(b.id) && b.schedule &&
      a.phaseDate === b.phaseDate && a.encounterMethod === b.encounterMethod && a.title === b.title);
    const comparable = (previous.activities || []).filter(b => b.sourceUrl === a.sourceUrl &&
      b.phaseDate === a.phaseDate && b.encounterMethod === a.encounterMethod && b.title === a.title);
    if (matching?.length === 1 && comparable.length === 1 &&
        !(parsed.unresolvedPhases || []).some(row => row.method === a.encounterMethod)) {
      superseded.add(a.id);
      return false;
    }
    return true;
  });
  const phaseChanges = superseded.size ? { ...next, supersededPhaseIds: [...superseded] } : next;
  if (!carried.length) return phaseChanges;
  const ids = new Set(carried.map(a => a.id));
  const restored = (previous.encounters || []).filter(e => ids.has(e.activityId));
  const keys = new Set(restored.map(e => e.identityKey));
  const pokemon = new Map((previous.pokemon || []).filter(p => keys.has(p.key)).map(p => [p.key, p]));
  (next.pokemon || []).forEach(p => pokemon.set(p.key, p));
  const methods = new Set(carried.map(a => a.encounterMethod));
  const encounters = (next.encounters || []).filter(e => e.activityId !== "main" || !methods.has(e.method));
  return { ...phaseChanges, activities: [...fresh.values(), ...carried], pokemon: [...pokemon.values()], encounters: [...encounters, ...restored] };
}

async function main() {
  const events = await appEvents();
  let curatedById = new Map();
  try {
    const records = JSON.parse(await readFile("public/data.json","utf8")).events || [];
    curatedById = new Map(records.filter(record=>record&&typeof record.id==="string")
      .map(record=>[record.id,record]));
  } catch { /* API-only deployments still reconcile their own activity schedules */ }
  const { found, status } = await discover();
  // every event's own source link is read too, so a linked write-up is never missed by discovery
  for (const e of events) if (e.link && sourceFor(e.link) && !found.some(f => f.url === e.link.replace(/\/?$/, "/"))) found.push({ source: sourceFor(e.link).id, url: e.link.replace(/\/?$/, "/"), title: e.t });
  // Curated watch pages are owner-selected and must be read before the capped feed results.
  let watchPages = [];
  try {
    watchPages = JSON.parse(await readFile("data/watch-pages.json", "utf8")).pages || [];
    for (const w of watchPages) {
      const u = String(w.url || "").replace(/\/?$/, "/"), s = sourceFor(u);
      if (s && !found.some(f => normUrl(f.url) === normUrl(u))) found.push({ source: s.id, url: u, title: w.note || "" });
    }
  } catch { /* no watch list */ }
  found.splice(0, found.length, ...prioritizeWatchedPages(found, watchPages.map(w => w.url)));
  const pages = [], errors = [], redirects = new Map(); // normUrl(asked) -> normUrl(served)
  for (const f of found.slice(0, MAX_PAGES * 2)) {
    if (pages.length >= MAX_PAGES) break;
    try {
      const { html, url: servedUrl } = await getPage(f.url);
      // A page that redirects is read as the page it lands on (its real address and detail ID), once.
      const served = servedUrl.replace(/[?#].*$/, "").replace(/\/?$/, "/");
      if (normUrl(served) !== normUrl(f.url)) {
        // An event page that now lands on a list or home page is gone, not moved: never read the list as the event.
        if (redirectedToListing(f, served)) continue;
        redirects.set(normUrl(f.url), normUrl(served));
        if (pages.some(p => normUrl(p.url) === normUrl(served))) continue;
        f.url = served;
      }
      const title = pageTitle(html) || f.title, fields = extractFields(html); if (fields.goPassParseError) errors.push(f.url + ": GO Pass parser: " + fields.goPassParseError);
      const lines = htmlToLines(html);
      if (hasContent(fields) || lines.length) pages.push({ ...f, title, fields, lines, html });
      await new Promise(r => setTimeout(r, 400));
    } catch (e) { errors.push(f.url + ": " + e.message); }
  }
  // A network outage must never replace the last good catalogue with an empty import.
  if (!pages.length) throw new Error('Importer read no source pages; keeping the last published event snapshots');
  let dex=[];try{dex=JSON.parse(await readFile('public/dex.json','utf8'));}catch{/* exact unknown identities remain prose */}
  let artNames=[];try{artNames=Object.keys(JSON.parse(await readFile('public/art/index.json','utf8'))).map(url=>new URL(url,'https://app.invalid').searchParams.get('n')).filter(Boolean);}catch{/* optional asset aliases */}
  let costumeNames=[];try{const data=JSON.parse(await readFile('public/data.json','utf8'));const costumeDB=JSON.parse(await readFile('public/costumes.json','utf8'));eventAdapter.configureSpecies(dex);costumeNames=eventAdapter.costumeDescriptors(data,costumeDB);}catch{/* no inferred costumes */}
  let formData={f:[]};try{formData=JSON.parse(await readFile('public/forms.json','utf8'));}catch{/* undeclared forms remain source prose */}
  let costumeCodes=new Map();try{costumeCodes=costumeCodesFromManifest(JSON.parse(await readFile('public/artwork-manifest.json','utf8')));}catch{/* coded icons need a "wearing" alt */}
  const rewardOptions=researchOptions({dex,names:artNames,costumes:costumeNames,forms:formData});
  for(const page of pages)page.fields=extractFields(page.html,rewardOptions);
  // Staging only: count additional verified-source claims for importer QA.
  // Do not merge these preliminary facets into published event-details data.
  // Exact source-facet auditing happens after generated world-event identities are resolved.
  const byEvent = new Map(), unmatched = [];
  for (const p of pages) {
    const hit = pickEvent(p, events);
    if (!hit) { unmatched.push({ source: p.source, title: p.title, url: p.url }); continue; }
    const arr = byEvent.get(hit.event.id) || { event: hit.event, results: [] };
    const s = SOURCES.find(x => x.id === p.source);
    p.fields.eventEncounters=extractEncounters(p.html,{dex,names:rewardOptions.pokemonNames,costumes:costumeNames,costumeCodes,span:{start:hit.event.start,end:hit.event.end,timeZone:hit.event.timeZone},sourceUrl:p.url,featuredMethod:/\bcommunity day\b/i.test(hit.event.t)?'wild':/\bmax battle day\b/i.test(hit.event.t)?'max':null});
    arr.results.push({ image:posterFromHtml(p.html,p.url), source: { id: s.id, name: s.name, trust: s.trust, url: p.url }, fields: p.fields });
    byEvent.set(hit.event.id, arr);
  }
  // Events the live feed does not list: regional, in-person, exclusive and new announcements
  const entries = [], splitUrls = new Set(); // splitUrls: pages that now give several entries
  for (const u of unmatched) { const pg = pages.find(p => p.url === u.url); if (!pg) continue; const found = entriesFromPage(pg); if (found.length > 1) splitUrls.add(normUrl(pg.url)); entries.push(...found); }
  // Official pages that exist only in another language (Japan, Korea, Taiwan): in-person events the English lists never show.
  let intlStatus = {};
  try {
    let knownWorld = []; try { knownWorld = JSON.parse(await readFile(WORLD_OUT, "utf8")).events || []; } catch { /* first run */ }
    const knownUrls = new Set(knownWorld.flatMap(w => (w.sources || []).map(x => String(x.url || "").replace(/\/?$/, "/"))));
    let watched = []; try { watched = (JSON.parse(await readFile("data/watch-pages.json", "utf8")).pages || []).map(w => w.url).filter(u => INTL_PATTERN.test(String(u).replace(/\/?$/, "/"))); } catch { /* none */ }
    const intl = await discoverIntl(get, watched); intlStatus = intl.status;
    const splitArticles = new Set([...splitUrls].map(sharedArticleKey));
    for (const f of intl.found.slice(0, 40)) {
      if (splitArticles.has(sharedArticleKey(f.url))) continue; // do not recreate a country-only locale alias of split city events
      if (knownUrls.has(f.url)) continue; // already in the app (read before, or added by hand): never a second entry
      try { const html = await get(f.url); const e = entryFromIntlPage({ ...f, title: pageTitle(html) || f.title, lines: htmlToLines(html) }); if (e) entries.push(e); await new Promise(r => setTimeout(r, 400)); } catch (err) { errors.push(f.url + ": " + err.message); }
    }
  } catch (e) { errors.push("intl: " + e.message); }
  let serebiiLeft = [];
  try { const sh = await get(SEREBII); entries.push(...serebiiEvents(sh)); serebiiLeft = serebiiSkipped(sh); } catch (e) { errors.push("serebii: " + e.message); }
  try { const seed = JSON.parse(await readFile("public/regional-events.json", "utf8")); entries.push(...regionalSeedEntries(seed)); } catch { /* no seed */ }
  const today = new Date().toISOString().slice(0, 10), cutoff = new Date(Date.now() - 14 * 864e5).toISOString().slice(0, 10);
  let oldWorld = []; try { oldWorld = JSON.parse(await readFile(WORLD_OUT, "utf8")).events || []; } catch { /* first run */ }
  let watchUrls = new Set(); try { watchUrls = new Set((JSON.parse(await readFile("data/watch-pages.json", "utf8")).pages || []).map(w => normUrl(w.url))); } catch { /* no watch list */ }
  let world = currentWorld(mergeWorld(entries, SOURCE_NAMES), oldWorld, cutoff);
  const stopRulings = sameWriteupRulings(world.filter(w => (w.sources || []).length === 1));
  // Detect split destinations from this run before retaining only explicitly watched prior sources.
  world = preserveWorldSources(world, oldWorld, { watchUrls, today });
  for (const o of oldWorld) if (!world.some(w => w.id === o.id) && keepOldWorld(o, { cutoff, today, watchUrls, splitUrls })) world.push(o); // keep what a source stopped listing, for a while (until its end date when its official page is on the watch list)
  let rules = null; try { rules = JSON.parse(await readFile("data/event-aliases.json", "utf8")); } catch { /* no rulings yet */ }
  rules = { ...(rules || {}), different: [...((rules || {}).different || []), ...stopRulings] };
  // News kept from earlier runs (ticketing, app or gameplay notices) is not an event either, and a world entry whose
  // only pages are a curated event's own detail pages ("Raid Day December" = Clone Special Raid Day) is that event.
  world = world.filter(w => !isWorldNews(w) && !ownedByCurated(w, events));
  const collapsed = collapseWorld(world, rules); world = collapsed.events.map(normaliseLegacyStatuses); // one event, one entry, however many sources or old ids; migrate retained legacy labels
  if (collapsed.merged.length) console.log("Joined duplicate events: " + collapsed.merged.map(m => m.dropped + " into " + m.kept).join("; "));
  // Short, readable names: headline-style titles from official news are tidied; data/name-overrides.json ({ id: name }) always wins.
  let nameFixes = {}; try { nameFixes = JSON.parse(await readFile("data/name-overrides.json", "utf8")).names || {}; } catch { /* none */ }
  world = world.map(w => ({ ...w, name: nameFixes[w.id] || ((w.sources || []).some(x => x.id === "official") && !(w.sources || []).some(x => x.auto) ? tidyName(w.name) : w.name) }));
  world = world.map(w => ({ ...w, seen: w.seen && !entries.some(e => e.name === w.name) ? w.seen : today })).sort((a, b) => String(a.start || "9").localeCompare(String(b.start || "9")));
  // A source can belong to an independently discovered in-person world event
  // not present in the curated/API feed. Join only its explicit LeekDuck URL
  // and keep all ticket/move/research claims staging-only until publication QA.
  const sourceFacetStaging = collectCanonicalSourceFacetAudit(
    pages,events.concat(worldSourceFacetCandidates(world,events))
  ).report;
  // Pages read into an event this run. Before keeping an entry whose pages were not read, ask whether its page now
  // redirects (Leek Duck's "Max Battle Day" placeholder became the Gigantamax Inteleon page): then it is that event.
  const claimedUrls = new Set([...byEvent.values()].flatMap(group => group.results.map(result => normUrl(result.source.url))));
  let old = {}; try { old = JSON.parse(await readFile(OUT, "utf8")).events || {}; } catch { /* first run */ }
  const recentDetail = v => Date.now() - Date.parse(v.updated || 0) < 45 * 864e5;
  const unread = new Map();
  const consider = sources => { for (const source of sources || []) {
    const url = String(source.url || ""), key = normUrl(url);
    // Only per-event pages (Leek Duck /events/<slug>/, Hub /post/event/<slug>/) fold into another event's page.
    if (/^https:\/\//.test(url) && pageDetailId({ source: sourceFor(url)?.id, url }) && !claimedUrls.has(key) && !redirects.has(key)) unread.set(key, url);
  } };
  // Ordered: world entries that have not ended, then detail entries most recently refreshed first (an entry last
  // read weeks ago is usually a finished event whose page is gone). probeRedirects checks a rotating window of them.
  for (const w of world) if (String(w.end || w.start || "9999") >= today) consider(w.sources);
  for (const [id, v] of Object.entries(old).sort(([, a], [, b]) => String(b.updated || "").localeCompare(String(a.updated || ""))))
    if (!byEvent.has(id) && recentDetail(v) && !absorbedRecord(v, id, { claimedUrls, redirects })) consider(v.sources);
  const probe = await probeRedirects(unread, redirects, { getPage });
  if (probe.skipped) console.log(`Redirect checks: ${probe.checked} done, ${probe.skipped} left for later runs (hourly window and time budget).`);
  const redirectedWorld = world.filter(w => redirectedInto(w, { claimedUrls, redirects }));
  if (redirectedWorld.length) console.log("Dropped world entries whose page now redirects to a read event: " + redirectedWorld.map(w => w.id).join(", "));
  world = world.filter(w => !redirectedWorld.includes(w));
  const worldSnapshotUpdated = new Date().toISOString();
  await writeFile(WORLD_OUT, JSON.stringify({ updated: worldSnapshotUpdated, events: world }, null, 1) + "\n");
  const now = new Date().toISOString(), out = {}, researchRetention = [];
  // Page-level promotional artwork index: every official / Leek Duck page's own og:image, with its page URL and retrieval date.
  // The catalogue joins it to any event that lists the page as its own source (never to hub round-ups).
  if (ARTWORK_OUT) {
    let previousIndex = {}; try { previousIndex = JSON.parse(await readFile(ARTWORK_OUT, "utf8")).pages || {}; } catch { /* first run */ }
    const index = pageArtworkIndex(pages, previousIndex, now);
    await writeFile(ARTWORK_OUT, JSON.stringify({ updated: now, pages: index }, null, 1) + "\n");
  }
  for (const [id, { event, results }] of byEvent) {
    const activitySchedule = sourceBackedActivitiesFor(id, event, curatedById);
    const parsed = reconcileActivityEncounters(mergeEncounters(results), activitySchedule,
      {dex,names:rewardOptions.pokemonNames,costumes:costumeNames,costumeCodes});
    const { unresolvedPhases, ...retainedPhases } = retainSourcePhases(old[id], parsed, event, results);
    const merged = { ...mergeSources(results), ...retainedPhases };
    const selected = selectArtwork(event, results, { retrievedAt: now });
    // A temporary source outage must not erase previously verified art for the same event.
    const previous = old[id];
    const sameEvent = previous && previous.name === event.t;
    const retained = !selected.image && sameEvent && previous.imageProvenance && previous.image
      ? selectArtwork(event, [{ image: previous.image, source: { id: previous.imageProvenance.source === 'Pokémon GO (official)' ? 'official' : previous.imageProvenance.source === 'Leek Duck' ? 'leekduck' : 'other', name: previous.imageProvenance.source, url: previous.imageProvenance.sourceUrl } }], { retrievedAt: previous.imageProvenance.retrievedAt }) : null;
    const image = selected.image || (retained && retained.image) || null;
    const imageProvenance = selected.imageProvenance || (retained && retained.image ? previous.imageProvenance : null);
    const researchTasks = (merged.researchTasks || []).map(task => ({
      ...task, eventId: id, eventName: event.t,
      eventWindow: { start: event.start || null, end: event.end || null },
      checkedAt: now.slice(0, 10)
    }));
    out[id] = { name: event.t, image, imageProvenance, updated: now, sources: results.map(r => r.source), ...merged, researchTasks };
  }
  // Unmatched source articles are first-class announcements, not just diagnostics.
  for(const page of pages){
    if([...byEvent.values()].some(group=>group.results.some(result=>result.source.url===page.url)))continue;
    const announcement=announcementFromPage(page,{dex,names:rewardOptions.pokemonNames,costumes:costumeNames,costumeCodes});if(!announcement)continue;
    const split=entriesFromPage(page),represented=split.length>0;
    const {native,...metadata}=announcement.internalValidation;
    const selectedArt=selectArtwork({t:announcement.title,start:announcement.schedule?.start,end:announcement.schedule?.end,link:page.url,place:announcement.location},[{image:announcement.image,source:announcement.sources[0]}],{retrievedAt:now});
    announcement.image=selectedArt.image;
    out[announcement.eventId]={name:announcement.title,researchTasks:(page.fields.researchTasks||[]).map(task=>({...task,eventId:announcement.eventId,eventName:announcement.title,eventWindow:{start:announcement.schedule?.start||null,end:announcement.schedule?.end||null},checkedAt:now.slice(0,10)})),updated:now,sources:announcement.sources,image:selectedArt.image,imageProvenance:selectedArt.imageProvenance,fields:Object.fromEntries(Object.entries(page.fields||{}).filter(([,v])=>Array.isArray(v)).map(([k,v])=>[k,v.map(text=>typeof text==='string'?{text,sources:[page.source],status:page.source==='official'?'official':'single'}:text)])),
      ...(represented?{}:{normalizedEvent:announcement}),
      ...(split.length<=1?{pokemon:announcement.pokemon,encounters:announcement.encounters,activities:announcement.activities||[]}:{}),
      internalValidation:metadata};
  }
  // Reconcile explicitly sourced, curated activity schedules into the imported
  // detail contract. Importer extraction can omit schedule prose when a feed
  // changes its headings; the validated curated schedule remains authoritative.
  try {
    const curated = JSON.parse(await readFile("public/data.json", "utf8")).events || [];
    for (const event of curated) {
      const detail = out[event.id];
      if (!detail || !Array.isArray(event.activities)) continue;
      const hours = event.activities.filter(a =>
        (a.kind === "raid-hour" || a.kind === "max-battle-hour") &&
        a.schedule?.timeBasis === "player-local" &&
        /^https:\/\//.test(a.sourceUrl || "") &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(a.schedule.start || "") &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(a.schedule.end || "")
      );
      if (!hours.length) continue;
      const first = hours[0].schedule;
      if (!hours.every(a => a.schedule.start.slice(11) === first.start.slice(11) &&
                               a.schedule.end.slice(11) === first.end.slice(11))) continue;
      const format = time => { const h = +time.slice(11,13), m = time.slice(14,16); return (h % 12 || 12) + (m === "00" ? "" : ":" + m) + (h >= 12 ? "pm" : "am"); };
      const title = hours.some(a => a.kind === "raid-hour") && hours.some(a => a.kind === "max-battle-hour")
        ? "Daily Raid Hour and Max Battle Hour" : hours[0].kind === "raid-hour" ? "Daily Raid Hour" : "Daily Max Battle Hour";
      const fullText = title + ": " + format(first.start) + " to " + format(first.end) + " local time; " +
        hours.map(a => a.schedule.start.slice(0,10) + " " + a.title).join("; ");
      // The Overview source-highlights widget intentionally caps rows at 240
      // characters. Keep its summary concise; full per-day activities remain
      // available in the structured schedule preview.
      const text = fullText.length <= 240 ? fullText :
        title + ": " + format(first.start) + " to " + format(first.end) + " local time, " +
        hours[0].schedule.start.slice(0,10) + " to " + hours[hours.length-1].schedule.start.slice(0,10) + ".";
      detail.fields ||= {};
      detail.fields.dates ||= [];
      if (!detail.fields.dates.some(row => row.text === text)) detail.fields.dates.push({
        text, sources: [...new Set(hours.map(a => a.sourceUrl))], status: "verified"
      });
    }
  } catch (error) { console.warn("Curated activity reconciliation skipped:", error.message); }
  preserveGoPassRows(out, old, byEvent);
  preserveUnfetchedResearchTasks(out, old, byEvent, { now, report: researchRetention });
  preserveEndedSourceData(out, old, byEvent, { now });
  // A feed-derived twin record (leekduck:<slug>) whose every source page is now read into the curated record is a duplicate: keeping it would show every task and Pokémon twice.
  let sameRulings = []; try { sameRulings = JSON.parse(await readFile("data/event-aliases.json", "utf8")).same || []; } catch { /* no rulings */ }
  const twinOfCurated = id => sameRulings.some(pair => Array.isArray(pair) && pair.includes(id) && pair.some(other => other !== id && out[other] && byEvent.has(other)));
  for (const [id, v] of Object.entries(old)) if (!out[id] && !absorbedRecord(v, id, { claimedUrls, redirects, twinOfCurated }) && recentDetail(v)) out[id] = normaliseLegacyStatuses(v); // keep recent entries a source stopped listing, with current terminology
  try { applyLineCorrections(out, JSON.parse(await readFile("data/line-corrections.json", "utf8")).lines); } catch { /* optional */ }
  for (const detail of Object.values(out)) refineDetail(detail, { today: now.slice(0, 10) }); // names, cancelled, news, written dates
  await mkdir("data", { recursive: true });
  await writeFile(OUT, JSON.stringify({ updated: now, events: out }, null, 1) + "\n");
  const occurrenceReview = OUT === "public/event-details.json" && WORLD_OUT === "public/world-events.json"
    ? (await catalogue.publish(undefined, { redirects: Object.fromEntries(redirects) })).warnings
    : [];
  let undividedPhases = [];
  try {
    let rotationEventIds = new Set(); try { rotationEventIds = new Set((JSON.parse(await readFile("public/event-encounter-rotations.json", "utf8")).entries || []).flatMap(e => e.eventIds || [])); } catch { /* none */ }
    undividedPhases = undividedPhaseEvents({ byEvent, out, curatedById, rotationEventIds, today: now.slice(0, 10) });
  } catch (error) { console.warn("Multi-day phase check skipped:", error.message); }
  const gaps = Object.entries(out).flatMap(([id, v]) => (v.gaps || []).map(g => ({ event: v.name, ...g })));
  try { await writeFile("data/importer-lines.json", JSON.stringify(pages.filter(p => /go-pass|pass/i.test(p.url)).map(p => ({ url: p.url, lines: p.lines.slice(0, 260) })), null, 1) + "\n"); } catch { /* debug only */ }
  const artworkCoverage = { selected: Object.values(out).filter(v => !!v.image && !!v.imageProvenance).length, missing: Object.values(out).filter(v => !v.image).length, legacyUnattributed: Object.values(out).filter(v => !!v.image && !v.imageProvenance).length, bySource: {} };
  for (const v of Object.values(out)) if (v.image && v.imageProvenance) { const source = v.imageProvenance.source || "Unknown"; artworkCoverage.bySource[source] = (artworkCoverage.bySource[source] || 0) + 1; }
  artworkCoverage.missingEvents = Object.entries(out).filter(([, v]) => !v.image).map(([id, v]) => ({ id, name: v.name, sources: (v.sources || []).map(s => s.url).filter(Boolean).slice(0, 2) })).slice(0, 100);
  await writeFile(REPORT, JSON.stringify({ runAt: now, artworkCoverage, sources: status, pagesRead: pages.length, events: Object.keys(out).length, worldEvents: world.length, worldSnapshotUpdated, worldIds: world.map(w => w.id), worldUndated: world.filter(w => !w.start).map(w => w.name), researchRetention, unmatchedPages: unmatched.slice(0, 40), intl: intlStatus, serebiiSkipped: serebiiLeft.slice(0, 30), gaps: gaps.slice(0, 80), errors: errors.slice(0, 20), undividedPhases, occurrenceReview, sourceFacetStaging }, null, 1) + "\n");
  console.log(`Read ${pages.length} pages for ${byEvent.size} events; ${unmatched.length} pages matched no event; ${errors.length} errors.`);
}
if (import.meta.url === "file://" + process.argv[1]) main().catch(failRun);
