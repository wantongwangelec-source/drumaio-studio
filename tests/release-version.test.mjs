import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  resolveReleasePlan,
  stampPackageVersion,
} from "../tools/resolve-release-version.mjs";
import {
  collectReleaseAssets,
  mergeSha256Sums,
  normalizeAssetName,
} from "../tools/local-release.mjs";

describe("resolveReleasePlan", () => {
  it("runs lightweight CI only (no packaging or publishing) on routine push to main and pull_request", () => {
    for (const eventName of ["push", "pull_request"]) {
      const plan = resolveReleasePlan({
        eventName,
        ref: "refs/heads/main",
        refName: "main",
        packageVersion: "0.3.0",
        existingTags: ["v0.1.0", "v0.3.0"],
      });
      assert.deepEqual(plan, {
        version: "0.3.0",
        tag: "",
        shouldPackage: false,
        shouldPublish: false,
        createTag: false,
      });
    }
  });

  it("packages without publishing on workflow_dispatch when publish is false", () => {
    const plan = resolveReleasePlan({
      eventName: "workflow_dispatch",
      ref: "refs/heads/main",
      refName: "main",
      packageVersion: "0.3.0",
      existingTags: ["v0.3.0"],
      publish: false,
    });
    assert.deepEqual(plan, {
      version: "0.3.0",
      tag: "",
      shouldPackage: true,
      shouldPublish: false,
      createTag: false,
    });
  });

  it("auto-increments patch above highest stable v* tag on workflow_dispatch when publish is true", () => {
    const plan = resolveReleasePlan({
      eventName: "workflow_dispatch",
      ref: "refs/heads/main",
      refName: "main",
      packageVersion: "0.3.0",
      existingTags: ["v0.1.0", "v0.2.2", "v0.3.0"],
      publish: true,
    });
    assert.deepEqual(plan, {
      version: "0.3.1",
      tag: "v0.3.1",
      shouldPackage: true,
      shouldPublish: true,
      createTag: true,
    });
  });

  it("honors manual minor or major bump in package.json on workflow_dispatch publish", () => {
    const plan = resolveReleasePlan({
      eventName: "workflow_dispatch",
      ref: "refs/heads/main",
      refName: "main",
      packageVersion: "0.4.0",
      existingTags: ["v0.3.0", "v0.3.5"],
      publish: true,
    });
    assert.deepEqual(plan, {
      version: "0.4.0",
      tag: "v0.4.0",
      shouldPackage: true,
      shouldPublish: true,
      createTag: true,
    });
  });

  it("ignores prerelease or non-semver tags when computing next patch on workflow_dispatch publish", () => {
    const plan = resolveReleasePlan({
      eventName: "workflow_dispatch",
      ref: "refs/heads/main",
      refName: "main",
      packageVersion: "0.3.0",
      existingTags: ["v0.3.0", "v0.3.1-beta.1", "notes", "v99.0"],
      publish: true,
    });
    assert.deepEqual(plan, {
      version: "0.3.1",
      tag: "v0.3.1",
      shouldPackage: true,
      shouldPublish: true,
      createTag: true,
    });
  });

  it("uses package.json version on workflow_dispatch publish when no stable tags exist", () => {
    const plan = resolveReleasePlan({
      eventName: "workflow_dispatch",
      ref: "refs/heads/main",
      refName: "main",
      packageVersion: "0.3.0",
      existingTags: [],
      publish: true,
    });
    assert.deepEqual(plan, {
      version: "0.3.0",
      tag: "v0.3.0",
      shouldPackage: true,
      shouldPublish: true,
      createTag: true,
    });
  });

  it("packages and publishes without creating a new tag on matching v* tag push and rejects mismatches", () => {
    const plan = resolveReleasePlan({
      eventName: "push",
      ref: "refs/tags/v0.4.0",
      refName: "v0.4.0",
      packageVersion: "0.4.0",
      existingTags: ["v0.3.0", "v0.4.0"],
    });
    assert.deepEqual(plan, {
      version: "0.4.0",
      tag: "v0.4.0",
      shouldPackage: true,
      shouldPublish: true,
      createTag: false,
    });

    assert.throws(
      () =>
        resolveReleasePlan({
          eventName: "push",
          ref: "refs/tags/v0.4.1",
          refName: "v0.4.1",
          packageVersion: "0.4.0",
          existingTags: ["v0.4.1"],
        }),
      /must match package\.json/i,
    );
  });
});

describe("stampPackageVersion", () => {
  it("writes the resolved semver into package.json preserving trailing newline", () => {
    const dir = mkdtempSync(join(tmpdir(), "drumaio-ver-"));
    try {
      const pkgPath = join(dir, "package.json");
      writeFileSync(pkgPath, '{\n  "name": "drumaio-desktop",\n  "version": "0.3.0"\n}\n', "utf8");
      stampPackageVersion(pkgPath, "0.3.1");
      const raw = readFileSync(pkgPath, "utf8");
      assert.equal(raw.endsWith("\n"), true);
      assert.equal(JSON.parse(raw).version, "0.3.1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("release workflow quota guardrails", () => {
  it("gates the 4-platform build matrix behind lightweight Ubuntu CI and enables caches + non-release cancellation", () => {
    const workflow = readFileSync(resolve(".github/workflows/release.yml"), "utf8").replace(/\r\n/g, "\n");
    assert.match(workflow, /cancel-in-progress:\s*\$\{\{\s*!startsWith\(github\.ref,\s*'refs\/tags\/'\)\s*&&\s*github\.event_name\s*!=\s*'workflow_dispatch'\s*\}\}/);
    assert.match(workflow, /^\s{2}ci:\n[\s\S]*?runs-on:\s*ubuntu-22\.04/m);
    assert.match(workflow, /should_package:\s*\$\{\{\s*steps\.resolve\.outputs\.should_package\s*\}\}/);
    assert.match(workflow, /^\s{2}build:\n\s{4}needs:\s*ci\n\s{4}if:\s*needs\.ci\.outputs\.should_package\s*==\s*'true'/m);
    for (const os of ["windows-latest", "macos-15-intel", "macos-latest", "ubuntu-22.04"]) {
      assert.match(workflow, new RegExp(`os:\\s*${os.replace(".", "\\.")}`));
    }
    assert.match(workflow, /uses:\s*actions\/cache@v4/);
    assert.match(workflow, /DRUMAIO_UV_CACHE_DIR/);
    assert.match(workflow, /retention-days:\s*1\b/);
    assert.match(workflow, /^\s{2}publish:\n\s{4}if:\s*needs\.ci\.outputs\.should_publish\s*==\s*'true'\n\s{4}needs:\s*\[ci,\s*build\]/m);
    assert.match(workflow, /actions:\s*write/);
    assert.match(workflow, /actions\/artifacts\/\$id/);
  });
});

describe("local release helper", () => {
  it("normalizes spaces to dots, collects only release packages for the target version, and merges SHA256SUMS", () => {
    assert.equal(
      normalizeAssetName("Drumaio Studio-0.3.2-mac-arm64.dmg"),
      "Drumaio.Studio-0.3.2-mac-arm64.dmg",
    );
    const dir = mkdtempSync(join(tmpdir(), "drumaio-local-rel-"));
    try {
      writeFileSync(join(dir, "Drumaio Studio-0.3.2-mac-arm64.dmg"), "dmg-bytes");
      writeFileSync(join(dir, "Drumaio Studio-0.3.2-mac-arm64.zip"), "zip-bytes");
      writeFileSync(join(dir, "Drumaio Studio-0.3.2-mac-arm64.dmg.blockmap"), "ignore-me");
      writeFileSync(join(dir, "Drumaio Studio-0.3.1-mac-arm64.dmg"), "old-version");
      writeFileSync(join(dir, "builder-effective-config.yaml"), "yaml");

      const assets = collectReleaseAssets(dir, "0.3.2");
      assert.deepEqual(
        assets.map((a) => a.normalizedName),
        ["Drumaio.Studio-0.3.2-mac-arm64.dmg", "Drumaio.Studio-0.3.2-mac-arm64.zip"],
      );

      const merged = mergeSha256Sums(
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  Drumaio.Studio-0.3.2-win-x64.exe\n" +
        "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb  Drumaio.Studio-0.3.2-mac-arm64.dmg\n",
        [
          { name: "Drumaio.Studio-0.3.2-mac-arm64.dmg", sha256: "1111111111111111111111111111111111111111111111111111111111111111" },
          { name: "Drumaio.Studio-0.3.2-mac-arm64.zip", sha256: "2222222222222222222222222222222222222222222222222222222222222222" },
        ],
      );
      assert.equal(
        merged,
        "1111111111111111111111111111111111111111111111111111111111111111  Drumaio.Studio-0.3.2-mac-arm64.dmg\n" +
        "2222222222222222222222222222222222222222222222222222222222222222  Drumaio.Studio-0.3.2-mac-arm64.zip\n" +
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  Drumaio.Studio-0.3.2-win-x64.exe\n",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
