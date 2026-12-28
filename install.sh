#!/bin/bash
# Build Gloam and install it in /Applications. Run it again after changing the code.
set -euo pipefail
cd "$(dirname "$0")"

build=$(mktemp -d)
product="$build/Build/Products/Release/Gloam.app"
lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
# Xcode tells macOS about every app it builds. Forget this copy, so Safari only ever sees the installed one.
trap '"$lsregister" -u "$product" 2>/dev/null || true; rm -rf "$build"' EXIT

echo "Building…"
xcodebuild -project app/Gloam/Gloam.xcodeproj -scheme Gloam -configuration Release -derivedDataPath "$build" -quiet build

pkill -x Gloam || true
rm -rf /Applications/Gloam.app
ditto "$product" /Applications/Gloam.app
open /Applications/Gloam.app
echo "Installed. Follow the steps in Gloam's window to turn it on in Safari."
