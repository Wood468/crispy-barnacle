// Compare actual served public event files, not just shell or a green build.
// Fixed same-origin URLs, no credentials, no redirect, bounded parallel requests.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { gitFileReader, resolveBuildSha } from "./wait-for-workers-build.mjs";
export const EVENT_DATA_PATHS = ["event-details.json", "world-events.json", "events-v1.json", "event-artwork.json"];
const HOUR = 3600000;
const MAX_BYTES = 16 * 1024 * 1024;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

export async function publishedEventParity({
  readHead = () => execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  resolveSha = resolveBuildSha,
  readerForCommit = gitFileReader,
  verify = liveEventParity
} = {}) {
  try {
    // Health checks out main even on workflow_run. The trigger SHA may be different.
    const head = readHead();
    const target = await resolveSha({ sha: head, maxAttempts: 2 });
    if (target.sha === head) return await verify();
    const read = readerForCommit(target.sha);
    return await verify({ readLocal: path => read("public/" + path) });
  } catch {
    return "unknown";
  }
}

export async function liveEventParity({ fetchImpl = globalThis.fetch, readLocal = path => readFile("public/" + path), now = Date.now() } = {}) {
  try {
    const local = await Promise.all(EVENT_DATA_PATHS.map(readLocal));
    const at = Date.parse(JSON.parse(Buffer.from(local[0]).toString("utf8")).updated || "");
    if (!Number.isFinite(at) || at > now + 60000) return "unknown";
    if (now - at > 4 * HOUR) return "stale";
    const matches = await Promise.all(EVENT_DATA_PATHS.map(async (path, i) => {
      const response = await fetchImpl("https://pogo.michaelpuff.com/" + path + "?health=" + now, {
        redirect: "error", cache: "no-store", headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(15000)
      });
      if (!response.ok || !response.body || Number(response.headers?.get("content-length")) > MAX_BYTES) return null;
      const reader = response.body.getReader();
      let size = 0;
      const hash = createHash("sha256");
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > MAX_BYTES) { await reader.cancel(); return null; }
          hash.update(value);
        }
      } finally { reader.releaseLock(); }
      return hash.digest("hex") === digest(local[i]);
    }));
    if (matches.some(v => v === null)) return "unknown";
    if (matches.every(Boolean)) return "match";
    // The caller persists the grace period across successive publications.
    return "mismatch";
  } catch { return "unknown"; }
}
