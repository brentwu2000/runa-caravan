#!/usr/bin/env bash
# One-shot check: import, parse_check, tests, validate, lint, ip_check. Non-zero on any failure.
set -uo pipefail
cd "$(dirname "$0")/.."

GODOT="${GODOT_BIN:-godot}"
GODOT_PATH="$(command -v "$GODOT" || true)"
if [ -z "$GODOT_PATH" ]; then
  echo "check: Godot not found (set GODOT_BIN or put 'godot' on PATH)" >&2
  exit 1
fi

step() {
  echo "== $1"
  shift
  if ! "$@"; then
    echo "check: FAILED at '$*'" >&2
    exit 1
  fi
}

# Import first so class_name scripts are registered for -s tools.
step import "$GODOT_PATH" --headless --path . --import --quiet
step parse_check "$GODOT_PATH" --headless --path . -s tools/parse_check.gd
step test bash addons/gdUnit4/runtest.sh --godot_binary "$GODOT_PATH" \
  --headless -a res://tests --ignoreHeadlessMode
step validate "$GODOT_PATH" --headless --path . -s tools/validate.gd
step lint "$GODOT_PATH" --headless --path . -s tools/lint.gd
step ip_check "$GODOT_PATH" --headless --path . -s tools/ip_check.gd
echo "check: all passed"
