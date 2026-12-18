#!/usr/bin/env node
// Upload Drumaio Studio release artifacts and latest.json to Cloudflare R2 (zero egress fee S3-compatible storage).
// Uses Node.js built-in crypto + https (zero external packages required).
//
// Required env vars:
//   R2_ACCESS_KEY_ID
//   R2_SECRET_ACCESS_KEY
//   R2_BUCKET
//   R2_ACCOUNT_ID   (or R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com)
//
// Optional env vars:
//   R2_PREFIX       (default: releases)
import { createHash, createHmac } from "node:crypto";
import { createReadStream, readdirSync, statSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function contentTypeFor(filename) {
  const ext = extname(String(filename || "")).toLowerCase();
  if (ext === ".json") return "application/json; charset=utf-8";
  if (ext === ".txt" || ext === ".rb") return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

export function buildR2UploadPlan(artifactsDir, tag, prefix = "releases") {
  const cleanPrefix = String(prefix || "").replace(/^\/+|\/+$/g, "");
  const versionPrefix = cleanPrefix ? `${cleanPrefix}/${tag}` : tag;
  const entries = readdirSync(artifactsDir, { withFileTypes: true })
    .filter((d) => d.isFile())
    .sort((a, b) => a.name.localeCompare(b.name));

  const plan = [];
  for (const entry of entries) {
    const localPath = join(artifactsDir, entry.name);
    plan.push({
      localPath,
      name: entry.name,
      key: `${versionPrefix}/${entry.name}`,
      cacheControl: "public, max-age=31536000, immutable",
      contentType: contentTypeFor(entry.name),
    });
    if (entry.name === "latest.json" || entry.name === "SHA256SUMS.txt" || entry.name === "drumaio-studio.rb") {
      plan.push({
        localPath,
        name: entry.name,
        key: cleanPrefix ? `${cleanPrefix}/${entry.name}` : entry.name,
        cacheControl: "public, max-age=300",
        contentType: contentTypeFor(entry.name),
      });
    }
  }
  return plan;
}

export function resolveR2Endpoint({ accountId = "", endpoint = "" } = {}) {
  const explicit = String(endpoint || "").trim().replace(/\/+$/, "");
  if (explicit) {
    return /^https?:\/\//i.test(explicit) ? explicit : `https://${explicit}`;
  }
  const acct = String(accountId || "").trim();
  if (!acct) {
    throw new Error("Missing R2_ACCOUNT_ID or R2_ENDPOINT");
  }
  return `https://${acct}.r2.cloudflarestorage.com`;
}

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key, data) {
  return createHmac("sha256", key).update(data).digest();
}

function encodeRfc3986Path(pathname) {
  return pathname
    .split("/")
    .map((seg) => encodeURIComponent(decodeURIComponent(seg)).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()))
    .join("/");
}

export function createSigV4Headers({
  method = "PUT",
  url,
  accessKeyId,
  secretAccessKey,
  contentType = "application/octet-stream",
  cacheControl = "public, max-age=31536000, immutable",
  contentLength = 0,
  region = "auto",
  service = "s3",
  now = new Date(),
}) {
  const parsed = new URL(url);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = "UNSIGNED-PAYLOAD";

  const canonicalHeadersMap = {
    "cache-control": cacheControl,
    "content-type": contentType,
    host: parsed.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  const signedHeaderKeys = Object.keys(canonicalHeadersMap).sort();
  const canonicalHeaders = signedHeaderKeys.map((k) => `${k}:${canonicalHeadersMap[k]}\n`).join("");
  const signedHeaders = signedHeaderKeys.join(";");

  const canonicalRequest = [
    method.toUpperCase(),
    encodeRfc3986Path(parsed.pathname),
    parsed.search ? parsed.search.slice(1) : "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");

  return {
    host: parsed.host,
    "content-type": contentType,
    "content-length": String(contentLength),
    "cache-control": cacheControl,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

function putFileToR2({ endpoint, bucket, item, accessKeyId, secretAccessKey }) {
  const size = statSync(item.localPath).size;
  const encodedKey = item.key
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
  const targetUrl = `${endpoint}/${encodeURIComponent(bucket)}/${encodedKey}`;
  const headers = createSigV4Headers({
    method: "PUT",
    url: targetUrl,
    accessKeyId,
    secretAccessKey,
    contentType: item.contentType,
    cacheControl: item.cacheControl,
    contentLength: size,
  });

  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpsRequest(targetUrl, { method: "PUT", headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        if (body.length < 2000) body += chunk;
      });
      res.on("end", () => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          resolvePromise();
        } else {
          rejectPromise(new Error(`R2 upload failed for ${item.key}: HTTP ${res.statusCode} ${body.trim()}`));
        }
      });
    });
    req.on("error", rejectPromise);
    const stream = createReadStream(item.localPath);
    stream.on("error", (err) => {
      req.destroy(err);
      rejectPromise(err);
    });
    stream.pipe(req);
  });
}

async function uploadToR2({ artifactsDir, tag, prefix, dryRun = false }) {
  const plan = buildR2UploadPlan(artifactsDir, tag, prefix);
  if (plan.length === 0) {
    throw new Error(`No release artifacts found in ${artifactsDir}`);
  }
  if (dryRun) {
    for (const item of plan) {
      console.log(`[dry-run] ${item.name} -> ${item.key} (${item.cacheControl})`);
    }
    return;
  }

  const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || "").trim();
  const bucket = String(process.env.R2_BUCKET || "").trim();
  const endpoint = resolveR2Endpoint({
    accountId: process.env.R2_ACCOUNT_ID,
    endpoint: process.env.R2_ENDPOINT,
  });
  if (!accessKeyId || !secretAccessKey || !bucket) {
    throw new Error("Missing required R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, or R2_BUCKET");
  }

  for (const item of plan) {
    const sizeMb = (statSync(item.localPath).size / (1024 * 1024)).toFixed(1);
    console.log(`Uploading ${item.name} (${sizeMb} MB) -> r2://${bucket}/${item.key}`);
    let lastErr;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        await putFileToR2({ endpoint, bucket, item, accessKeyId, secretAccessKey });
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (attempt < 3) {
          console.warn(`Retry ${attempt}/3 for ${item.key}: ${err.message}`);
          await new Promise((r) => setTimeout(r, attempt * 2000));
        }
      }
    }
    if (lastErr) throw lastErr;
  }
}

function parseArg(argv, flag) {
  const idx = argv.indexOf(flag);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

async function main() {
  const argv = process.argv.slice(2);
  const artifactsDir = parseArg(argv, "--artifacts");
  const tag = parseArg(argv, "--tag");
  const prefix = parseArg(argv, "--prefix") || process.env.R2_PREFIX || "releases";
  const dryRun = argv.includes("--dry-run");
  if (!artifactsDir || !tag) {
    throw new Error("Usage: node tools/sync-r2.mjs --artifacts <dir> --tag <vX.Y.Z> [--prefix releases] [--dry-run]");
  }
  await uploadToR2({ artifactsDir, tag, prefix, dryRun });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
