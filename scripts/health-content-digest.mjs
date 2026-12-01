// Only confirmed, dated live/upcoming occurrences contribute to the daily review.
const stamp = v => Date.parse(v || "");
const clean = v => typeof v === "string" ? v.replace(/\/+$/, "") : "";
const date = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/.test(v) && Number.isFinite(Date.parse(v)) ? v : null;
const urls = row => [row.sourceUrl, ...(row.sources || []).map(s => s?.url)].map(clean).filter(Boolean);
const localMinute = now => new Intl.DateTimeFormat("sv-SE", {timeZone:"Australia/Melbourne",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(now)).replace(" ","T");
function window(row, kind, now) {
  if (/cancelled|canceled|withdrawn/i.test(String(row.status || ""))) return false;
  const start = date(kind === "curated" ? row.s : row.start);
  const end = date(kind === "curated" ? row.e : row.end);
  if (!start || (end && end < start)) return false;
  // Curated player-local entries use Melbourne. Date-only world entries
  // are kept through the last possible local day (UTC-12).
  const local = kind === "curated" ? localMinute(now) : new Date(now-12*3600000).toISOString().slice(0,10);
  if (!end) return kind === "world" && row.ongoing === true;
  return end.length === 10 ? end >= local.slice(0,10) : end >= local;
}
export function contentSummary(report, details, artwork, curated, world, now = Date.now(), scheduleAudit = null) {
  const rawWorldStamp = report?.worldSnapshotUpdated;
  if (rawWorldStamp != null &&
      (scheduleAudit?.worldSnapshotUpdated !== rawWorldStamp ||
       scheduleAudit.publishedWorldUpdated !== world?.updated ||
       !Number.isFinite(stamp(world?.updated)) ||
       stamp(world.updated) < stamp(rawWorldStamp))) return null;
  const times = [report?.runAt, details?.updated, artwork?.updated, rawWorldStamp ?? world?.updated].map(stamp);
  if (!times.every(Number.isFinite) || Math.max(...times)-Math.min(...times)>120000 ||
      now-times[0]>4*3600000 || times[0]>now+60000 ||
      !Array.isArray(report?.errors) || !Array.isArray(report?.artworkCoverage?.missingEvents) ||
      !details?.events || !artwork?.pages || !Array.isArray(curated?.events) || !Array.isArray(world?.events)) return null;
  const schedule = [
    ...curated.events.map(row=>({row,kind:"curated"})),
    ...world.events.map(row=>({row,kind:"world"}))
  ];
  const active = (id,event) => {
    const exact = schedule.filter(x=>x.row.id===id);
    const source = new Set(urls(event));
    const matches = exact.length ? exact : schedule.filter(x=>urls(x.row).some(u=>source.has(u)));
    // Ambiguous source aliases, undated events and ended occurrences are not actionable.
    return matches.length===1 && window(matches[0].row,matches[0].kind,now);
  };
  const events = Object.entries(details.events).filter(([id,event])=>event && active(id,event));
  const activeById = new Map(events);
  const errors = new Set();
  for (const error of report.errors) {
    if (typeof error !== "string") continue;
    const prefix = /^(https:\/\/[^\s]+?):\s/.exec(error)?.[1];
    if (!prefix) continue;
    // Exact source-page association to one occurrence. Shared roundup errors
    // are not confidently attributable, and never become individual alerts.
    const matched = Object.entries(details.events).filter(([,e])=>e && urls(e).includes(clean(prefix)));
    if (matched.length===1 && activeById.has(matched[0][0])) errors.add(error);
  }
  const candidates = new Set();
  for (const row of report.artworkCoverage.missingEvents) {
    const event = activeById.get(row?.id);
    if (!event || event.image || !Array.isArray(event.sources)) continue;
    if (event.sources.some(s=>{
      const url=s?.url;
      if (typeof url!=="string" || !Object.hasOwn(artwork.pages,url)) return false;
      const p=artwork.pages[url];
      return p?.sourceUrl===url && typeof p.image==="string" && /^https:\/\//.test(p.image) &&
        Math.abs(stamp(p.retrievedAt)-times[0])<=120000;
    })) candidates.add(row.id);
  }
  // Count-only summary: no raw source text, URLs, or historical data in Telegram.
  return {parserErrors:errors.size,bannerReview:candidates.size};
}
