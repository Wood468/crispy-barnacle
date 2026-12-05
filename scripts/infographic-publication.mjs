import { createHash } from 'node:crypto';
import { publicInfographicCaption as publicCaption } from '../src/infographic-privacy.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const discordId = /^discord:\d+$/;
const isRestricted = candidate => ['private', 'private-only', 'denied'].includes(candidate?.publicationRights);
export const publicReviewId = id => discordId.test(id) ? 'ig:' + hash(id) : id;
export const mediaDigest = path => hash(path);

// The registry entry records positive, reviewed permission and verified
// creator credit. An owner attachment decision alone is not rights evidence.
export function canPublishInfographic(candidate) {
  if (!candidate) return false;
  const creator = publicCaption(candidate.creator);
  if (!creator || candidate.publicationRights !== 'public') return false;
  try {
    const evidence = new URL(candidate.publicationEvidence);
    return evidence.protocol === 'https:' && !evidence.username && !evidence.password &&
      !/(?:^|\.)discord(?:app)?\.(?:com|net)$/i.test(evidence.hostname);
  } catch {
    return false;
  }
}

// Expired event posters are outside the current release review. The registry
// and original approval rows stay intact even when a live projection is held.
export function holdUnverifiedMedia(info, registry, seasons, today, catalogue = []) {
  const byPath = new Map((registry.candidates || []).filter(row => row.stagedPath)
    .map(row => [row.stagedPath, row]));
  const historical = new Set();
  const held = new Set();
  const windows = new Map((seasons || []).map(season => [season.id,season.e]));
  for (const event of catalogue) {
    const end = event.schedule?.end || event.internalValidation?.legacyDates?.end;
    if (!end) continue;
    for (const id of [event.eventId,...(event.aliases || []),...(event.internalValidation?.detailRefs || [])]) {
      if (!windows.has(id) || windows.get(id) < end) windows.set(id,end);
    }
  }
  const monthStart = today.slice(0,7) + '-01';
  function inspect(container, end) {
    const expired = /^\d{4}-\d{2}-\d{2}/.test(end || '') && end.slice(0,10) < today;
    if (!Array.isArray(container.infographics)) return;
    container.infographics = container.infographics.filter(image => {
      const candidate = byPath.get(image.url);
      if (!candidate) return true;
      const captured = candidate.publishedAt || candidate.discoveredAt || '';
      if (!isRestricted(candidate) && (expired || (!end && captured && captured.slice(0,10) < monthStart))) {
        historical.add(image.url);
        return true;
      }
      if (canPublishInfographic(candidate)) return true;
      held.add(image.url);
      return false;
    });
  }
  for (const [id,entry] of Object.entries(info.events || {})) inspect(entry,entry.end || windows.get(id));
  for (const [id,season] of Object.entries(info.seasons || {})) inspect(season,windows.get(id));
  for (const guide of info.pokemonGuides || []) inspect(guide);
  for (const candidate of byPath.values()) {
    if (!canPublishInfographic(candidate) && !historical.has(candidate.stagedPath)) held.add(candidate.stagedPath);
  }
  return { paths: [...held].filter(path => !historical.has(path) || isRestricted(byPath.get(path))).map(mediaDigest).sort() };
}

export function projectReviewQueue(queue, registry) {
  const candidates = new Map((registry.candidates || []).flatMap(row =>
    [[row.id,row],[publicReviewId(row.id),row]]));
  return { ...queue, items:(queue.items || []).flatMap(row => {
    const candidate = candidates.get(row.id);
    if (!canPublishInfographic(candidate) || /(?:discord|telegram)-\d/i.test(row.image || '')) return [];
    return [{...row, id:publicReviewId(candidate.id), creator:publicCaption(candidate.creator),
      title:publicCaption(row.title), note:publicCaption(row.note), text:publicCaption(row.text),
      ...(Array.isArray(row.signals)?{signals:row.signals.map(publicCaption)}:{}),
      ...(row.replacementFor ? {replacementFor:publicReviewId(row.replacementFor)} : {})}];
  })};
}
