// Pure event matching and persistent review-state helpers.
const STOP_WORDS = new Set([
  "pokemon", "pokémon", "go", "the", "and", "for", "with", "from", "into",
  "this", "that", "your", "event", "events", "infographic", "infographics",
  "guide", "graphic", "updated", "update", "official", "community"
]);

function tokens(value) {
  return new Set(String(value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").split(/\s+/)
    .filter(token => token.length > 2 && !STOP_WORDS.has(token)));
}

const GENERIC = new Set(["super", "mega", "shadow", "raid", "raids", "battle", "battles", "day", "hour", "max", "bonus", "bonuses", "season"]);
const phrase = value => " " + [...tokens(value)].join(" ") + " ";

export function matchEvent(candidate, events = [], { dateFits } = {}) {
  const caption = phrase(candidate.title);
  const heading = phrase(candidate.heading);
  const ranked = [];
  for (const event of events) {
    const title = event.t || event.title || "";
    const words = [...tokens(title)];
    if (!event.id || !words.length) continue;
    const name = " " + words.join(" ") + " ";
    const inCaption = caption.includes(name), inHeading = heading.includes(name);
    const distinct = words.filter(word => !GENERIC.has(word));
    const shared = words.filter(word => heading.includes(" " + word + " "));
    const reordered = distinct.length >= 2 && shared.length === words.length;
    const dated = dateFits ? dateFits(event) : null;
    if (dated === false || (!inCaption && !inHeading && !reordered)) continue;
    if (!distinct.length && dated !== true) continue;
    const score = Math.min(1, (inCaption ? 0.91 : inHeading ? 0.85 : 0.78) + (dated ? 0.09 : 0));
    ranked.push({ eventId: event.id, eventTitle: title, score: Number(score.toFixed(3)),
      nameOverlap: words.length, matchedTerms: words, occurrenceDate: String(event.s || "").slice(0, 10) });
  }
  ranked.sort((a, b) => b.score - a.score);
  const best = ranked[0], second = ranked[1];
  if (!best || (second && best.score - second.score < 0.05)) return null;
  return { ...best, confidence: "high", alternatives: ranked.slice(0, 3),
    method: "event title, image heading and occurrence date", requiresHumanVerification: true };
}

export function normaliseUrl(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    url.hash = "";
    url.search = "";
    return url.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return "";
  }
}

export function mergeReviewState(previous, discoveries, events, now = new Date().toISOString()) {
  const state = previous && typeof previous === "object" ? previous : {};
  const candidates = Array.isArray(state.candidates) ? state.candidates.map(c => ({ ...c })) : [];
  const eventImages = state.eventImages && typeof state.eventImages === "object"
    ? JSON.parse(JSON.stringify(state.eventImages))
    : {};
  const byUrl = new Map(candidates.map(c => [normaliseUrl(c.url), c]));
  let changed = false;

  for (const raw of discoveries) {
    const candidate = { ...raw, eventMatch: matchEvent(raw, events) };
    const key = normaliseUrl(candidate.url);
    if (!key) continue;
    const existing = byUrl.get(key);
    if (existing) {
      for (const field of ["title", "imageUrl", "publishedAt", "eventMatch"]) {
        const next = candidate[field];
        if (next && JSON.stringify(existing[field]) !== JSON.stringify(next)) {
          existing[field] = next;
          changed = true;
        }
      }
      continue;
    }

    const eventId = candidate.eventMatch?.eventId;
    const slot = eventId ? (eventImages[eventId] || {}) : null;
    const predecessorId = slot?.approvedCandidateId || slot?.proposedCandidateId || null;
    candidate.discoveredAt = candidate.discoveredAt || now;
    candidate.reviewStatus = eventId
      ? (predecessorId ? "possible_update" : "needs_review")
      : "unmatched";
    candidate.supersedesCandidateId = predecessorId;
    candidate.reviewNote = eventId
      ? (predecessorId
          ? "New candidate for an event that already has an image candidate. Compare it before replacing anything."
          : "Potential event match. Verify the image contents and event details before approval.")
      : "No reliable event-title match. Review manually.";
    candidate.decision = "pending";
    candidates.push(candidate);
    byUrl.set(key, candidate);
    changed = true;

    if (eventId) {
      eventImages[eventId] = {
        ...slot,
        eventId,
        eventTitle: candidate.eventMatch.eventTitle,
        approvedCandidateId: slot?.approvedCandidateId || null,
        proposedCandidateId: candidate.id,
        lastCandidateAt: candidate.publishedAt || candidate.discoveredAt
      };
    }
  }

  candidates.sort((a, b) =>
    (Date.parse(b.publishedAt || b.discoveredAt || "") || 0) -
    (Date.parse(a.publishedAt || a.discoveredAt || "") || 0)
  );
  return {
    schemaVersion: 2,
    creator: "G47IX",
    sourceAccount: "Reddit u/g47onik",
    updatedAt: changed ? now : (state.updatedAt || now),
    policy: "Review registry only. Candidates are never published to the app automatically.",
    eventImages,
    candidates
  };
}
