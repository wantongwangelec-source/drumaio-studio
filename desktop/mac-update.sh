#!/bin/sh
set -eu

TARGET=""
CANDIDATE=""
BACKUP=""
STATUS=""
NONCE=""
VERSION=""
SIZE=""
SHA256=""
PARENT_PID="0"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --target) TARGET="$2"; shift 2 ;;
    --candidate) CANDIDATE="$2"; shift 2 ;;
    --backup) BACKUP="$2"; shift 2 ;;
    --status) STATUS="$2"; shift 2 ;;
    --nonce) NONCE="$2"; shift 2 ;;
    --version) VERSION="$2"; shift 2 ;;
    --size) SIZE="$2"; shift 2 ;;
    --sha256) SHA256="$2"; shift 2 ;;
    --parent-pid) PARENT_PID="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

escape_json() {
  printf '%s' "$1" | tr '\r\n' '  ' | sed 's/\\/\\\\/g; s/"/\\"/g'
}

record_state() {
  state="$1"
  msg="${2:-}"
  [ -n "$STATUS" ] || return 0
  tmp="${STATUS}.tmp.$$"
  printf '{"status":"%s","message":"%s","version":"%s","nonce":"%s","helperPid":%s}\n' \
    "$(escape_json "$state")" \
    "$(escape_json "$msg")" \
    "$(escape_json "$VERSION")" \
    "$(escape_json "$NONCE")" \
    "$$" > "$tmp"
  mv -f "$tmp" "$STATUS"
}

fail_update() {
  msg="$1"
  if [ "${REPLACED:-0}" = "1" ] && [ -d "$BACKUP" ]; then
    if [ -n "${CHILD_PID:-}" ]; then
      kill -TERM "$CHILD_PID" 2>/dev/null || true
      sleep 1
      kill -KILL "$CHILD_PID" 2>/dev/null || true
    fi
    if [ -e "$TARGET" ]; then
      mv -f "$TARGET" "${TARGET}.${NONCE}.failed" 2>/dev/null || rm -rf "$TARGET" || true
    fi
    if mv -f "$BACKUP" "$TARGET"; then
      unset DRUMAIO_UPDATE_HANDOFF DRUMAIO_UPDATE_NONCE || true
      orig_bin="$(resolve_bundle_exec "$TARGET" || true)"
      if [ -n "$orig_bin" ] && [ -x "$orig_bin" ]; then
        nohup "$orig_bin" >/dev/null 2>&1 &
      fi
    else
      msg="$msg; rollback requires manual restore from $BACKUP"
    fi
  fi
  rm -rf "${STAGE_DIR:-}" 2>/dev/null || true
  record_state "error" "$msg"
  exit 1
}

resolve_bundle_exec() {
  app_dir="$1"
  plist="$app_dir/Contents/Info.plist"
  exec_name=""
  if [ -x /usr/libexec/PlistBuddy ] && [ -f "$plist" ]; then
    exec_name="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$plist" 2>/dev/null || true)"
  fi
  if [ -n "$exec_name" ] && [ -x "$app_dir/Contents/MacOS/$exec_name" ]; then
    printf '%s' "$app_dir/Contents/MacOS/$exec_name"
    return 0
  fi
  if [ -x "$app_dir/Contents/MacOS/Drumaio Studio" ]; then
    printf '%s' "$app_dir/Contents/MacOS/Drumaio Studio"
    return 0
  fi
  return 1
}

case "$TARGET" in /*.app) ;; *) fail_update "Target must be an absolute .app bundle path" ;; esac
case "$CANDIDATE" in /*) ;; *) fail_update "Candidate path must be absolute" ;; esac
case "$BACKUP" in /*) ;; *) fail_update "Backup path must be absolute" ;; esac
case "$STATUS" in /*) ;; *) fail_update "Status path must be absolute" ;; esac
[ "$(dirname "$TARGET")" = "$(dirname "$BACKUP")" ] || fail_update "Unsafe backup destination"
[ ! -e "$BACKUP" ] || fail_update "Backup destination already exists"
printf '%s' "$NONCE" | grep -Eq '^[a-f0-9]{16,64}$' || fail_update "Invalid update nonce"
printf '%s' "$SHA256" | grep -Eq '^[a-f0-9]{64}$' || fail_update "Invalid update sha256"
printf '%s' "$SIZE" | grep -Eq '^[0-9]+$' || fail_update "Invalid update size"

[ -f "$CANDIDATE" ] || fail_update "Candidate archive missing"
actual_size="$(wc -c < "$CANDIDATE" | tr -d ' ')"
[ "$actual_size" = "$SIZE" ] || fail_update "Update size mismatch"
magic="$(od -An -tx1 -N2 "$CANDIDATE" | tr -d ' \n')"
[ "$magic" = "504b" ] || fail_update "Invalid zip archive header"
actual_hash="$(shasum -a 256 "$CANDIDATE" | awk '{print $1}')"
[ "$actual_hash" = "$SHA256" ] || fail_update "Update SHA-256 mismatch"

REPLACED=0
STAGE_DIR="$(dirname "$TARGET")/.drumaio-stage-${NONCE}"
CHILD_PID=""

record_state "waiting"

if [ "$PARENT_PID" -gt 0 ] 2>/dev/null; then
  waited=0
  while kill -0 "$PARENT_PID" 2>/dev/null; do
    if [ "$waited" -ge 120 ]; then
      fail_update "Application did not exit"
    fi
    sleep 1
    waited=$((waited + 1))
  done
fi

rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR"
ditto -xk "$CANDIDATE" "$STAGE_DIR" || fail_update "Failed to extract macOS update archive"

extracted_app=""
for entry in "$STAGE_DIR"/*.app; do
  if [ -d "$entry" ]; then
    extracted_app="$entry"
    break
  fi
done
[ -n "$extracted_app" ] && [ -d "$extracted_app" ] || fail_update "No .app bundle found inside update zip"

mv "$TARGET" "$BACKUP" || fail_update "Failed to back up existing .app bundle"
if ! mv "$extracted_app" "$TARGET"; then
  mv -f "$BACKUP" "$TARGET" 2>/dev/null || true
  fail_update "Failed to install extracted .app bundle"
fi
REPLACED=1
rm -rf "$STAGE_DIR" 2>/dev/null || true
xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true

new_bin="$(resolve_bundle_exec "$TARGET" || true)"
[ -n "$new_bin" ] && [ -x "$new_bin" ] || fail_update "Updated app binary missing inside bundle"

export DRUMAIO_UPDATE_HANDOFF="$STATUS"
export DRUMAIO_UPDATE_NONCE="$NONCE"
record_state "starting"
nohup "$new_bin" >/dev/null 2>&1 &
CHILD_PID="$!"

waited=0
while [ "$waited" -lt 600 ]; do
  sleep 1
  waited=$((waited + 1))
  if [ -f "$STATUS" ]; then
    body="$(tr -d '\r\n' < "$STATUS" 2>/dev/null || true)"
    case "$body" in
      *"\"nonce\":\"$NONCE\""*"\"status\":\"ready\""*"\"version\":\"$VERSION\""*|*"\"status\":\"ready\""*"\"nonce\":\"$NONCE\""*"\"version\":\"$VERSION\""*)
        rm -rf "$BACKUP" 2>/dev/null || true
        record_state "installed"
        exit 0
        ;;
      *"\"nonce\":\"$NONCE\""*"\"status\":\"failed\""*|*"\"status\":\"failed\""*"\"nonce\":\"$NONCE\""*)
        fail_update "Updated application failed startup"
        ;;
    esac
  fi
  if ! kill -0 "$CHILD_PID" 2>/dev/null; then
    fail_update "Updated application exited before startup"
  fi
done

fail_update "Updated application startup timed out"
