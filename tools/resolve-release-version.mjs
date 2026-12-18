import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const STABLE_SEMVER_RE = /^(?:v)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * Parse a strict stable semver string (`X.Y.Z` or `vX.Y.Z`, matching `desktop/updater.cjs`).
 */
export function parseStableSemver(value) {
  const m = STABLE_SEMVER_RE.exec(String(value ?? "").trim());
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every(Number.isSafeInteger) ? parts : null;
}

/**
 * Compare two `[major, minor, patch]` tuples (`-1 | 0 | 1`).
 */
export function compareSemver(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

/**
 * Compute the release version, tag name, and publish flags for the current workflow event.
 */
export function resolveReleasePlan({
  eventName,
  ref,
  refName,
  packageVersion,
  existingTags = [],
  publish = false,
}) {
  const pkgTuple = parseStableSemver(packageVersion);
  if (!pkgTuple) {
    throw new Error(`Invalid package.json version "${packageVersion}" (expected strict X.Y.Z)`);
  }
  const normalizedPkg = pkgTuple.join(".");

  if (String(ref || "").startsWith("refs/tags/")) {
    const expectedTag = `v${normalizedPkg}`;
    if (refName !== expectedTag) {
      throw new Error(`Tag "${refName}" must match package.json version (${expectedTag})`);
    }
    return {
      version: normalizedPkg,
      tag: expectedTag,
      shouldPackage: true,
      shouldPublish: true,
      createTag: false,
    };
  }

  if (eventName === "workflow_dispatch") {
    if (!publish) {
      return {
        version: normalizedPkg,
        tag: "",
        shouldPackage: true,
        shouldPublish: false,
        createTag: false,
      };
    }

    const tagSet = new Set(existingTags);
    const parsedTags = existingTags
      .map((t) => ({ tag: t, tuple: parseStableSemver(t) }))
      .filter((entry) => entry.tuple !== null)
      .sort((a, b) => compareSemver(a.tuple, b.tuple));

    let chosenTuple = pkgTuple;
    if (parsedTags.length > 0) {
      const highest = parsedTags[parsedTags.length - 1].tuple;
      if (compareSemver(pkgTuple, highest) <= 0) {
        chosenTuple = [highest[0], highest[1], highest[2] + 1];
      }
    }
    while (tagSet.has(`v${chosenTuple.join(".")}`)) {
      chosenTuple = [chosenTuple[0], chosenTuple[1], chosenTuple[2] + 1];
    }
    const version = chosenTuple.join(".");
    return {
      version,
      tag: `v${version}`,
      shouldPackage: true,
      shouldPublish: true,
      createTag: true,
    };
  }

  return {
    version: normalizedPkg,
    tag: "",
    shouldPackage: false,
    shouldPublish: false,
    createTag: false,
  };
}

/**
 * Stamp a validated `X.Y.Z` version into `package.json`.
 */
export function stampPackageVersion(pkgPath, version) {
  const parsed = parseStableSemver(version);
  if (!parsed) {
    throw new Error(`Invalid release version "${version}" (expected strict X.Y.Z)`);
  }
  const normalized = parsed.join(".");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  pkg.version = normalized;
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");
  return normalized;
}

function readGitTags(cwd) {
  const res = spawnSync("git", ["tag", "-l"], { cwd, encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(`git tag -l failed: ${res.stderr || res.status}`);
  }
  return res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const pkgPath = join(root, "package.json");
  const stampIdx = process.argv.indexOf("--stamp");
  if (stampIdx >= 0) {
    const target = process.argv[stampIdx + 1];
    const stamped = stampPackageVersion(pkgPath, target);
    console.log(`Stamped package.json version -> ${stamped}`);
    return;
  }

  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  const plan = resolveReleasePlan({
    eventName: process.env.GITHUB_EVENT_NAME || "",
    ref: process.env.GITHUB_REF || "",
    refName: process.env.GITHUB_REF_NAME || "",
    packageVersion: pkg.version,
    existingTags: readGitTags(root),
    publish: String(process.env.RELEASE_PUBLISH || "").trim().toLowerCase() === "true",
  });

  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      [
        `version=${plan.version}`,
        `tag=${plan.tag}`,
        `should_package=${plan.shouldPackage}`,
        `should_publish=${plan.shouldPublish}`,
        `create_tag=${plan.createTag}`,
      ].join("\n") + "\n",
      "utf8",
    );
  }
  console.log(JSON.stringify(plan));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
