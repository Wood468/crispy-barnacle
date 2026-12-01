// Strict opt-in critical topic transport. No implicit fallbacks or retries.
import { routed } from "../src/tgroute.js";

export const CRITICAL_TEST_TEXT = "🧪 TEST — GO Field Notes critical alerts\nYour Action Required topic is connected. This is a setup test, not an incident.";

export function criticalDestination(env) {
  const chat = String(env.TELEGRAM_GROUP_ID || "").trim();
  const raw = String(env.TELEGRAM_TOPIC_CRITICAL || "").trim();
  const thread = Number(raw);
  if (!/^-100[0-9]+$/.test(chat) || !Number.isSafeInteger(Number(chat)) ||
      !/^[1-9][0-9]*$/.test(raw) || !Number.isSafeInteger(thread) || thread <= 1) return null;
  return { chat, thread };
}

async function post(env, body, fetchImpl, destination = null) {
  const token = String(env.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) return { ok: false, reason: "missing-config" };
  try {
    const response = await fetchImpl("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) return { ok: false, reason: "http-rejected" };
    let data;
    try { data = await response.json(); } catch { return { ok: false, reason: "uncertain-ack" }; }
    if (data?.ok !== true) return { ok: false, reason: data?.ok === false ? "api-rejected" : "uncertain-ack" };
    if (destination && (String(data.result?.chat?.id) !== destination.chat ||
        data.result?.chat?.type !== "supergroup" ||
        data.result?.message_thread_id !== destination.thread ||
        !Number.isSafeInteger(data.result?.message_id) || data.result.message_id <= 0)) {
      return { ok: false, reason: "uncertain-destination" };
    }
    return { ok: true, reason: "acknowledged" };
  } catch { return { ok: false, reason: "uncertain-transport" }; }
}

export async function sendCritical(env, text, fetchImpl = globalThis.fetch) {
  const destination = criticalDestination(env);
  if (!destination) return { ok: false, reason: "missing-or-invalid-critical-destination" };
  return post(env, {
    chat_id: destination.chat, message_thread_id: destination.thread,
    text, disable_web_page_preview: true, disable_notification: false
  }, fetchImpl, destination);
}

// Preserve existing System routing, including its configured quiet hours.
export async function sendSystem(env, text, fetchImpl = globalThis.fetch, { silent = false } = {}) {
  const chat = String(env.TELEGRAM_CHAT_ID || "").trim();
  if (!chat) return false;
  return (await post(env, { chat_id: chat, text, disable_web_page_preview: true, ...(silent ? { disable_notification: true } : {}) },
    routed(env, "system", fetchImpl))).ok;
}
