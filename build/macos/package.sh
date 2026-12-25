#!/bin/bash
# Run on macOS with the Xcode tools, after npm run build.
set -euo pipefail
trap 'echo "FAIL: package.sh line $LINENO"' ERR
cd "$(dirname "$0")/../.."
version=$(node -p "require('./package.json').version")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
work=$(mktemp -d "$PWD/dist/crystalviz.XXXXXXXX")
mount="$work/volume"
installDir="$work"
cleanup() {
  if [[ -d "$mount/CrystalViz.app" ]]; then
    hdiutil detach "$mount" || return 1
  fi
  if [[ "${installDir:-}" == "$HOME/Applications/test."* ]]; then rm -rf "$installDir"; fi
  rm -rf "$work"
}
trap cleanup EXIT
app="$work/image/CrystalViz.app"
bin="$app/Contents/MacOS"
resources="$app/Contents/Resources"
mkdir -p "$bin" "$resources" "$work/CrystalViz.iconset"
cp dist/CrystalViz.html "$resources/"
sed "s/>VERSION</>$version</g" build/macos/Info.plist > "$app/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist" build/macos/Sandbox.entitlements
xcrun swift build/macos/Icon.swift "$work/CrystalViz.iconset"
iconutil -c icns "$work/CrystalViz.iconset" -o "$resources/CrystalViz.icns"

for arch in arm64 x86_64; do
  xcrun swiftc -parse-as-library -swift-version 5 -O -target "$arch-apple-macosx13.0" \
    -sdk "$(xcrun --show-sdk-path)" build/macos/main.swift -o "$work/$arch"
done
lipo -create "$work/arm64" "$work/x86_64" -output "$bin/CrystalViz"
lipo "$bin/CrystalViz" -verify_arch arm64 x86_64
codesign --force --sign - --timestamp=none --options runtime --entitlements build/macos/Sandbox.entitlements "$app"
codesign --verify --strict --verbose=2 "$app"
ln -s /Applications "$work/image/Applications"

dmg="dist/CrystalViz-$version-universal.dmg"
hdiutil create -ov -format UDZO -fs HFS+ -volname CrystalViz -srcfolder "$work/image" "$dmg"
hdiutil verify "$dmg"
hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$dmg"
test "$(readlink "$mount/Applications")" = /Applications
if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
  mkdir -p "$HOME/Applications"
  installDir=$(mktemp -d "$HOME/Applications/test.XXXXXXXX")
fi
ditto "$mount/CrystalViz.app" "$installDir/CrystalViz.app"
hdiutil detach "$mount"
installed="$installDir/CrystalViz.app"
codesign --verify --strict --verbose=2 "$installed"
codesign -d --entitlements - --xml "$installed" > "$work/signed.plist"
plutil -lint "$work/signed.plist"
test "$(/usr/libexec/PlistBuddy -c 'Print :com.apple.security.app-sandbox' "$work/signed.plist")" = true
if /usr/libexec/PlistBuddy -c 'Print :com.apple.security.network.server' "$work/signed.plist" 2>/dev/null; then
  echo "FAIL: server entitlement is not permitted"
  exit 1
fi
cmp "$installed/Contents/Resources/CrystalViz.html" dist/CrystalViz.html
lipo -archs "$installed/Contents/MacOS/CrystalViz"
# Exercise the normal Launch Services path from a copy outside the DMG.
# open -W waits but does not propagate the application's exit status.
touch "$work/launch.log" "$work/stderr.log"
open -W -n --stdout "$work/launch.log" --stderr "$work/stderr.log" "$installed" --args --smoke-test
cat "$work/stderr.log" "$work/launch.log"
grep -q '^PASS: WebKit' "$work/launch.log"
(cd dist && shasum -a 256 "$(basename "$dmg")" > "$(basename "$dmg").sha256")
