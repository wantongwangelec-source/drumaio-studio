import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildR2UploadPlan,
  contentTypeFor,
  createSigV4Headers,
  resolveR2Endpoint,
} from "../tools/sync-r2.mjs";

test("buildR2UploadPlan schedules immutable versioned keys and short-TTL latest keys", () => {
  const dir = mkdtempSync(join(tmpdir(), "drumaio-r2-"));
  try {
    writeFileSync(join(dir, "Drumaio.Studio-0.4.0-mac-arm64.dmg"), "dmg");
    writeFileSync(join(dir, "latest.json"), '{"version":"0.4.0"}');
    writeFileSync(join(dir, "SHA256SUMS.txt"), "abc  file\n");
    writeFileSync(join(dir, "drumaio-studio.rb"), 'cask "drumaio-studio" do\nend\n');

    const plan = buildR2UploadPlan(dir, "v0.4.0", "releases");
    const byKey = new Map(plan.map((item) => [item.key, item]));

    assert.equal(
      byKey.get("releases/v0.4.0/Drumaio.Studio-0.4.0-mac-arm64.dmg")?.cacheControl,
      "public, max-age=31536000, immutable",
    );
    assert.equal(byKey.get("releases/v0.4.0/latest.json")?.cacheControl, "public, max-age=31536000, immutable");
    assert.equal(byKey.get("releases/latest.json")?.cacheControl, "public, max-age=300");
    assert.equal(byKey.get("releases/SHA256SUMS.txt")?.cacheControl, "public, max-age=300");
    assert.equal(byKey.get("releases/drumaio-studio.rb")?.cacheControl, "public, max-age=300");
    assert.equal(contentTypeFor("latest.json"), "application/json; charset=utf-8");
    assert.equal(contentTypeFor("Drumaio.Studio-0.4.0-mac-arm64.dmg"), "application/octet-stream");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveR2Endpoint derives endpoint from account ID and signs valid AWS SigV4 headers for R2", () => {
  assert.equal(
    resolveR2Endpoint({ accountId: "0123456789abcdef0123456789abcdef" }),
    "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com",
  );
  assert.equal(
    resolveR2Endpoint({ endpoint: "custom-acct.r2.cloudflarestorage.com/" }),
    "https://custom-acct.r2.cloudflarestorage.com",
  );

  const headers = createSigV4Headers({
    method: "PUT",
    url: "https://acct123.r2.cloudflarestorage.com/drumaio-releases/releases/latest.json",
    accessKeyId: "AKIAEXAMPLE",
    secretAccessKey: "SECRETEXAMPLE",
    contentType: "application/json; charset=utf-8",
    cacheControl: "public, max-age=300",
    contentLength: 42,
    now: new Date("2026-12-18T12:00:00Z"),
  });

  assert.equal(headers["x-amz-date"], "20261218T120000Z");
  assert.equal(headers["x-amz-content-sha256"], "UNSIGNED-PAYLOAD");
  assert.equal(headers["cache-control"], "public, max-age=300");
  assert.match(
    headers.authorization,
    /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/20261218\/auto\/s3\/aws4_request, SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/,
  );
});
