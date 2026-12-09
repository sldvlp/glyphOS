#!/usr/bin/env bash
# glyphOS companion: the app for iPhone, Android and Apple-silicon Macs.
#
#   scripts/companion.sh            # iPhone (and the Mac): builds, opens Xcode
#   scripts/companion.sh android    # Android: builds, opens Android Studio
#
# In Xcode: pick your team under Signing & Capabilities once, then a device:
# your iPhone, or "My Mac (Designed for iPad)" to run it on the Mac.
set -euo pipefail
cd "$(dirname "$0")/../companion"
target="${1:-ios}"

# llama.cpp for the iPhone (Qwen on the phone): its release xcframework, once (about 100 MB).
fw=native/glyph-native/ios/Frameworks
if [ "$target" = ios ] && [ ! -d "$fw/llama.xcframework" ]; then
  echo "fetching llama.cpp for the iPhone (once)..."
  # A fixed release: the one whose API LocalLLM.swift was checked against (llama.cpp's latest
  # releases are nightly builds, and its API moves).
  LLAMA_TAG=b13098
  url=https://github.com/ggml-org/llama.cpp/releases/download/$LLAMA_TAG/llama-$LLAMA_TAG-xcframework.zip
  tmp=$(mktemp -d)
  curl -fL --progress-bar -o "$tmp/llama.zip" "$url"
  unzip -q "$tmp/llama.zip" -d "$tmp"
  mkdir -p "$fw"
  mv "$(find "$tmp" -type d -name llama.xcframework | head -1)" "$fw/"
  rm -rf "$tmp"
fi

npm install --no-audit --no-fund   # new plugins come with updates
npm run build

if [ ! -d "$target" ]; then
  npx cap add "$target"
fi
npx cap sync "$target"

if [ "$target" = ios ]; then
  # The icon and a black launch screen (the app's own splash follows, as on the glasses).
  assets=ios/App/App/Assets.xcassets
  cp assets/icon-1024.png "$assets/AppIcon.appiconset/AppIcon-512@2x.png"
  for f in splash-2732x2732.png splash-2732x2732-1.png splash-2732x2732-2.png; do
    cp assets/splash-2732.png "$assets/Splash.imageset/$f"
  done
  plist=ios/App/App/Info.plist
  pb=/usr/libexec/PlistBuddy
  # plutil, not PlistBuddy: a PlistBuddy command breaks on an apostrophe, and a missing purpose
  # string makes iOS kill the app the moment it asks (speech recognition: the voice apps).
  set_key() { plutil -replace "$1" -string "$2" "$plist"; }
  set_key NSBluetoothAlwaysUsageDescription "glyphOS talks to your glasses over Bluetooth."
  set_key NSLocationWhenInUseUsageDescription "The Navigator shows the way on your glasses."
  set_key NSLocationAlwaysAndWhenInUseUsageDescription "The Navigator, and the glasses' apps, keep going with the phone locked."
  set_key NSCalendarsFullAccessUsageDescription "The assistant puts events in your calendar when you ask."
  set_key NSCalendarsUsageDescription "The assistant puts events in your calendar when you ask."
  set_key NSRemindersFullAccessUsageDescription "The assistant sets reminders when you ask."
  set_key NSRemindersUsageDescription "The assistant sets reminders when you ask."
  set_key NSSpeechRecognitionUsageDescription "The glasses' microphone, as text, on the phone itself."
  # Keep the Bluetooth link and the apps going while the phone is locked.
  set_key NSLocalNetworkUsageDescription "The assistant can use the models on your Mac, at home."
  # Plain http to the Mac at home (Ollama, Whisper): allowed on the local network only.
  "$pb" -c "Delete :NSAppTransportSecurity" "$plist" >/dev/null 2>&1 || true
  "$pb" -c "Add :NSAppTransportSecurity dict" "$plist"
  "$pb" -c "Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true" "$plist"
  "$pb" -c "Delete :UIBackgroundModes" "$plist" >/dev/null 2>&1 || true
  "$pb" -c "Add :UIBackgroundModes array" "$plist"
  "$pb" -c "Add :UIBackgroundModes:0 string bluetooth-central" "$plist"
  "$pb" -c "Add :UIBackgroundModes:1 string location" "$plist"
fi

if [ "$target" = android ]; then
  # The calendar, for the assistant (the plugins bring Bluetooth, location and the notification listener).
  python3 - android/app/src/main/AndroidManifest.xml <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
for perm in ("READ_CALENDAR", "WRITE_CALENDAR"):
    line = f'<uses-permission android:name="android.permission.{perm}" />'
    if line not in s:
        s = s.replace("</manifest>", f"    {line}\n</manifest>")
open(p, "w").write(s)
PY
fi

npx cap open "$target"
