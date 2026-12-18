#!/usr/bin/env node
// Generate (and optionally Ed25519-sign / verify) a dual-channel Drumaio Studio release manifest (`latest.json`).
// Usage:
//   node tools/generate-release-manifest.mjs --version 0.4.0 --artifacts artifacts --out artifacts/latest.json \
//     --repo wantongwangelec-source/drumaio-studio --cn-base-url https://dl-cn.wantongwang-elec.com
//   node tools/generate-release-manifest.mjs --keygen --out manifest-signing-keys
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const MANIFEST_SCHEMA = "drumaio-release-manifest-v1";
export const DEFAULT_REPO = "wantongwangelec-source/drumaio-studio";
export const DEFAULT_DOWNLOAD_PAGE_URL = "https://wantongwang-elec.com/drummer/download/studio/";

const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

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

export function classifyAssetKey(filename) {
  const normalized = String(filename || "").trim().replaceAll(" ", ".");
  const m = /^Drumaio\.Studio-[^-]+-(win|mac|linux)-(x64|x86_64|amd64|arm64)(-portable)?\.(exe|dmg|zip|AppImage|deb)$/i.exec(
    normalized,
  );
  if (!m) return null;
  const os = m[1].toLowerCase();
  const rawArch = m[2].toLowerCase();
  const arch = rawArch === "x86_64" || rawArch === "amd64" ? "x64" : rawArch;
  const portable = Boolean(m[3]);
  const ext = m[4].toLowerCase();
  if (os === "win" && ext === "exe") {
    return portable ? `win-${arch}-portable` : `win-${arch}-nsis`;
  }
  if (os === "mac" && (ext === "dmg" || ext === "zip")) {
    return `mac-${arch}-${ext}`;
  }
  if (os === "linux" && (ext === "appimage" || ext === "deb")) {
    return `linux-${arch}-${ext}`;
  }
  return null;
}

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return "[" + value.map(canonicalJson).join(",") + "]";
  }
  if (value && typeof value === "object") {
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value);
}

export function canonicalManifestPayload(manifest) {
  const copy = {};
  for (const [k, v] of Object.entries(manifest || {})) {
    if (k === "signature") continue;
    copy[k] = v;
  }
  return canonicalJson(copy);
}

export function signManifest(manifest, privateKeyPem) {
  const payload = canonicalManifestPayload(manifest);
  const sig = sign(null, Buffer.from(payload, "utf8"), privateKeyPem).toString("base64");
  return { ...manifest, signature: sig };
}

export function verifyManifestSignature(manifest, publicKeyPem) {
  if (!manifest || typeof manifest !== "object" || typeof manifest.signature !== "string" || !manifest.signature) {
    return false;
  }
  if (typeof publicKeyPem !== "string" || !publicKeyPem.trim()) {
    return false;
  }
  try {
    const payload = canonicalManifestPayload(manifest);
    return verify(null, Buffer.from(payload, "utf8"), publicKeyPem, Buffer.from(manifest.signature, "base64"));
  } catch {
    return false;
  }
}

function normalizeBaseUrl(raw) {
  const trimmed = String(raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  const u = new URL(trimmed);
  if (u.protocol !== "https:") {
    throw new Error(`Mirror base URL must use https: (${raw})`);
  }
  return u.origin + u.pathname.replace(/\/+$/, "");
}

export function buildReleaseManifest({
  version,
  repo = DEFAULT_REPO,
  files = [],
  cnBaseUrl = "",
  downloadPageUrl = DEFAULT_DOWNLOAD_PAGE_URL,
  releasedAt = new Date().toISOString(),
  notes = "",
  signedMac = false,
  signedWin = false,
}) {
  const ver = String(version ?? "").trim().replace(/^v/, "");
  if (!SEMVER_RE.test(ver)) {
    throw new Error(`Invalid release version "${version}" (expected X.Y.Z)`);
  }
  const slug = String(repo ?? "").trim();
  if (!REPO_RE.test(slug)) {
    throw new Error(`Invalid repository "${repo}" (expected owner/name)`);
  }
  const cnOrigin = normalizeBaseUrl(cnBaseUrl);
  const tag = `v${ver}`;
  const assets = {};

  for (const item of files) {
    const name = String(item.name || "").trim().replaceAll(" ", ".");
    const key = classifyAssetKey(name);
    if (!key) continue;
    const size = Number(item.size);
    const sha256 = String(item.sha256 || "").trim().toLowerCase();
    if (!Number.isSafeInteger(size) || size < 2) {
      throw new Error(`Invalid file size for ${name}: ${item.size}`);
    }
    if (!SHA256_RE.test(sha256)) {
      throw new Error(`Invalid SHA-256 for ${name}: ${item.sha256}`);
    }
    const urls = [];
    if (cnOrigin) {
      urls.push({
        region: "cn",
        url: `${cnOrigin}/releases/${tag}/${encodeURIComponent(name)}`,
      });
    }
    urls.push({
      region: "global",
      url: `https://github.com/${slug}/releases/download/${tag}/${encodeURIComponent(name)}`,
    });
    assets[key] = { name, size, sha256, urls };
  }

  const orderedAssets = {};
  for (const k of Object.keys(assets).sort()) {
    orderedAssets[k] = assets[k];
  }

  const manifest = {
    schema: MANIFEST_SCHEMA,
    version: ver,
    tag,
    repo: slug,
    releasedAt,
    releaseUrl: `https://github.com/${slug}/releases/tag/${tag}`,
    downloadPageUrl: String(downloadPageUrl || DEFAULT_DOWNLOAD_PAGE_URL),
    signing: {
      macNotarized: Boolean(signedMac),
      winSigned: Boolean(signedWin),
    },
    assets: orderedAssets,
  };
  if (notes) manifest.notes = String(notes);
  return manifest;
}

export function generateManifestFromArtifacts({
  version,
  repo = DEFAULT_REPO,
  artifactsDir,
  outPath,
  cnBaseUrl = "",
  downloadPageUrl = DEFAULT_DOWNLOAD_PAGE_URL,
  releasedAt = new Date().toISOString(),
  privateKeyPem = "",
  signedMac = false,
  signedWin = false,
}) {
  const entries = readdirSync(artifactsDir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const key = classifyAssetKey(entry.name);
    if (!key) continue;
    const fullPath = join(artifactsDir, entry.name);
    files.push({
      name: entry.name.replaceAll(" ", "."),
      size: statSync(fullPath).size,
      sha256: sha256File(fullPath),
    });
  }
  if (files.length === 0) {
    throw new Error(`No release binaries found in ${artifactsDir}`);
  }
  let manifest = buildReleaseManifest({
    version,
    repo,
    files,
    cnBaseUrl,
    downloadPageUrl,
    releasedAt,
    signedMac,
    signedWin,
  });
  if (privateKeyPem && privateKeyPem.trim()) {
    manifest = signManifest(manifest, privateKeyPem);
  }
  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  }
  return manifest;
}

function readPackageDefaults() {
  try {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    return {
      repo: pkg?.drumaioUpdate?.repo || DEFAULT_REPO,
      downloadPageUrl: pkg?.drumaioUpdate?.releasePageUrl || DEFAULT_DOWNLOAD_PAGE_URL,
    };
  } catch {
    return { repo: DEFAULT_REPO, downloadPageUrl: DEFAULT_DOWNLOAD_PAGE_URL };
  }
}

function parseArg(argv, flag) {
  const idx = argv.indexOf(flag);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--keygen")) {
    const outDir = resolve(parseArg(argv, "--out") || "manifest-signing-keys");
    mkdirSync(outDir, { recursive: true });
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const privPath = join(outDir, "update-private.pem");
    const pubPath = join(outDir, "update-public.pem");
    writeFileSync(privPath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    writeFileSync(pubPath, publicKey.export({ type: "spki", format: "pem" }), { mode: 0o644 });
    console.log(`Generated Ed25519 release manifest keypair:\n  Private (keep secret, add to GitHub Secrets): ${privPath}\n  Public (embed in package.json / assets):      ${pubPath}`);
    return;
  }

  if (argv.includes("--verify")) {
    const manifestPath = parseArg(argv, "--manifest") || "artifacts/latest.json";
    const pubPath = parseArg(argv, "--public-key");
    if (!pubPath || !existsSync(pubPath)) {
      throw new Error("Provide --public-key <path> to verify a manifest signature");
    }
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const ok = verifyManifestSignature(manifest, readFileSync(pubPath, "utf8"));
    if (!ok) {
      throw new Error(`Manifest signature verification FAILED for ${manifestPath}`);
    }
    console.log(`Verified manifest signature OK: ${manifestPath} (v${manifest.version})`);
    return;
  }

  const defaults = readPackageDefaults();
  const version = parseArg(argv, "--version");
  const artifactsDir = parseArg(argv, "--artifacts") || "artifacts";
  const outPath = parseArg(argv, "--out") || join(artifactsDir, "latest.json");
  const repo = parseArg(argv, "--repo") || defaults.repo;
  const cnBaseUrl = parseArg(argv, "--cn-base-url") ?? process.env.CN_MIRROR_BASE_URL ?? "";
  const downloadPageUrl = parseArg(argv, "--download-page-url") || defaults.downloadPageUrl;
  const signKeyFile = parseArg(argv, "--sign-key-file");
  const signKeyEnv = parseArg(argv, "--sign-key-env") || "UPDATE_MANIFEST_SIGNING_KEY_PEM";
  const privateKeyPem = signKeyFile
    ? readFileSync(signKeyFile, "utf8")
    : String(process.env[signKeyEnv] || "").trim();

  const manifest = generateManifestFromArtifacts({
    version,
    repo,
    artifactsDir,
    outPath,
    cnBaseUrl,
    downloadPageUrl,
    privateKeyPem,
    signedMac: argv.includes("--signed-mac"),
    signedWin: argv.includes("--signed-win"),
  });
  console.log(
    `Generated release manifest -> ${outPath} (v${manifest.version}, ${Object.keys(manifest.assets).length} asset(s), signed=${Boolean(manifest.signature)})`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main();
}
