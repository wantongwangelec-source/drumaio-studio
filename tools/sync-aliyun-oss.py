#!/usr/bin/env python3
"""Upload Drumaio Studio release artifacts and latest.json to Aliyun OSS for Mainland China CDN delivery.

Required environment variables:
  ALIYUN_OSS_ACCESS_KEY_ID
  ALIYUN_OSS_ACCESS_KEY_SECRET
  ALIYUN_OSS_BUCKET
  ALIYUN_OSS_ENDPOINT   (e.g. oss-cn-shanghai.aliyuncs.com)

Optional:
  ALIYUN_OSS_PREFIX     (default: releases)
"""
from __future__ import annotations

import argparse
import mimetypes
import os
from pathlib import Path
import sys


def content_type_for(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".json":
        return "application/json; charset=utf-8"
    if suffix == ".txt" or suffix == ".rb":
        return "text/plain; charset=utf-8"
    guessed, _ = mimetypes.guess_type(path.name)
    return guessed or "application/octet-stream"


def build_upload_plan(artifacts_dir: Path, tag: str, prefix: str = "releases") -> list[tuple[Path, str, str]]:
    """Return list of (local_path, oss_object_key, cache_control)."""
    clean_prefix = prefix.strip("/")
    version_prefix = f"{clean_prefix}/{tag}" if clean_prefix else tag
    root_prefix = clean_prefix
    plan: list[tuple[Path, str, str]] = []

    for path in sorted(artifacts_dir.iterdir()):
        if not path.is_file():
            continue
        immutable_key = f"{version_prefix}/{path.name}"
        plan.append((path, immutable_key, "public, max-age=31536000, immutable"))
        if path.name in ("latest.json", "SHA256SUMS.txt", "drumaio-studio.rb"):
            root_key = f"{root_prefix}/{path.name}" if root_prefix else path.name
            plan.append((path, root_key, "public, max-age=300"))
    return plan


def upload_to_oss(artifacts_dir: Path, tag: str, prefix: str, dry_run: bool = False) -> None:
    plan = build_upload_plan(artifacts_dir, tag, prefix)
    if not plan:
        raise RuntimeError(f"No release artifacts found in {artifacts_dir}")

    if dry_run:
        for local_path, key, cache_control in plan:
            print(f"[dry-run] {local_path.name} -> {key} ({cache_control})")
        return

    import oss2  # type: ignore[import-not-found]

    access_key_id = os.environ["ALIYUN_OSS_ACCESS_KEY_ID"].strip()
    access_key_secret = os.environ["ALIYUN_OSS_ACCESS_KEY_SECRET"].strip()
    bucket_name = os.environ["ALIYUN_OSS_BUCKET"].strip()
    endpoint = os.environ["ALIYUN_OSS_ENDPOINT"].strip()
    if not endpoint.startswith("https://") and not endpoint.startswith("http://"):
        endpoint = "https://" + endpoint

    auth = oss2.Auth(access_key_id, access_key_secret)
    bucket = oss2.Bucket(auth, endpoint, bucket_name)

    for local_path, key, cache_control in plan:
        headers = {
            "Cache-Control": cache_control,
            "Content-Type": content_type_for(local_path),
        }
        size_mb = local_path.stat().st_size / (1024 * 1024)
        print(f"Uploading {local_path.name} ({size_mb:.1f} MB) -> oss://{bucket_name}/{key}")
        oss2.resumable_upload(
            bucket,
            key,
            str(local_path),
            multipart_threshold=10 * 1024 * 1024,
            part_size=5 * 1024 * 1024,
            num_threads=4,
            headers=headers,
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Sync Drumaio Studio release artifacts to Aliyun OSS")
    parser.add_argument("--artifacts", required=True, help="Directory containing release artifacts")
    parser.add_argument("--tag", required=True, help="Release tag (e.g. v0.4.0)")
    parser.add_argument("--prefix", default=os.environ.get("ALIYUN_OSS_PREFIX", "releases"))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    upload_to_oss(Path(args.artifacts), args.tag, args.prefix, dry_run=args.dry_run)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
