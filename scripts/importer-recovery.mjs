// Recover allowlisted scheduled jobs from an extended gap in GitHub's schedule.
const HOUR = 36e5;
const ACTIVE = new Set(['queued', 'in_progress', 'requested', 'waiting', 'pending']);
const GITHUB = 'https://api.github.com/repos/';
const REPOSITORY = 'Wood468/crispy-barnacle';
const IMPORTER = { id: 'event-importer.yml', label: 'importer', cooldownHours: 2 };
const WATCHERS = [
  { id: 'store-watch.yml', label: 'store-watcher', cooldownHours: 2, inputs: { dry_run: 'false', rebaseline: 'false' } },
  { id: 'source-watch.yml', label: 'source-watcher', cooldownHours: 3 }
];

export function recoveryDecision(row, runs, now = Date.now()) {
  return decideRecovery(IMPORTER, row, runs, now);
}

function decideRecovery(job, row, runs, now) {
  if (row?.id !== job.id || row.state !== 'stale')
    return { dispatch: false, reason: 'not-stale' };
  if (!Array.isArray(runs)) return { dispatch: false, reason: 'run-history-unavailable' };
  if (runs.some(run => ACTIVE.has(run.status)))
    return { dispatch: false, reason: job.label + '-already-active' };
  // Cron can be delayed by GitHub. Even an unsuccessful recent attempt should
  // cool down before retrying, to avoid repeatedly triggering a broken job.
  if (runs.some(run => {
    const started = Date.parse(run.created_at || '');
    return Number.isFinite(started) && started <= now && now - started < job.cooldownHours * HOUR;
  })) return { dispatch: false, reason: 'recent-' + job.label + '-attempt' };
  return { dispatch: true, reason: 'stale-without-recent-attempt' };
}

async function recoverStaleJob(job, row, {
  repository = process.env.GITHUB_REPOSITORY,
  token = process.env.GITHUB_TOKEN,
  request = fetch,
  now = Date.now()
} = {}) {
  if (row?.id !== job.id || row.state !== 'stale')
    return { status: 'skipped', reason: 'not-stale' };
  // Fixed repository host, workflow filename and main branch. Never allow
  // arbitrary job names, URLs, user prompts or branch choices.
  if (repository !== REPOSITORY || !token)
    return { status: 'unavailable', reason: 'github-credentials-unavailable' };
  const base = GITHUB + repository + '/actions/workflows/' + job.id;
  const headers = {
    authorization: 'Bearer ' + token,
    accept: 'application/vnd.github+json',
    'content-type': 'application/json',
    'user-agent': 'go-field-notes-job-recovery'
  };
  const lookup = await request(base + '/runs?per_page=10', { headers, signal: AbortSignal.timeout(10000) });
  if (!lookup.ok) return { status: 'unavailable', reason: 'run-history-http-' + lookup.status };
  const history = await lookup.json();
  const decision = decideRecovery(job, row, history.workflow_runs, now);
  if (!decision.dispatch) return { status: 'skipped', reason: decision.reason };
  const sent = await request(base + '/dispatches', {
    method: 'POST', headers, signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ ref: 'main', ...(job.inputs ? { inputs: job.inputs } : {}) })
  });
  if (!sent.ok) return { status: 'unavailable', reason: 'dispatch-http-' + sent.status };
  return { status: 'dispatched', reason: decision.reason };
}

export function recoverStaleImporter(row, options) {
  return recoverStaleJob(IMPORTER, row, options);
}

export function recoverStaleWatchers(rows, options) {
  return Promise.all(WATCHERS.map(async job => {
    try {
      return { id: job.id, ...await recoverStaleJob(job, rows.find(row => row.id === job.id), options) };
    } catch {
      return { id: job.id, status: 'unavailable', reason: 'github-request-failed' };
    }
  }));
}
