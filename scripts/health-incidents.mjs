// Public-repository-safe ledger: fixed incident key, timestamps and delivery phase only.
// No secrets, destinations, source text or diagnostic payloads are persisted.
const HOUR = 3600000;
const RETRY = HOUR;
const iso = n => new Date(n).toISOString();
const ms = s => Date.parse(s || "");
const elapsed = (s, now, delay) => !Number.isFinite(ms(s)) || now - ms(s) >= delay;
export const INCIDENT_KEY = "event-importer";
const allowedReasons = new Set(["importer-failed", "importer-stale", "live-data-stale", "live-data-mismatch", "unverified", "healthy"]);

// Persist the first unverified observation, independent of repeated local refreshes.
export function trackParity(previous, parity, now = Date.now()) {
  if (parity === "match" || parity === "stale") return { state: parity, since: null };
  const at = ms(previous);
  const since = Number.isFinite(at) && at <= now ? previous : iso(now);
  return { state: elapsed(since, now, 2 * HOUR) ? (parity === "mismatch" ? "mismatch" : "unavailable") : "unknown", since };
}

export function observeImporter(row, parity) {
  if (row?.lastRunFailed || row?.state === "failing") return { state: "bad", reason: "importer-failed" };
  if (row?.state === "stale") return { state: "bad", reason: "importer-stale" };
  if (parity === "stale") return { state: "bad", reason: "live-data-stale" };
  if (parity === "mismatch") return { state: "bad", reason: "live-data-mismatch" };
  if (parity === "unavailable") return { state: "bad", reason: "unverified" };
  if (row?.state === "fresh" && parity === "match") return { state: "good", reason: "healthy" };
  return { state: "unknown", reason: "unverified" };
}

export function incidentStep(previous, observation, now = Date.now()) {
  const valid = previous?.key === INCIDENT_KEY && Number.isFinite(ms(previous.firstSeen));
  const old = valid ? {
    key: INCIDENT_KEY, firstSeen: previous.firstSeen,
    lastBadAt: Number.isFinite(ms(previous.lastBadAt)) ? previous.lastBadAt : previous.firstSeen,
    firstAckAt: Number.isFinite(ms(previous.firstAckAt)) ? previous.firstAckAt : null,
    lastAckAt: Number.isFinite(ms(previous.lastAckAt)) ? previous.lastAckAt : null,
    lastAttemptAt: Number.isFinite(ms(previous.lastAttemptAt)) ? previous.lastAttemptAt : null,
    escalated: previous.escalated === true, recovering: previous.recovering === true,
    reason: allowedReasons.has(previous.reason) ? previous.reason : "unverified"
  } : null;
  if (observation.state === "unknown") return { incident: old, action: null };
  if (observation.state === "good") {
    if (!old || !old.lastAttemptAt) return { incident: null, action: null };
    const next = { ...old, recovering: true };
    return { incident: next, action: elapsed(next.lastAttemptAt, now, RETRY) ? "resolved" : null };
  }
  if (observation.state !== "bad") throw new Error("Unknown incident observation");
  const next = { ...(old || {
    key: INCIDENT_KEY, firstSeen: iso(now), firstAckAt: null, lastAckAt: null,
    lastAttemptAt: null, escalated: false
  }), lastBadAt: iso(now), recovering: false,
  reason: allowedReasons.has(observation.reason) ? observation.reason : "unverified" };
  let action = null;
  if (elapsed(next.lastAttemptAt, now, RETRY)) {
    if (!next.firstAckAt) action = "opened";
    else if (!next.escalated && elapsed(next.firstSeen, now, 2 * HOUR)) action = "escalated";
    else if (next.escalated && elapsed(next.lastAckAt, now, 6 * HOUR)) action = "reminder";
  }
  return { incident: next, action };
}

export function recordIncidentAttempt(incident, action, acknowledged, now = Date.now()) {
  if (!incident || !["opened", "escalated", "reminder", "resolved"].includes(action)) throw new Error("Invalid incident attempt");
  if (action === "resolved" && acknowledged === true) return null;
  const next = { ...incident, lastAttemptAt: iso(now) };
  if (acknowledged === true) {
    next.firstAckAt ||= iso(now);
    next.lastAckAt = iso(now);
    if (action === "escalated") next.escalated = true;
  }
  return next;
}

const reasons = {
  "importer-failed": "Latest event importer run failed.",
  "importer-stale": "Event importer has stopped updating.",
  "live-data-stale": "Published event data is too old.",
  "live-data-mismatch": "Production event data differs from the verified repository snapshot.",
  "unverified": "Event data could not be verified."
};
const melbourne = value => Number.isFinite(ms(value)) ? new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Melbourne", dateStyle: "medium", timeStyle: "short"
}).format(new Date(value)) : "Not verified";
export function incidentMessage(incident, action, lastGood) {
  const id = "GF-IMPORT-" + incident.firstSeen;
  if (action === "resolved") return "✅ RESOLVED — Event importer\nLatest import is healthy and live event data matches the repository.\nIncident: " + id;
  const heading = action === "opened" ? "🚨 CRITICAL" : action === "escalated" ? "🚨 ESCALATED" : "🚨 STILL UNRESOLVED";
  return heading + " — Event data\n" + (reasons[incident.reason] || reasons.unverified) +
    "\nImpact: Today and Event Details may be incomplete or outdated.\nLast successful import: " + melbourne(lastGood) +
    " (Melbourne)\nIncident: " + id + "\nhttps://github.com/Wood468/crispy-barnacle/actions";
}

export const melbourneDay = now => new Intl.DateTimeFormat("en-CA", {timeZone:"Australia/Melbourne",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(now));
export function routineHealthReminders(rows, digest, enabled, now = Date.now()) {
  if (!enabled || digest?.day !== melbourneDay(now)) return rows;
  // First failures and recovery notices are handled separately. Keep the
  // importer's System reminder during the Action Required cutover.
  return rows.filter(row => row.id === "event-importer.yml");
}

export function dailyHealthDigest(rows, previous, now = Date.now(), content = null) {
  const day = melbourneDay(now);
  if (previous?.day === day || !elapsed(previous?.attemptAt, now, RETRY)) return null;
  const bad = rows.filter(r => ["stale","failing","never"].includes(r.state));
  const lines = bad.slice(0, 12).map(r => "• " + r.name + ": " + r.state);
  if (bad.length > lines.length) lines.push("• " + (bad.length - lines.length) + " more");
  return { day, text: "ℹ️ GO Field Notes — daily system summary\n" + rows.length + " checks; " + bad.length + " need attention." +
    (lines.length ? "\n" + lines.join("\n") : "\nAll observed checks are fresh.") +
    (content === null ? "\nContent review unavailable or not current." : "\nLive/upcoming content: " + content.parserErrors + " source-linked parser errors; " + content.bannerReview + " source-banner candidates for review (not confirmed defects).") + "\nhttps://pogo.michaelpuff.com" };
}
export function recordDigestAttempt(previous, digest, acknowledged, now = Date.now()) {
  return { day: acknowledged === true ? digest.day : previous?.day || null, attemptAt: iso(now) };
}
