// node:test reporter that turns failing tests into GitHub Actions error annotations, so a failed gate is readable
// from check-run annotations without the Actions log. Use it beside a normal reporter:
//   node --test --test-reporter=spec --test-reporter-destination=stdout \
//     --test-reporter=./scripts/test-annotate-reporter.mjs --test-reporter-destination=stdout test/a.test.mjs
// TEST_ANNOTATION_TITLE sets the annotation title (default "Tests"). At most MAX annotations are written.
const MAX = 20;
const title = clean(process.env.TEST_ANNOTATION_TITLE || "Tests").replace(/[,:]/g, " ");

// One line, workflow-command escaped (%, CR, LF), bounded length. Test names and messages are data, never shell.
function clean(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 400)
    .replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

function messageOf(error) {
  const cause = error && error.cause !== undefined ? error.cause : error;
  const text = cause && typeof cause === "object" ? cause.message || String(cause) : String(cause ?? "unknown failure");
  return text.trim() || "failed"; // clean() folds a multi-line assertion diff onto one line
}

export default async function* annotate(source) {
  let written = 0, failed = 0;
  for await (const event of source) {
    if (event.type !== "test:fail") continue;
    const error = event.data.details && event.data.details.error;
    // A failing subtest also fails its parent: report only the test that actually failed.
    if (error && error.failureType === "subtestsFailed") continue;
    failed++;
    if (written >= MAX) continue;
    written++;
    const where = event.data.file ? String(event.data.file).replace(/^.*\/(test\/)/, "$1") + ": " : "";
    yield `::error title=${title}::${clean(where + event.data.name + " - " + messageOf(error))}\n`;
  }
  if (failed > written) yield `::error title=${title}::${failed - written} more failing tests not annotated\n`;
}
