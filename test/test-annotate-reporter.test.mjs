import test from "node:test";
import assert from "node:assert/strict";
import annotate from "../scripts/test-annotate-reporter.mjs";

const fail = (name, error, file = "/home/runner/work/repo/repo/test/a.test.mjs") => ({ type: "test:fail", data: { name, file, details: { error } } });
const wrapped = (message, failureType = "testCodeFailure") => Object.assign(new Error("test failed"), { failureType, cause: new Error(message) });
async function run(events) {
  const out = [];
  for await (const line of annotate((async function* () { yield* events; })())) out.push(line);
  return out;
}

test("annotates the failing test, not parents that failed only through subtests", async () => {
  const out = await run([
    fail("child", wrapped("boom")),
    fail("parent", Object.assign(new Error("1 subtest failed"), { failureType: "subtestsFailed" })),
    { type: "test:pass", data: { name: "ok" } }
  ]);
  assert.deepEqual(out, ["::error title=Tests::test/a.test.mjs: child - boom\n"]);
});

test("messages are one line with %, CR and LF escaped, and the path is stripped to test/", async () => {
  const [line] = await run([fail("100% name", wrapped("first\r\nsecond 50%"))]);
  assert.equal(line, "::error title=Tests::test/a.test.mjs: 100%25 name - first second 50%25\n");
  assert.equal(line.indexOf("\n"), line.length - 1);
  assert.ok(!line.includes("\r"));
  assert.ok(!line.includes("/home/runner"));
});

test("writes at most 20 annotations plus one line counting the rest", async () => {
  const out = await run(Array.from({ length: 25 }, (_, i) => fail("t" + i, wrapped("m" + i))));
  assert.equal(out.length, 21);
  assert.match(out[19], /t19 - m19/);
  assert.equal(out[20], "::error title=Tests::5 more failing tests not annotated\n");
});
