import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

/**
 * Compute the lowercase hex SHA-256 digest of a file.
 */
export function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

/**
 * Render a dual-arch Homebrew Cask recipe for Drumaio Studio.
 */
export function renderHomebrewCask({ version, repo, arm64Sha256, x64Sha256 }) {
  const ver = String(version ?? "").trim().replace(/^v/, "");
  if (!SEMVER_RE.test(ver)) {
    throw new Error(`Invalid cask version "${version}" (expected X.Y.Z)`);
  }
  const slug = String(repo ?? "").trim();
  if (!REPO_RE.test(slug)) {
    throw new Error(`Invalid GitHub repository "${repo}" (expected owner/name)`);
  }
  const armSha = String(arm64Sha256 ?? "").trim().toLowerCase();
  const x64Sha = String(x64Sha256 ?? "").trim().toLowerCase();
  if (!SHA256_RE.test(armSha) || !SHA256_RE.test(x64Sha)) {
    throw new Error("Both arm64 and x64 SHA-256 digests are required");
  }

  return [
    'cask "drumaio-studio" do',
    '  arch arm: "arm64", intel: "x64"',
    "",
    `  version "${ver}"`,
    `  sha256 arm:   "${armSha}",`,
    `         intel: "${x64Sha}"`,
    "",
    `  url "https://github.com/${slug}/releases/download/v#{version}/Drumaio.Studio-#{version}-mac-#{arch}.dmg"`,
    '  name "Drumaio Studio"',
    '  desc "Bilingual drum score workbench with playback, VexFlow notation, and format conversion"',
    `  homepage "https://github.com/${slug}"`,
    "",
    "  livecheck do",
    "    url :url",
    "    strategy :github_latest",
    "  end",
    "",
    '  app "Drumaio Studio.app"',
    "",
    "  # Unsigned ad-hoc builds downloaded directly carry macOS quarantine metadata.",
    "  postflight do",
    "    system_command \"/usr/bin/xattr\",",
    '                   args: ["-dr", "com.apple.quarantine", "#{appdir}/Drumaio Studio.app"],',
    "                   sudo: false",
    "  end",
    "",
    "  zap trash: [",
    '    "~/Library/Application Support/Drumaio Studio",',
    '    "~/Library/Preferences/com.drumaio.studio.plist",',
    "  ]",
    "end",
    "",
  ].join("\n");
}

function findDmgArtifact(artifactsDir, version, arch) {
  const candidates = [
    join(artifactsDir, `Drumaio.Studio-${version}-mac-${arch}.dmg`),
    join(artifactsDir, `Drumaio Studio-${version}-mac-${arch}.dmg`),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`macOS ${arch} DMG artifact missing in ${artifactsDir} for version ${version}`);
}

/**
 * Compute SHA-256 checksums from built macOS DMG artifacts and write the Cask `.rb` file.
 */
export function generateCaskFromArtifacts({ version, repo, artifactsDir, outPath }) {
  const ver = String(version ?? "").trim().replace(/^v/, "");
  const armPath = findDmgArtifact(artifactsDir, ver, "arm64");
  const x64Path = findDmgArtifact(artifactsDir, ver, "x64");
  const content = renderHomebrewCask({
    version: ver,
    repo,
    arm64Sha256: sha256File(armPath),
    x64Sha256: sha256File(x64Path),
  });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, content, "utf8");
  return outPath;
}

function readDefaultRepo() {
  try {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    return pkg?.drumaioUpdate?.repo || "wantongwangelec-source/drumaio-studio";
  } catch {
    return "wantongwangelec-source/drumaio-studio";
  }
}

function parseArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 ? process.argv[idx + 1] : undefined;
}

function main() {
  const version = parseArg("--version");
  const artifactsDir = parseArg("--artifacts") || "artifacts";
  const outPath = parseArg("--out") || join(artifactsDir, "drumaio-studio.rb");
  const repo = parseArg("--repo") || readDefaultRepo();
  const written = generateCaskFromArtifacts({ version, repo, artifactsDir, outPath });
  console.log(`Generated Homebrew Cask -> ${written}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
