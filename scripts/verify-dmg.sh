#!/bin/bash
set -euo pipefail

dmg=$1
version=$2
test "$(basename "$dmg")" = "Local-Diagram-$version-arm64.dmg"
work=$(mktemp -d)
mount="$work/volume"
mkdir "$mount"
cleanup() {
  if hdiutil detach "$mount" >/dev/null; then
    rm -rf "$work"
  fi
}
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$dmg"
trap cleanup EXIT

app="$mount/Local Diagram.app/Contents"
plist="$app/Info.plist"
bundle_version=$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$plist")
executable=$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$plist")
icon=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIconFile' "$plist")
arch=$(lipo -archs "$app/MacOS/$executable")
build_version=$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$plist")
test "$bundle_version" = "$version"
test "$build_version" = "$version"
test -f "$app/Resources/dist/index.html"
codesign --verify --deep --strict "$mount/Local Diagram.app"
# The test-only automation channel must never ship.
if strings "$app/MacOS/$executable" | grep -F "AUTOMATION " >/dev/null; then
  echo "Release build contains the test automation channel" >&2
  exit 1
fi
test "$arch" = arm64

case "$icon" in
  *.icns) ;;
  *) icon="$icon.icns" ;;
esac
iconutil -c iconset "$app/Resources/$icon" -o "$work/actual.iconset"
for size in 128 256 512; do
  sips -z "$size" "$size" assets/icon.png --out "$work/expected.png" >/dev/null
  swift scripts/compare-icon-pixels.swift "$work/expected.png" "$work/actual.iconset/icon_${size}x${size}.png"
done
printf 'Bundle %s / build %s / executable %s / registered icon %s\n' \
  "$bundle_version" "$build_version" "$arch" "$icon"
