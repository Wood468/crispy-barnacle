import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const WORKERS_BUILD_CHECK_NAME = "Workers Builds: go-field-notes";
export const DEFAULT_WORKERS_BUILD_TIMEOUT_MS = 15 * 60 * 1000;

function cloudflareBuildPath(item) {
  try {
    const url = new URL(item && item.details_url);
    if (url.protocol !== "https:" || url.hostname !== "dash.cloudflare.com") return null;
    return url.pathname.split("/").filter(Boolean);
  } catch {
    return null;
  }
}

function isProductionWorkersBuild(item) {
  const parts = cloudflareBuildPath(item);
  return !!parts && parts.length === 8 && parts[1] === "workers" && parts[2] === "services" &&
    parts[3] === "view" && parts[4] === "go-field-notes" && parts[5] === "production" &&
    parts[6] === "builds" && !!parts[7];
}

function isPreviewWorkersBuild(item) {
  const parts = cloudflareBuildPath(item);
  return !!parts && parts.length === 10 && parts[1] === "workers" && parts[2] === "services" &&
    parts[3] === "view" && parts[4] === "go-field-notes" && parts[5] === "production" &&
    parts[6] === "previews" && !!parts[7] && parts[8] === "builds" && !!parts[9];
}

export const PRODUCTION_URL = "https://pogo.michaelpuff.com";
export const CONTENT_MATCH_FILES = [["/sw.js", "public/sw.js"], ["/", "public/index.html"]];

const digest = bytes => createHash("sha256").update(bytes).digest("hex");

// Cloudflare sometimes reports only a preview-style check on the commit that was merged to main
// (the production build ran, but the check on the SHA keeps the branch preview URL). A preview
// check is never accepted as success. Instead we accept proof that production serves exactly the
// service worker and shell that this commit's public/ folder contains.
export async function productionServesCommit(options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const base = (options.productionUrl ?? PRODUCTION_URL).replace(/\/$/, "");
  const readLocal = options.readLocal ?? (path => readFileSync(resolve(path)));
  const mismatched = [];
  for (const [urlPath, localPath] of CONTENT_MATCH_FILES) {
    let live;
    try {
      const response = await fetchImpl(base + urlPath + (urlPath === "/" ? "" : "?gate=" + Date.now()), {
        headers: { "Cache-Control": "no-cache", "User-Agent": "go-field-notes-site-check" },
        signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) return { match: false, reason: urlPath + " returned HTTP " + response.status };
      live = digest(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      return { match: false, reason: urlPath + " request failed: " + (error && error.message || "network error") };
    }
    let local;
    try { local = digest(readLocal(localPath)); } catch { return { match: false, reason: localPath + " is not readable" }; }
    if (live !== local) mismatched.push(urlPath);
  }
  return mismatched.length
    ? { match: false, reason: "production " + mismatched.join(", ") + " differs from this commit" }
    : { match: true, reason: "production sw.js and index.html are byte-identical to this commit" };
}

const SKIP_CI_PATTERN = /\[skip ci\]/i;
const SHA_PATTERN = /^[0-9a-f]{7,40}$/;

// Only the subject line counts, so a normal commit that mentions [skip ci] in its body is not skipped.
export const isSkipCiMessage = message => SKIP_CI_PATTERN.test(String(message || "").split("\n", 1)[0]);

// Reads a commit message from the local checkout without a shell. Returns null when the commit is not
// available locally (shallow checkout) so the caller can fall back to the GitHub API.
export function localCommitMessage(sha, run = (cmd, args, opts) => execFileSync(cmd, args, opts)) {
  if (!SHA_PATTERN.test(String(sha || ""))) return null;
  try {
    return String(run("git", ["log", "-1", "--format=%B", sha], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return null;
  }
}
export const MAX_SKIP_CI_ANCESTORS = 30;

function githubHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "go-field-notes-site-check"
  };
}

// Cloudflare Workers Builds does not build "[skip ci]" commits, and bots push those to main
// often (job health, data refreshes). A manual run on such a HEAD would wait forever for a check
// run that never appears. In that case verify the newest first-parent ancestor that Cloudflare
// builds: one that already has a Workers Builds check run, or that is not a [skip ci] commit.
// Any other commit is returned unchanged, so normal push-triggered runs behave as before.
export async function resolveBuildSha(options = {}) {
  const repository = options.repository ?? process.env.GITHUB_REPOSITORY;
  const sha = options.sha ?? process.env.GITHUB_SHA;
  const token = options.token ?? process.env.GITHUB_TOKEN;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const maxAncestors = options.maxAncestors ?? MAX_SKIP_CI_ANCESTORS;
  const readMessage = options.readMessage ?? localCommitMessage;
  const sleep = options.sleep ?? (ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms)));
  const retryDelayMs = options.pollIntervalMs ?? 10 * 1000;
  const maxAttempts = options.maxAttempts ?? 5;
  if (!repository || !sha || !token) {
    throw new Error("GITHUB_REPOSITORY, GITHUB_SHA and GITHUB_TOKEN are required to verify the production build");
  }
  const parts = repository.split("/");
  if (parts.length !== 2 || parts.some(part => !part)) {
    throw new Error("GITHUB_REPOSITORY must be in owner/name form");
  }
  const base = `https://api.github.com/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}/commits/`;
  // Same transient handling as waitForWorkersBuild: retry network errors, 429 and 5xx.
  const getJson = async url => {
    let lastError;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let response;
      try {
        response = await fetchImpl(url, { headers: githubHeaders(token), signal: AbortSignal.timeout(15000) });
      } catch (error) {
        lastError = "request failed: " + (error && error.message || "network error");
        if (attempt < maxAttempts) await sleep(retryDelayMs);
        continue;
      }
      if (response.ok) return response.json();
      if (response.status !== 429 && response.status < 500) {
        throw new Error("GitHub API returned HTTP " + response.status + " for " + url);
      }
      lastError = "HTTP " + response.status;
      if (attempt < maxAttempts) await sleep(retryDelayMs);
    }
    throw new Error("GitHub API " + lastError + " for " + url + " after " + maxAttempts + " attempts");
  };
  const hasWorkersCheck = async candidate => {
    const payload = await getJson(base + encodeURIComponent(candidate) + "/check-runs?check_name=" +
      encodeURIComponent(WORKERS_BUILD_CHECK_NAME) + "&per_page=100");
    const runs = Array.isArray(payload.check_runs) ? payload.check_runs : [];
    return runs.some(item => item && item.name === WORKERS_BUILD_CHECK_NAME);
  };

  let candidate = sha;
  const skipped = [];
  for (let step = 0; step <= maxAncestors; step += 1) {
    // The checkout usually has the commit message, so a normal commit needs no API call.
    const local = readMessage(candidate);
    if (local !== null && local !== undefined && !isSkipCiMessage(local)) {
      return { sha: candidate, requestedSha: sha, skipped };
    }
    const commit = await getJson(base + encodeURIComponent(candidate));
    const message = String(commit && commit.commit && commit.commit.message || "");
    if (!isSkipCiMessage(message) || await hasWorkersCheck(candidate)) {
      return { sha: candidate, requestedSha: sha, skipped };
    }
    const parent = Array.isArray(commit.parents) && commit.parents[0] && commit.parents[0].sha;
    if (!parent) break;
    skipped.push(candidate);
    candidate = parent;
  }
  throw new Error("No Cloudflare-built ancestor found within " + maxAncestors + " [skip ci] commits of " + sha.slice(0, 7));
}

// Reads a file as it is in a given commit (the checkout is shallow, so fetch that commit first).
export function gitFileReader(sha, run = (cmd, args, opts) => execFileSync(cmd, args, opts)) {
  if (!SHA_PATTERN.test(String(sha || ""))) throw new Error("A commit sha is required");
  let fetched = false;
  return path => {
    if (!fetched) {
      run("git", ["fetch", "--quiet", "--depth=1", "origin", sha], { stdio: "inherit" });
      fetched = true;
    }
    return run("git", ["show", sha + ":" + path], { maxBuffer: 64 * 1024 * 1024 });
  };
}

export async function waitForWorkersBuild(options = {}) {
  const repository = options.repository ?? process.env.GITHUB_REPOSITORY;
  const sha = options.sha ?? process.env.GITHUB_SHA;
  const token = options.token ?? process.env.GITHUB_TOKEN;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const sleep = options.sleep ?? (ms => new Promise(resolveSleep => setTimeout(resolveSleep, ms)));
  const now = options.now ?? (() => Date.now());
  const timeoutMs = options.timeoutMs ?? DEFAULT_WORKERS_BUILD_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? 10 * 1000;

  if (!repository || !sha || !token) {
    throw new Error("GITHUB_REPOSITORY, GITHUB_SHA and GITHUB_TOKEN are required to verify the production build");
  }
  const parts = repository.split("/");
  if (parts.length !== 2 || parts.some(part => !part)) {
    throw new Error("GITHUB_REPOSITORY must be in owner/name form");
  }

  const endpoint = `https://api.github.com/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}/commits/${encodeURIComponent(sha)}/check-runs?per_page=100`;
  const deadline = now() + timeoutMs;
  let lastState = "Cloudflare Workers build check has not appeared";

  while (now() <= deadline) {
    let response;
    try {
      response = await fetchImpl(endpoint, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "go-field-notes-site-check"
        },
        signal: AbortSignal.timeout(15000)
      });
    } catch (error) {
      lastState = "GitHub check-run request failed: " + (error && error.message || "network error");
      if (now() >= deadline) break;
      await sleep(Math.max(1, Math.min(pollIntervalMs, deadline - now())));
      continue;
    }

    if (!response.ok) {
      if (response.status === 429 || response.status >= 500) {
        lastState = "GitHub check-run API returned HTTP " + response.status;
        if (now() >= deadline) break;
        await sleep(Math.max(1, Math.min(pollIntervalMs, deadline - now())));
        continue;
      }
      throw new Error("GitHub check-run API returned HTTP " + response.status);
    }

    const payload = await response.json();
    const checkRuns = Array.isArray(payload.check_runs) ? payload.check_runs : [];
    const matching = checkRuns.filter(item => item && item.name === WORKERS_BUILD_CHECK_NAME);
    const check = matching.find(isProductionWorkersBuild);
    if (check) {
      lastState = String(check.status || "unknown") + "/" + String(check.conclusion || "pending");
      if (check.status === "completed") {
        if (check.conclusion !== "success") {
          throw new Error("Cloudflare Workers production build for " + sha.slice(0, 7) +
            " finished with " + String(check.conclusion || "no conclusion"));
        }
        return {
          buildId: check.external_id || null,
          detailsUrl: check.details_url || null
        };
      }
    } else if (matching.some(isPreviewWorkersBuild)) {
      lastState = "only a preview build is reported; waiting for a production build";
      if (matching.some(item => item.status === "completed" && item.conclusion === "success")) {
        const proof = await productionServesCommit(options);
        if (proof.match) {
          return { buildId: null, detailsUrl: null, verifiedBy: "content", note: proof.reason };
        }
        lastState += " (" + proof.reason + ")";
      }
    } else if (matching.length) {
      lastState = "Workers build check does not identify a production deployment";
    }

    if (now() >= deadline) break;
    await sleep(Math.max(1, Math.min(pollIntervalMs, deadline - now())));
  }

  throw new Error("Timed out waiting for the Cloudflare Workers production build on " +
    sha.slice(0, 7) + " (last state: " + lastState + ")");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  (async () => {
    const target = await resolveBuildSha();
    if (target.sha !== target.requestedSha) {
      console.log("HEAD " + target.requestedSha.slice(0, 7) + " is a [skip ci] commit that Cloudflare does not build; " +
        "verifying newest built ancestor " + target.sha + " instead (skipped " + target.skipped.map(s => s.slice(0, 7)).join(", ") + ").");
    } else {
      console.log("Verifying Cloudflare build for " + target.sha + ".");
    }
    if (!SHA_PATTERN.test(target.sha)) throw new Error("Refusing to export an invalid commit sha: " + JSON.stringify(target.sha));
    if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, "VERIFIED_SHA=" + target.sha + "\n");
    const readLocal = target.sha !== target.requestedSha ? gitFileReader(target.sha) : undefined;
    return waitForWorkersBuild({ sha: target.sha, ...(readLocal ? { readLocal } : {}) });
  })().then(result => {
    console.log(result.verifiedBy === "content"
      ? "Cloudflare reported only a preview check; " + result.note + "."
      : "Cloudflare Workers production build succeeded" + (result.buildId ? " (" + result.buildId + ")" : "") + ".");
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
