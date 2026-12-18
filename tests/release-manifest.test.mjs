import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildReleaseManifest,
  classifyAssetKey,
  generateManifestFromArtifacts,
  signManifest,
  verifyManifestSignature,
} from "../tools/generate-release-manifest.mjs";

test("classifyAssetKey maps every platform artifact filename to stable manifest keys", () => {
  assert.equal(classifyAssetKey("Drumaio.Studio-0.3.2-win-x64.exe"), "win-x64-nsis");
  assert.equal(classifyAssetKey("Drumaio.Studio-0.3.2-win-x64-portable.exe"), "win-x64-portable");
  assert.equal(classifyAssetKey("Drumaio.Studio-0.3.2-mac-arm64.dmg"), "mac-arm64-dmg");
  assert.equal(classifyAssetKey("Drumaio.Studio-0.3.2-mac-arm64.zip"), "mac-arm64-zip");
  assert.equal(classifyAssetKey("Drumaio.Studio-0.3.2-mac-x64.dmg"), "mac-x64-dmg");
  assert.equal(classifyAssetKey("Drumaio.Studio-0.3.2-mac-x64.zip"), "mac-x64-zip");
  assert.equal(classifyAssetKey("Drumaio.Studio-0.3.2-linux-x64.AppImage"), "linux-x64-appimage");
  assert.equal(classifyAssetKey("Drumaio.Studio-0.3.2-linux-x86_64.AppImage"), "linux-x64-appimage");
  assert.equal(classifyAssetKey("Drumaio.Studio-0.3.2-linux-x64.deb"), "linux-x64-deb");
  assert.equal(classifyAssetKey("Drumaio.Studio-0.3.2-linux-amd64.deb"), "linux-x64-deb");
  assert.equal(classifyAssetKey("SHA256SUMS.txt"), null);
  assert.equal(classifyAssetKey("latest.json"), null);
});

test("generateManifestFromArtifacts emits dual CN + GitHub URLs, exact SHA-256, and verifiable Ed25519 signature", () => {
  const dir = mkdtempSync(join(tmpdir(), "drumaio-manifest-"));
  try {
    const macZip = Buffer.from("PK\x03\x04mock-mac-arm64-zip");
    const winExe = Buffer.from("MZmock-win-installer");
    const macDmg = Buffer.from("mock-dmg-image-data");
    writeFileSync(join(dir, "Drumaio.Studio-0.4.0-mac-arm64.zip"), macZip);
    writeFileSync(join(dir, "Drumaio.Studio-0.4.0-mac-arm64.dmg"), macDmg);
    writeFileSync(join(dir, "Drumaio.Studio-0.4.0-win-x64.exe"), winExe);
    writeFileSync(join(dir, "SHA256SUMS.txt"), "ignored\n");

    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();

    const outPath = join(dir, "latest.json");
    const manifest = generateManifestFromArtifacts({
      version: "0.4.0",
      repo: "wantongwangelec-source/drumaio-studio",
      artifactsDir: dir,
      outPath,
      cnBaseUrl: "https://dl-cn.wantongwang-elec.com",
      downloadPageUrl: "https://wantongwang-elec.com/drummer/download/studio/",
      privateKeyPem: privatePem,
    });

    const parsed = JSON.parse(readFileSync(outPath, "utf8"));
    assert.deepEqual(parsed, manifest);
    assert.equal(parsed.schema, "drumaio-release-manifest-v1");
    assert.equal(parsed.version, "0.4.0");
    assert.equal(parsed.tag, "v0.4.0");
    assert.equal(parsed.repo, "wantongwangelec-source/drumaio-studio");
    assert.equal(parsed.downloadPageUrl, "https://wantongwang-elec.com/drummer/download/studio/");

    const macEntry = parsed.assets["mac-arm64-zip"];
    assert.ok(macEntry);
    assert.equal(macEntry.size, macZip.length);
    assert.equal(macEntry.sha256, createHash("sha256").update(macZip).digest("hex"));
    assert.deepEqual(macEntry.urls, [
      {
        region: "cn",
        url: "https://dl-cn.wantongwang-elec.com/releases/v0.4.0/Drumaio.Studio-0.4.0-mac-arm64.zip",
      },
      {
        region: "global",
        url: "https://github.com/wantongwangelec-source/drumaio-studio/releases/download/v0.4.0/Drumaio.Studio-0.4.0-mac-arm64.zip",
      },
    ]);

    assert.ok(typeof parsed.signature === "string" && parsed.signature.length > 20);
    assert.equal(verifyManifestSignature(parsed, publicPem), true);

    // Any tampering invalidates the signature
    const tampered = {
      ...parsed,
      assets: {
        ...parsed.assets,
        "mac-arm64-zip": {
          ...parsed.assets["mac-arm64-zip"],
          sha256: "0".repeat(64),
        },
      },
    };
    assert.equal(verifyManifestSignature(tampered, publicPem), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildReleaseManifest supports global-only builds without CN mirror and signManifest stays deterministic", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();

  const unsigned = buildReleaseManifest({
    version: "0.4.1",
    repo: "wantongwangelec-source/drumaio-studio",
    releasedAt: "2026-12-18T00:00:00.000Z",
    files: [
      {
        name: "Drumaio.Studio-0.4.1-win-x64-portable.exe",
        size: 1024,
        sha256: "a".repeat(64),
      },
    ],
  });
  assert.equal(unsigned.assets["win-x64-portable"].urls.length, 1);
  assert.equal(unsigned.assets["win-x64-portable"].urls[0].region, "global");

  const signed1 = signManifest(unsigned, privatePem);
  const signed2 = signManifest(unsigned, privatePem);
  assert.equal(signed1.signature, signed2.signature);
  assert.equal(verifyManifestSignature(signed1, publicPem), true);
});
