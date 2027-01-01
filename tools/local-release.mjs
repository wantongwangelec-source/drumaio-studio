// 本机直传 GitHub Releases（绕过 GitHub Actions Storage / 分钟数限额）：
//   node tools/local-release.mjs --version 0.3.2                 # 打包本机平台 + 冒烟验证 + 上传到 v0.3.2 Draft Release
//   node tools/local-release.mjs --version 0.3.2 --publish       # 同上，并在上传完成后将 Draft Release 转为正式发布
//   node tools/local-release.mjs --version 0.3.2 --no-upload     # 仅打包与生成规范文件名/SHA256SUMS，不上传
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  parseStableSemver,
  resolveReleasePlan,
  stampPackageVersion,
} from "./resolve-release-version.mjs";
import { generateManifestFromArtifacts, signManifest } from "./generate-release-manifest.mjs";

const RELEASE_EXTS = new Set([".exe", ".dmg", ".zip", ".appimage", ".deb"]);

export function normalizeAssetName(filename) {
  return String(filename || "").replaceAll(" ", ".");
}

export function collectReleaseAssets(distDir, version) {
  const normalizedVer = parseStableSemver(version)?.join(".");
  if (!normalizedVer) {
    throw new Error(`Invalid release version "${version}" (expected X.Y.Z)`);
  }
  const needle = `-${normalizedVer}-`;
  const entries = readdirSync(distDir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = extname(entry.name).toLowerCase();
    if (!RELEASE_EXTS.has(ext)) continue;
    if (!entry.name.includes(needle)) continue;
    const fullPath = join(distDir, entry.name);
    results.push({
      sourcePath: fullPath,
      originalName: entry.name,
      normalizedName: normalizeAssetName(entry.name),
    });
  }
  results.sort((a, b) => a.normalizedName.localeCompare(b.normalizedName));
  return results;
}

export function sha256File(filePath) {
  const hash = createHash("sha256");
  const fd = openSync(filePath, "r");
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead = 0;
    while ((bytesRead = readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

export function mergeSha256Sums(existingText, entries) {
  const byName = new Map();
  for (const line of String(existingText || "").split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})\s{2}(.+)$/.exec(line.trim());
    if (match) {
      byName.set(match[2].trim(), match[1].toLowerCase());
    }
  }
  for (const item of entries) {
    byName.set(item.name, String(item.sha256).toLowerCase());
  }
  const sortedNames = [...byName.keys()].sort((a, b) => a.localeCompare(b));
  return sortedNames.map((name) => `${byName.get(name)}  ${name}`).join("\n") + (sortedNames.length ? "\n" : "");
}

function runChecked(command, args, options = {}) {
  const res = spawnSync(command, args, { stdio: "inherit", ...options });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${command} ${args.join(" ")}`);
  }
}

function readGitTags(cwd) {
  const res = spawnSync("git", ["tag", "-l"], { cwd, encoding: "utf8" });
  if (res.status !== 0) return [];
  return res.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function parseArg(argv, flag) {
  const idx = argv.indexOf(flag);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function buildReleaseNotes(tag) {
  return [
    `Drumaio drum score workstation (${tag}). On first launch, Studio automatically prepares a private Python environment for its local backend.`,
    "",
    "**Downloads & Gatekeeper / SmartScreen notes**:",
    "- **macOS (Apple Silicon / Intel)**: Ad-hoc signed (not Apple-notarized). After dragging **Drumaio Studio.app** to **Applications**, if macOS blocks launch, allow it in **System Settings → Privacy & Security → Open Anyway**, or run:",
    "  ```sh",
    '  xattr -dr com.apple.quarantine "/Applications/Drumaio Studio.app"',
    "  ```",
    "- **Windows**: Installer & portable `.exe` (unsigned local build: SmartScreen → *More info* → *Run anyway*).",
    "- **Linux**: AppImage / DEB, plus `SHA256SUMS.txt` verification and SHA-256 verified in-app updates.",
    "",
    "See `docs/RELEASE.md` and `FORMAT-SUPPORT.md`.",
    "",
  ].join("\n");
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const argv = process.argv.slice(2);
  const pkgPath = join(root, "package.json");
  const originalPkgRaw = readFileSync(pkgPath, "utf8");
  const pkg = JSON.parse(originalPkgRaw);

  const requestedVersion = parseArg(argv, "--version");
  const arch = parseArg(argv, "--arch") || process.arch;
  const repo = parseArg(argv, "--repo") || pkg?.drumaioUpdate?.repo || "wantongwangelec-source/drumaio-studio";
  const cnBaseUrl = parseArg(argv, "--cn-base-url") ?? process.env.CN_MIRROR_BASE_URL ?? "";
  const skipSmoke = argv.includes("--skip-smoke");
  const noUpload = argv.includes("--no-upload");
  const shouldPublish = argv.includes("--publish");

  const version = requestedVersion
    ? parseStableSemver(requestedVersion)?.join(".")
    : resolveReleasePlan({
        eventName: "workflow_dispatch",
        ref: "refs/heads/main",
        refName: "main",
        packageVersion: pkg.version,
        existingTags: readGitTags(root),
        publish: true,
      }).version;
  if (!version) {
    throw new Error(`Invalid --version "${requestedVersion}" (expected X.Y.Z)`);
  }
  const tag = `v${version}`;
  const distDir = join(root, "dist");
  const stageDir = mkdtempSync(join(tmpdir(), `drumaio-release-${version}-`));

  try {
    stampPackageVersion(pkgPath, version);
    console.log(`Packaging Drumaio Studio ${version} (${process.platform}-${arch})...`);
    runChecked(process.execPath, [join(root, "tools/dist.mjs"), "--publish", "never", `--${arch}`], { cwd: root });

    if (!skipSmoke) {
      console.log("Running packaged first-launch smoke test...");
      runChecked(process.execPath, [join(root, "tools/smoke-package.mjs")], { cwd: root });
    }

    const assets = collectReleaseAssets(distDir, version);
    if (assets.length === 0) {
      throw new Error(`No release packages found in ${distDir} for version ${version}`);
    }

    const uploadPaths = [];
    const newChecksums = [];
    for (const asset of assets) {
      const stagedPath = join(stageDir, asset.normalizedName);
      copyFileSync(asset.sourcePath, stagedPath);
      const digest = sha256File(stagedPath);
      const mb = (statSync(stagedPath).size / (1024 * 1024)).toFixed(1);
      console.log(`Prepared ${asset.normalizedName} (${mb} MB, sha256: ${digest.slice(0, 12)}...)`);
      uploadPaths.push(stagedPath);
      newChecksums.push({ name: asset.normalizedName, sha256: digest });
    }

    if (noUpload) {
      const sumsPath = join(stageDir, "SHA256SUMS.txt");
      writeFileSync(sumsPath, mergeSha256Sums("", newChecksums), "utf8");
      console.log(`Local build complete (--no-upload). Staged files in ${stageDir}`);
      return;
    }

    const existsCheck = spawnSync("gh", ["release", "view", tag, "--repo", repo], {
      cwd: root,
      stdio: "ignore",
    });
    const releaseExists = existsCheck.status === 0;

    let existingSums = "";
    if (releaseExists) {
      const dlDir = join(stageDir, "existing");
      const dl = spawnSync(
        "gh",
        ["release", "download", tag, "--repo", repo, "-p", "SHA256SUMS.txt", "-D", dlDir],
        { cwd: root, stdio: "ignore" },
      );
      const existingSumsPath = join(dlDir, "SHA256SUMS.txt");
      if (dl.status === 0 && existsSync(existingSumsPath)) {
        existingSums = readFileSync(existingSumsPath, "utf8");
      }
    }

    const sumsPath = join(stageDir, "SHA256SUMS.txt");
    writeFileSync(sumsPath, mergeSha256Sums(existingSums, newChecksums), "utf8");
    uploadPaths.push(sumsPath);

    const manifestPath = join(stageDir, "latest.json");
    generateManifestFromArtifacts({
      version,
      repo,
      artifactsDir: stageDir,
      outPath: manifestPath,
      cnBaseUrl,
      privateKeyPem: String(process.env.UPDATE_MANIFEST_SIGNING_KEY_PEM || "").trim(),
    });
    if (releaseExists) {
      const dlDir = join(stageDir, "existing");
      const dlManifest = spawnSync(
        "gh",
        ["release", "download", tag, "--repo", repo, "-p", "latest.json", "-D", dlDir],
        { cwd: root, stdio: "ignore" },
      );
      const existingManifestPath = join(dlDir, "latest.json");
      if (dlManifest.status === 0 && existsSync(existingManifestPath)) {
        const oldManifest = JSON.parse(readFileSync(existingManifestPath, "utf8"));
        const newManifest = JSON.parse(readFileSync(manifestPath, "utf8"));
        if (oldManifest?.platforms && newManifest?.platforms) {
          const merged = { ...newManifest, platforms: { ...oldManifest.platforms, ...newManifest.platforms } };
          delete merged.signature;
          const pem = String(process.env.UPDATE_MANIFEST_SIGNING_KEY_PEM || "").trim();
          const finalManifest = pem ? signManifest(merged, pem) : merged;
          writeFileSync(manifestPath, JSON.stringify(finalManifest, null, 2) + "\n", "utf8");
        }
      }
    }
    uploadPaths.push(manifestPath);

    if (!releaseExists) {
      const notesPath = join(stageDir, "release-notes.md");
      writeFileSync(notesPath, buildReleaseNotes(tag), "utf8");
      const createArgs = [
        "release",
        "create",
        tag,
        ...uploadPaths,
        "--repo",
        repo,
        "--title",
        `Drumaio Studio ${tag}`,
        "--notes-file",
        notesPath,
      ];
      if (!shouldPublish) createArgs.push("--draft");
      runChecked("gh", createArgs, { cwd: root });
    } else {
      runChecked("gh", ["release", "upload", tag, ...uploadPaths, "--repo", repo, "--clobber"], { cwd: root });
      if (shouldPublish) {
        runChecked("gh", ["release", "edit", tag, "--repo", repo, "--draft=false"], { cwd: root });
      }
    }

    console.log(
      shouldPublish
        ? `Published GitHub Release ${tag} (${repo})`
        : `Uploaded to Draft GitHub Release ${tag} (${repo}). Upload remaining platforms or run with --publish when ready.`,
    );
  } finally {
    writeFileSync(pkgPath, originalPkgRaw, "utf8");
    if (!noUpload) {
      rmSync(stageDir, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
