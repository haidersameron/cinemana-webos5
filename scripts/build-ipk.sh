#!/usr/bin/env bash
set -euo pipefail

# Build a clean, lightweight LG webOS 5 .ipk package for Cinemana TV (unminified code)
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
mkdir -p "$DIST_DIR"

APP_ID=$(python3 -c "import json; print(json.load(open('$ROOT_DIR/appinfo.json'))['id'])")
APP_VER=$(python3 -c "import json; print(json.load(open('$ROOT_DIR/appinfo.json'))['version'])")
APP_DESC=$(python3 -c "import json; print(json.load(open('$ROOT_DIR/appinfo.json')).get('appDescription', 'Cinemana TV for webOS 5'))")
IPK_NAME="${APP_ID}_${APP_VER}_all.ipk"

STAGE_DIR=$(mktemp -d)
trap 'rm -rf "$STAGE_DIR"' EXIT

# Stage ONLY runtime files (excludes dist/, scripts/, README.md, and any dev files)
for item in appinfo.json index.html icon.png largeIcon.png splash.png css js assets webOSTVjs; do
  if [ -e "$ROOT_DIR/$item" ]; then
    cp -r "$ROOT_DIR/$item" "$STAGE_DIR/"
  fi
done

if command -v ares-package >/dev/null 2>&1; then
  echo "Using official ares-package (--no-minify, clean runtime staging)..."
  ares-package --no-minify -o "$DIST_DIR" "$STAGE_DIR"
  echo "Built: $DIST_DIR/$IPK_NAME"
  ls -lh "$DIST_DIR/$IPK_NAME"
  exit 0
fi

echo "Building spec-compliant LG webOS .ipk package via tar/ar..."
DATA_APP_DIR="$STAGE_DIR/pkg/data/usr/palm/applications/$APP_ID"
mkdir -p "$DATA_APP_DIR" "$STAGE_DIR/pkg/control"

for item in appinfo.json index.html icon.png largeIcon.png splash.png css js assets webOSTVjs; do
  if [ -e "$STAGE_DIR/$item" ]; then
    cp -r "$STAGE_DIR/$item" "$DATA_APP_DIR/"
  fi
done

printf "2.0\n" > "$STAGE_DIR/pkg/debian-binary"
(cd "$STAGE_DIR/pkg/data" && tar --format=gnu --owner=0 --group=0 -czf "$STAGE_DIR/pkg/data.tar.gz" .)
INSTALLED_SIZE=$(du -sk "$STAGE_DIR/pkg/data" | awk '{print $1}')

cat > "$STAGE_DIR/pkg/control/control" <<EOF
Package: ${APP_ID}
Version: ${APP_VER}
Section: misc
Priority: optional
Architecture: all
Installed-Size: ${INSTALLED_SIZE}
Maintainer: Cinemana TV <dev@cinemana.local>
Description: ${APP_DESC}
webOS-Package-Format-Version: 2
webOS-Packager-Version: 1.0.0
EOF

(cd "$STAGE_DIR/pkg/control" && tar --format=gnu --owner=0 --group=0 -czf "$STAGE_DIR/pkg/control.tar.gz" ./control)
rm -f "$DIST_DIR/$IPK_NAME"
(cd "$STAGE_DIR/pkg" && ar r "$DIST_DIR/$IPK_NAME" debian-binary control.tar.gz data.tar.gz)

echo "Successfully built: $DIST_DIR/$IPK_NAME"
ls -lh "$DIST_DIR/$IPK_NAME"
