import { sendCritical, CRITICAL_TEST_TEXT } from "./telegram-health-delivery.mjs";

// Manual workflow only; no retry or incident state mutation.
if (process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" || process.env.GITHUB_REF !== "refs/heads/main") {
  console.error("Critical topic test requires a manual main-branch dispatch.");
  process.exitCode = 1;
} else {
  const result = await sendCritical(process.env, CRITICAL_TEST_TEXT);
  if (result.ok) console.log("Critical test acknowledged in configured topic. Owner receipt still required.");
  else {
    console.error("Critical test not verified: " + result.reason + ". Check receipt before any repeat.");
    process.exitCode = 1;
  }
}
