import test from "node:test";
import assert from "node:assert/strict";
import { waitForWorkersBuild, WORKERS_BUILD_CHECK_NAME, DEFAULT_WORKERS_BUILD_TIMEOUT_MS } from "../scripts/wait-for-workers-build.mjs";

const productionUrl = "https://dash.cloudflare.com/123/workers/services/view/go-field-notes/production/builds/build-123";
const previewUrl = "https://dash.cloudflare.com/123/workers/services/view/go-field-notes/production/previews/feature-branch/builds/preview-123";
const check = (status, conclusion = null, details_url = productionUrl, external_id = "build-123") => ({
  name: WORKERS_BUILD_CHECK_NAME,
  status,
  conclusion,
  external_id,
  details_url
});
const isApi = url => new URL(String(url)).hostname === "api.github.com";
const response = (checkRuns, status = 200) => new Response(
  JSON.stringify({ check_runs: checkRuns }),
  { status, headers: { "content-type": "application/json" } }
);
const context = (overrides = {}) => ({
  repository: "Wood468/crispy-barnacle",
  sha: "a".repeat(40),
  token: "test-token",
  timeoutMs: 100,
  pollIntervalMs: 10,
  ...overrides
});

test("production gate waits for the matching Cloudflare build and returns its build ID", async () => {
  const sequence = [
    response([]),
    response([check("in_progress")]),
    response([check("completed", "success")])
  ];
  let now = 0;
  let calls = 0;
  const result = await waitForWorkersBuild(context({
    fetchImpl: async (url, init) => {
      calls += 1;
      assert.match(url, /\/commits\/[a]{40}\/check-runs/);
      assert.equal(init.headers.Authorization, "Bearer test-token");
      assert.equal(init.headers.Accept, "application/vnd.github+json");
      return sequence.shift();
    },
    sleep: async ms => { now += ms; },
    now: () => now
  }));
  assert.equal(calls, 3);
  assert.equal(result.buildId, "build-123");
  assert.match(result.detailsUrl, /build-123$/);
});

test("production gate ignores a successful preview and waits for the production build", async () => {
  const preview = check("completed", "success", previewUrl, "preview-123");
  const sequence = [
    response([preview]),
    response([preview, check("in_progress")]),
    response([preview, check("completed", "success")])
  ];
  let now = 0;
  const result = await waitForWorkersBuild(context({
    fetchImpl: async url => isApi(url) ? sequence.shift() : new Response("live-differs"),
    readLocal: () => Buffer.from("local"),
    sleep: async ms => { now += ms; },
    now: () => now
  }));
  assert.equal(result.buildId, "build-123");
  assert.equal(result.detailsUrl, productionUrl);
});

test("production gate does not accept a preview-only success", async () => {
  let now = 0;
  await assert.rejects(
    waitForWorkersBuild(context({
      timeoutMs: 20,
      fetchImpl: async () => response([check("completed", "success", previewUrl, "preview-123")]),
      sleep: async ms => { now += ms; },
      now: () => now
    })),
    /only a preview build is reported; waiting for a production build/
  );
});

test("production gate fails closed when the matching Cloudflare build fails", async () => {
  await assert.rejects(
    waitForWorkersBuild(context({
      fetchImpl: async () => response([check("completed", "failure")]),
      sleep: async () => {},
      now: () => 0
    })),
    /Cloudflare Workers production build.*finished with failure/
  );
});

test("production gate retries transient GitHub API errors", async () => {
  let now = 0;
  let calls = 0;
  const result = await waitForWorkersBuild(context({
    fetchImpl: async () => {
      calls += 1;
      return calls === 1
        ? response([], 503)
        : response([check("completed", "success")]);
    },
    sleep: async ms => { now += ms; },
    now: () => now
  }));
  assert.equal(calls, 2);
  assert.equal(result.buildId, "build-123");
});

test("production gate times out when Cloudflare never reports a build", async () => {
  let now = 0;
  await assert.rejects(
    waitForWorkersBuild(context({
      timeoutMs: 20,
      fetchImpl: async () => response([]),
      sleep: async ms => { now += ms; },
      now: () => now
    })),
    /Timed out waiting.*Cloudflare Workers build check has not appeared/
  );
});


test("default production gate allows a delayed Cloudflare build queue", async () => {
  let now = 0;
  let calls = 0;
  const result = await waitForWorkersBuild({
    repository: "Wood468/crispy-barnacle",
    sha: "a".repeat(40),
    token: "test-token",
    pollIntervalMs: 60_000,
    fetchImpl: async () => {
      calls += 1;
      return calls === 10
        ? response([check("completed", "success")])
        : response([]);
    },
    sleep: async ms => { now += ms; },
    now: () => now
  });
  assert.equal(DEFAULT_WORKERS_BUILD_TIMEOUT_MS, 15 * 60 * 1000);
  assert.equal(calls, 10);
  assert.equal(now, 9 * 60 * 1000);
  assert.equal(result.buildId, "build-123");
});

// Real payloads recorded from the API for main merge commits 6da8e65 (#373) and 34ea8bd (#374):
// Cloudflare reported only a completed preview-style check, never a /production/builds/ URL.
import { readFileSync } from "node:fs";
import { productionServesCommit } from "../scripts/wait-for-workers-build.mjs";
const recorded = sha => JSON.parse(readFileSync(new URL(`./fixtures/workers-check-runs-${sha}.json`, import.meta.url), "utf8"));
const bytesResponse = body => new Response(body, { status: 200 });

for (const sha of ["6da8e65", "34ea8bd"]) {
  test(`recorded ${sha} payload: preview-only is not accepted by itself`, async () => {
    let now = 0;
    await assert.rejects(waitForWorkersBuild(context({
      timeoutMs: 30,
      fetchImpl: async url => isApi(url) ? new Response(JSON.stringify(recorded(sha))) : bytesResponse("old"),
      readLocal: () => Buffer.from("new"),
      sleep: async ms => { now += ms; },
      now: () => now
    })), /only a preview build is reported.*differs from this commit/);
  });

  test(`recorded ${sha} payload: accepted once production serves this commit's sw.js and shell`, async () => {
    let now = 0;
    let liveReady = false;
    const result = await waitForWorkersBuild(context({
      timeoutMs: 1000,
      fetchImpl: async url => {
        if (isApi(url)) return new Response(JSON.stringify(recorded(sha)));
        return bytesResponse(liveReady ? "same" : "old");
      },
      readLocal: () => Buffer.from("same"),
      sleep: async ms => { now += ms; liveReady = now >= 20; },
      now: () => now
    }));
    assert.equal(result.verifiedBy, "content");
    assert.equal(result.buildId, null);
  });
}

test("content proof is not attempted when the preview check has not completed successfully", async () => {
  let now = 0;
  let liveCalls = 0;
  await assert.rejects(waitForWorkersBuild(context({
    timeoutMs: 20,
    fetchImpl: async url => {
      if (isApi(url)) return response([check("completed", "failure", previewUrl, "p")]);
      liveCalls += 1;
      return bytesResponse("same");
    },
    readLocal: () => Buffer.from("same"),
    sleep: async ms => { now += ms; },
    now: () => now
  })), /only a preview build/);
  assert.equal(liveCalls, 0);
});

test("productionServesCommit reports HTTP errors and network failures as no match", async () => {
  const http = await productionServesCommit({ fetchImpl: async () => new Response("", { status: 503 }), readLocal: () => Buffer.from("x") });
  assert.equal(http.match, false);
  const net = await productionServesCommit({ fetchImpl: async () => { throw new Error("boom"); }, readLocal: () => Buffer.from("x") });
  assert.match(net.reason, /boom/);
});


test("production build gate refuses forged Cloudflare build links", async () => {
  const forgedUrls = [
    "https://dash.cloudflare.com.evil.example/123/workers/services/view/go-field-notes/production/builds/build-123",
    "http://dash.cloudflare.com/123/workers/services/view/go-field-notes/production/builds/build-123",
    "https://dash.cloudflare.com/123/workers/services/view/other-worker/production/builds/build-123",
    "https://dash.cloudflare.com/123/workers/services/view/go-field-notes/production/builds/build-123/extra"
  ];
  for (const forgedUrl of forgedUrls) {
    let now = 0;
    await assert.rejects(
      waitForWorkersBuild(context({
        timeoutMs: 20,
        fetchImpl: async url => {
          assert.ok(isApi(url));
          return response([check("completed", "success", forgedUrl)]);
        },
        sleep: async ms => { now += ms; },
        now: () => now
      })),
      /Workers build check does/
    );
  }
});

test("productionServesCommit requires both the service worker and shell to match", async () => {
  const local = {
    "public/sw.js": Buffer.from("local service worker"),
    "public/index.html": Buffer.from("local shell")
  };
  const cases = [
    {
      sw: "different service worker", shell: "local shell", match: false,
      reason: "production /sw.js differs from this commit"
    },
    {
      sw: "local service worker", shell: "different shell", match: false,
      reason: "production / differs from this commit"
    },
    { sw: "local service worker", shell: "local shell", match: true }
  ];
  for (const scenario of cases) {
    const live = { "/sw.js": scenario.sw, "/": scenario.shell };
    const result = await productionServesCommit({
      productionUrl: "https://production.invalid",
      fetchImpl: async url => {
        const path = new URL(url).pathname;
        assert.ok(Object.hasOwn(live, path));
        return new Response(live[path]);
      },
      readLocal: path => {
        assert.ok(Object.hasOwn(local, path));
        return local[path];
      }
    });
    assert.equal(result.match, scenario.match);
    if (!scenario.match) assert.equal(result.reason, scenario.reason);
  }
});

// Manual runs on a bot "[skip ci]" HEAD (e.g. 74c8733 "Job health: update [skip ci]") must verify the
// newest first-parent ancestor Cloudflare actually built (e.g. b858668), not wait for a build that never comes.
import { resolveBuildSha, gitFileReader, isSkipCiMessage, localCommitMessage } from "../scripts/wait-for-workers-build.mjs";
const noLocal = () => null;

const commitApi = commits => async url => {
  const path = new URL(String(url)).pathname;
  const match = path.match(/\/commits\/([^/]+)(\/check-runs)?$/);
  assert.ok(match, "unexpected URL " + url);
  const entry = commits[match[1]];
  assert.ok(entry, "unknown commit " + match[1]);
  if (match[2]) {
    assert.equal(new URL(String(url)).searchParams.get("check_name"), WORKERS_BUILD_CHECK_NAME);
    return response(entry.checks ?? []);
  }
  return new Response(JSON.stringify({
    sha: match[1],
    commit: { message: entry.message },
    parents: entry.parent ? [{ sha: entry.parent }] : []
  }));
};

test("resolveBuildSha keeps a normal commit without looking at its checks (API fallback)", async () => {
  const urls = [];
  const api = commitApi({ abc1234: { message: "Event details: refresh from sources", parent: "def5678" } });
  const result = await resolveBuildSha(context({ readMessage: noLocal, sha: "abc1234", fetchImpl: async url => { urls.push(String(url)); return api(url); } }));
  assert.equal(result.sha, "abc1234");
  assert.deepEqual(result.skipped, []);
  assert.equal(urls.length, 1);
});

test("resolveBuildSha walks past unbuilt [skip ci] commits to the newest built ancestor", async () => {
  const result = await resolveBuildSha(context({ readMessage: noLocal,
    sha: "74c8733",
    fetchImpl: commitApi({
      "74c8733": { message: "Job health: update [skip ci]", parent: "aaa1111" },
      aaa1111: { message: "Data refresh [SKIP CI]\n\nbot", parent: "b858668" },
      b858668: { message: "Event details: refresh from sources", parent: "ccc2222", checks: [check("completed", "success")] }
    })
  }));
  assert.equal(result.sha, "b858668");
  assert.equal(result.requestedSha, "74c8733");
  assert.deepEqual(result.skipped, ["74c8733", "aaa1111"]);
});

test("resolveBuildSha keeps a [skip ci] commit that Cloudflare did build", async () => {
  const result = await resolveBuildSha(context({ readMessage: noLocal,
    sha: "74c8733",
    fetchImpl: commitApi({ "74c8733": { message: "Tweak [skip ci]", parent: "b858668", checks: [check("in_progress")] } })
  }));
  assert.equal(result.sha, "74c8733");
});

test("resolveBuildSha stops at a normal ancestor whose build has not appeared yet", async () => {
  const result = await resolveBuildSha(context({ readMessage: noLocal,
    sha: "74c8733",
    fetchImpl: commitApi({
      "74c8733": { message: "Job health: update [skip ci]", parent: "b858668" },
      b858668: { message: "Event details: refresh from sources", parent: "ccc2222" }
    })
  }));
  assert.equal(result.sha, "b858668");
});

test("resolveBuildSha gives up after a bounded number of [skip ci] ancestors", async () => {
  const commits = {};
  for (let i = 0; i < 5; i += 1) commits["c" + i] = { message: "bot [skip ci]", parent: "c" + (i + 1) };
  await assert.rejects(
    resolveBuildSha(context({ readMessage: noLocal, sha: "c0", maxAncestors: 3, fetchImpl: commitApi(commits) })),
    /No Cloudflare-built ancestor found within 3/
  );
});

test("gitFileReader fetches the chosen commit once and reads files from it", () => {
  const calls = [];
  const read = gitFileReader("b858668", (cmd, args) => { calls.push([cmd, ...args].join(" ")); return Buffer.from("x"); });
  read("public/sw.js");
  read("public/index.html");
  assert.deepEqual(calls, [
    "git fetch --quiet --depth=1 origin b858668",
    "git show b858668:public/sw.js",
    "git show b858668:public/index.html"
  ]);
  assert.throws(() => gitFileReader("--upload-pack=x"), /commit sha/);
});

test("resolveBuildSha reads a normal HEAD from the checkout with no network call", async () => {
  const result = await resolveBuildSha(context({
    sha: "abc1234",
    readMessage: sha => { assert.equal(sha, "abc1234"); return "Event details: refresh from sources\n"; },
    fetchImpl: async () => { throw new Error("no network call expected"); }
  }));
  assert.equal(result.sha, "abc1234");
});

test("resolveBuildSha retries a transient 502 for a normal HEAD missing from the checkout", async () => {
  let calls = 0;
  const slept = [];
  const api = commitApi({ abc1234: { message: "Event details: refresh from sources", parent: "def5678" } });
  const result = await resolveBuildSha(context({
    sha: "abc1234",
    readMessage: noLocal,
    sleep: async ms => { slept.push(ms); },
    fetchImpl: async url => { calls += 1; return calls === 1 ? new Response("", { status: 502 }) : api(url); }
  }));
  assert.equal(result.sha, "abc1234");
  assert.equal(calls, 2);
  assert.deepEqual(slept, [10]);
});

test("resolveBuildSha fails on a non-transient GitHub API error", async () => {
  await assert.rejects(resolveBuildSha(context({
    sha: "abc1234",
    readMessage: noLocal,
    sleep: async () => {},
    fetchImpl: async () => new Response("", { status: 404 })
  })), /HTTP 404/);
});

test("[skip ci] only counts on the subject line", async () => {
  assert.equal(isSkipCiMessage("Job health: update [Skip CI]"), true);
  assert.equal(isSkipCiMessage("Fix gate\n\nBots push [skip ci] commits often."), false);
  const result = await resolveBuildSha(context({
    sha: "abc1234",
    readMessage: noLocal,
    fetchImpl: commitApi({ abc1234: { message: "Fix gate\n\nBots push [skip ci] commits often.", parent: "def5678" } })
  }));
  assert.equal(result.sha, "abc1234");
  assert.deepEqual(result.skipped, []);
});

test("localCommitMessage uses git log without a shell and rejects bad shas", () => {
  const calls = [];
  const message = localCommitMessage("abc1234", (cmd, args) => { calls.push([cmd, ...args]); return "Subject\n"; });
  assert.equal(message, "Subject\n");
  assert.deepEqual(calls, [["git", "log", "-1", "--format=%B", "abc1234"]]);
  assert.equal(localCommitMessage("--all", () => { throw new Error("must not run"); }), null);
  assert.equal(localCommitMessage("abc1234", () => { throw new Error("bad object"); }), null);
});
