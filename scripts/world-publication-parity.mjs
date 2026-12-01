// Final publication identity contract for the three world-event pipeline stages.
import assert from "node:assert/strict";
const ts = v => Date.parse(v || "");
const id = v => typeof v === "string" && v.trim().length > 0;
const day = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(ts(v));
function uniqueIds(values, label) {
  assert.ok(Array.isArray(values), label + " must be an array");
  const result = new Set();
  for (const v of values) { assert.ok(id(v), label + " invalid id"); assert.ok(!result.has(v), label + " duplicate id " + v); result.add(v); }
  return result;
}
const sourceUrl = e => typeof e?.url === "string" && /^https:\/\/leekduck\.com\/events\/[a-z0-9_-]+\/?$/i.test(e.url);
export function verifyWorldPublication(world, importer, duplicate, schedule, { strict = false } = {}) {
  assert.ok(Array.isArray(world?.events), "published world events array required");
  const published = uniqueIds(world.events.map(e=>e.id), "published world");
  const byId = new Map(world.events.map(e=>[e.id,e]));
  for(const event of world.events) {
    assert.ok(id(event.name), "world event missing name: " + event.id);
    assert.ok(Array.isArray(event.sources) && event.sources.length, "world event missing source: " + event.id);
  }
  const times = [world.updated, importer?.runAt, duplicate?.updated, schedule?.checked].map(ts);
  assert.ok(times.every(Number.isFinite), "world pipeline timestamps must be parseable");
  const [worldAt,reportAt,dedupAt,scheduleAt]=times;
  const rawStamp = importer?.worldSnapshotUpdated;
  const rawAt = ts(rawStamp);
  const tagged = Number.isFinite(rawAt) && duplicate?.worldSnapshotUpdated === rawStamp && duplicate.applied === true &&
    schedule?.worldSnapshotUpdated === rawStamp && schedule.publishedWorldUpdated === world.updated &&
    rawAt <= reportAt && reportAt <= dedupAt && dedupAt <= scheduleAt &&
    (world.updated === rawStamp || (worldAt >= dedupAt && worldAt <= scheduleAt));
  if (strict) assert.ok(tagged, "final publication requires all applied stages from the exact same world snapshot");
  const legacy = !importer?.worldSnapshotUpdated && !duplicate?.worldSnapshotUpdated && !schedule?.worldSnapshotUpdated &&
    dedupAt >= reportAt && dedupAt - reportAt <= 120000 &&
    scheduleAt >= dedupAt && scheduleAt - reportAt <= 120000 &&
    (Math.abs(worldAt - reportAt) <= 120000 || (worldAt >= dedupAt && worldAt <= scheduleAt));
  if (!tagged && !legacy) return {status:"different-cycle"};
  assert.ok(Number.isSafeInteger(importer.worldEvents) && importer.worldEvents>=0,"invalid raw count");
  assert.ok(Array.isArray(duplicate.joinedThisRun),"duplicate join ledger required");
  assert.ok(Array.isArray(schedule.added),"schedule additions ledger required");
  const dropped=new Set();
  for (const pair of duplicate.joinedThisRun) {
    assert.ok(id(pair.kept)&&id(pair.dropped)&&pair.kept!==pair.dropped,"invalid duplicate join");
    assert.ok(!dropped.has(pair.dropped),"duplicate dropped id "+pair.dropped);
    dropped.add(pair.dropped);
    assert.ok(published.has(pair.kept),"chosen canonical world event disappeared: "+pair.kept);
    assert.ok(!published.has(pair.dropped),"superseded world event still published: "+pair.dropped);
    assert.ok(byId.get(pair.kept).sources.length,"merged event lost its sources");
  }
  const added=uniqueIds(schedule.added.map(e=>e.id),"schedule additions");
  if (tagged && !added.size) assert.equal(world.updated, rawStamp, "unexpected world timestamp change without a schedule addition");
  for(const event of schedule.added) {
    assert.ok(!dropped.has(event.id),"schedule addition resurrects dropped identity");
    assert.ok(published.has(event.id),"schedule addition missing from publication");
    assert.ok(day(event.start)&&day(event.end)&&event.start<=event.end,"invalid schedule addition dates");
    const row=byId.get(event.id);
    assert.equal(row.start,event.start,"schedule addition start differs");
    assert.equal(row.end,event.end,"schedule addition end differs");
    assert.ok(Array.isArray(event.sources)&&event.sources.some(s=>sourceUrl(s)&&row.sources.some(x=>x.url===s.url)),"schedule addition lacks matching Leek Duck source");
  }
  assert.equal(importer.worldEvents-dropped.size+added.size,published.size,"unexplained world publication count");
  if (strict || tagged) {
    const raw=uniqueIds(importer.worldIds,"imported world");
    assert.equal(raw.size,importer.worldEvents,"raw world ID count mismatch");
    for (const pair of duplicate.joinedThisRun) assert.ok(raw.has(pair.kept)&&raw.has(pair.dropped),"duplicate join not in source snapshot");
    for (const v of added) assert.ok(!raw.has(v),"schedule addition already existed in raw snapshot");
    const expected=new Set([...raw].filter(v=>!dropped.has(v)).concat([...added]));
    assert.deepEqual([...published].sort(),[...expected].sort(),"unexplained missing or extra published world identity");
  }
  return {status:"verified",raw:importer.worldEvents,joined:dropped.size,added:added.size,published:published.size};
}
