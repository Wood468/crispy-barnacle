import test from "node:test";
import assert from "node:assert/strict";
import { mediaFromR2 } from "../src/worker.js";
import { readFileSync } from "node:fs";

const bucket = (files) => ({ get: async (k) => files[k] ? { body: files[k], httpEtag: '"x"', writeHttpMetadata: h => h.set("content-type", "image/png") } : null });
const call = (path, env, method = "GET") => mediaFromR2(new Request("https://a.test" + path, { method }), env, new URL("https://a.test" + path));

test("pictures come from R2 when the binding exists and the file is there", async () => {
  const r = await call("/infographics/g47ix/a.png", { MEDIA: bucket({ "infographics/g47ix/a.png": "PNG" }) });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "image/png");
  assert.equal(await r.text(), "PNG");
});
test("without the binding, or a missing file, or another path, the site files are used", async () => {
  assert.equal(await call("/infographics/g47ix/a.png", {}), null);
  assert.equal(await call("/infographics/g47ix/b.png", { MEDIA: bucket({}) }), null);
  assert.equal(await call("/data.json", { MEDIA: bucket({ "data.json": "x" }) }), null);
  assert.equal(await call("/infographics/x.png", { MEDIA: bucket({ "infographics/x.png": "p" }) }, "POST"), null);
});
test("paths that climb out of the folder are refused", async () => {
  assert.equal(await call("/infographics/..%2Fsecret.png", { MEDIA: bucket({ "infographics/../secret.png": "p" }) }), null);
});


test("preview configuration keeps staging D1 and omits the production R2 binding", () => {
  const config = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  const previewConfig = config.slice(config.indexOf("[previews.vars]"));

  const productionR2 = config.slice(config.indexOf("[[r2_buckets]]"), config.indexOf("[triggers]"));
  assert.ok(productionR2.includes('binding = "MEDIA"'), "production MEDIA binding remains configured");
  assert.ok(productionR2.includes('bucket_name = "go-field-notes-images"'), "production bucket remains configured");
  assert.ok(previewConfig.includes('database_name = "go-field-notes-staging"'), "preview keeps its staging database");
  assert.equal(previewConfig.includes("[[previews.r2_buckets]]"), false, "preview must not declare an R2 bucket");
  assert.equal(previewConfig.includes('binding = "MEDIA"'), false, "preview must not bind MEDIA");
});

test('withholds exact original and thumbnail paths without a fallback through static assets',async()=>{
  const { default: worker } = await import('../src/worker.js');
  const { mediaDigest } = await import('../scripts/infographic-publication.mjs');
  const source = '/infographics/g47ix/discord-1234567890.webp';
  const thumbnail = '/infographic-thumbs' + source + '.webp';
  const calls=[];
  const env={ASSETS:{fetch:async request=>{
    const path=new URL(request.url).pathname;
    calls.push(path);
    return path==='/infographic-withheld.json'
      ? Response.json({paths:[mediaDigest(source)]})
      : new Response('asset');
  }}, MEDIA:{get:async path=>{calls.push(path);return null;}}};
  for(const path of [source,thumbnail,source.replace('discord','%64iscord')]){
    const response=await worker.fetch(new Request('https://a.test'+path),env);
    assert.equal(response.status,404);
  }
  assert.ok(calls.every(path=>path==='/infographic-withheld.json'));
});

test('public Discord approval identifiers match the publisher projection',async()=>{
  const { publicInfographicDecisionId } = await import('../src/worker.js');
  const { publicReviewId } = await import('../scripts/infographic-publication.mjs');
  const raw='discord:1234567890';
  assert.deepEqual(await publicInfographicDecisionId(raw),publicReviewId(raw));
  assert.match(publicReviewId(raw),/^ig:[a-f0-9]{64}$/);
});
