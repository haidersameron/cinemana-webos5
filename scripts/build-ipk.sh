#!/usr/bin/env bash
set -euo pipefail

# Build a clean, lightweight LG webOS 5 .ipk package for Cinemana TV (unminified code)
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
mkdir -p "$DIST_DIR"

APP_ID=$(python3 -c "import json; print(json.load(open('$ROOT_DIR/appinfo.json'))['id'])")
APP_VER=$(python3 -c "import json; print(json.load(open('$ROOT_DIR/appinfo.json'))['version'])")
IPK_NAME="${APP_ID}_${APP_VER}_all.ipk"

STAGE_DIR=$(mktemp -d)
trap 'rm -rf "$STAGE_DIR"' EXIT

# Stage ONLY runtime files (excludes dist/, scripts/, README.md, and any dev files)
for item in appinfo.json index.html icon.png largeIcon.png splash.png css js assets webOSTVjs; do
  if [ -e "$ROOT_DIR/$item" ]; then
    cp -r "$ROOT_DIR/$item" "$STAGE_DIR/"
  fi
done

if ! command -v ares-package >/dev/null 2>&1; then
  echo "Error: official 'ares-package' CLI is required to build a spec-compliant LG webOS .ipk." >&2
  echo "Install it via: npm install -g @webos-tools/cli@3.2.6" >&2
  exit 1
fi

echo "Using official ares-package (--no-minify, clean runtime staging)..."
ares-package --no-minify -o "$DIST_DIR" "$STAGE_DIR"
echo "Built: $DIST_DIR/$IPK_NAME"
ls -lh "$DIST_DIR/$IPK_NAME"
