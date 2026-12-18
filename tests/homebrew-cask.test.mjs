import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  generateCaskFromArtifacts,
  renderHomebrewCask,
} from "../tools/generate-homebrew-cask.mjs";

describe("renderHomebrewCask", () => {
  it("renders a dual-arch Homebrew Cask formula with quarantine cleanup", () => {
    const rb = renderHomebrewCask({
      version: "0.3.1",
      repo: "wantongwangelec-source/drumaio-studio",
      arm64Sha256: "a".repeat(64),
      x64Sha256: "b".repeat(64),
    });

    assert.match(rb, /cask "drumaio-studio" do/);
    assert.match(rb, /arch arm: "arm64", intel: "x64"/);
    assert.match(rb, /version "0\.3\.1"/);
    assert.match(rb, /sha256 arm:\s+"a{64}",/);
    assert.match(rb, /intel:\s+"b{64}"/);
    assert.match(
      rb,
      /url "https:\/\/github\.com\/wantongwangelec-source\/drumaio-studio\/releases\/download\/v#\{version\}\/Drumaio\.Studio-#\{version\}-mac-#\{arch\}\.dmg"/,
    );
    assert.match(rb, /app "Drumaio Studio\.app"/);
    assert.match(rb, /postflight do/);
    assert.match(rb, /xattr[\s\S]*-dr[\s\S]*com\.apple\.quarantine/);
  });
});

describe("generateCaskFromArtifacts", () => {
  it("computes SHA-256 digests from macOS arm64 and x64 DMG artifacts", () => {
    const dir = mkdtempSync(join(tmpdir(), "drumaio-cask-"));
    try {
      const armBytes = Buffer.from("arm64-dmg-payload");
      const x64Bytes = Buffer.from("x64-dmg-payload");
      writeFileSync(join(dir, "Drumaio.Studio-0.3.1-mac-arm64.dmg"), armBytes);
      writeFileSync(join(dir, "Drumaio.Studio-0.3.1-mac-x64.dmg"), x64Bytes);
      const outPath = join(dir, "drumaio-studio.rb");

      generateCaskFromArtifacts({
        version: "0.3.1",
        repo: "wantongwangelec-source/drumaio-studio",
        artifactsDir: dir,
        outPath,
      });

      const content = readFileSync(outPath, "utf8");
      const armSha = createHash("sha256").update(armBytes).digest("hex");
      const x64Sha = createHash("sha256").update(x64Bytes).digest("hex");
      assert.match(content, new RegExp(armSha));
      assert.match(content, new RegExp(x64Sha));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("throws a descriptive error when an architecture DMG artifact is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "drumaio-cask-miss-"));
    try {
      writeFileSync(join(dir, "Drumaio.Studio-0.3.1-mac-arm64.dmg"), Buffer.from("only-arm"));
      assert.throws(
        () =>
          generateCaskFromArtifacts({
            version: "0.3.1",
            repo: "wantongwangelec-source/drumaio-studio",
            artifactsDir: dir,
            outPath: join(dir, "drumaio-studio.rb"),
          }),
        /macOS x64 DMG artifact missing/i,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
