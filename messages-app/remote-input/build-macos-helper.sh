#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
OUT="$ROOT/macos"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$OUT"

xcrun swiftc -O -target x86_64-apple-macos11 "$ROOT/macos-helper.swift" -o "$TMP/nexatech-remote-input-x64"
xcrun swiftc -O -target arm64-apple-macos11 "$ROOT/macos-helper.swift" -o "$TMP/nexatech-remote-input-arm64"
lipo -create "$TMP/nexatech-remote-input-x64" "$TMP/nexatech-remote-input-arm64" -output "$OUT/nexatech-remote-input"
chmod +x "$OUT/nexatech-remote-input"
echo "Built universal binary $OUT/nexatech-remote-input"
