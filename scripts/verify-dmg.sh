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
package_version=$(node --input-type=module -e '
  import { extractFile } from "@electron/asar";
  console.log(JSON.parse(extractFile(process.argv[1], "package.json")).version);
' "$app/Resources/app.asar")
test "$bundle_version" = "$version"
test "$package_version" = "$version"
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
printf 'Bundle %s / package %s / executable %s / registered icon %s\n' \
  "$bundle_version" "$package_version" "$arch" "$icon"
