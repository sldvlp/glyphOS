#!/usr/bin/env bash
# glyphOS companion: the app for iPhone, Android and Apple-silicon Macs.
#
#   scripts/companion.sh            # iPhone: builds, and installs it on the iPhone plugged in
#                                   # (no iPhone on the cable: opens Xcode, press Run there)
#   scripts/companion.sh xcode      # iPhone: builds, opens Xcode (Run there)
#   scripts/companion.sh store      # iPhone: the build for TestFlight and the App Store, then Xcode
#                                   # (Product > Archive there). docs/RELEASING.md has the rest.
#   scripts/companion.sh android    # Android: builds, opens Android Studio
#
# In Xcode: pick your team under Signing & Capabilities once, then a device:
# your iPhone, or "My Mac (Designed for iPad)" to run it on the Mac.
set -euo pipefail
cd "$(dirname "$0")/../companion"
target="${1:-ios}"
open_only=0
if [ "$target" = xcode ]; then target=ios; open_only=1; fi
# The App Store's build: no location service to keep the app awake (Apple allows it for location's
# own sake only), a version and a build number of its own.
store=0
if [ "$target" = store ]; then target=ios; open_only=1; store=1; fi
export GLYPHOS_STORE=$store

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
  set_key NSLocationWhenInUseUsageDescription "The Navigator shows the way on your glasses, and the weather can follow where you are."
  if [ "$store" = 1 ]; then
    set_key NSLocationAlwaysAndWhenInUseUsageDescription "The Navigator keeps showing the way on your glasses with the phone locked."
  else
    set_key NSLocationAlwaysAndWhenInUseUsageDescription "The Navigator, and the glasses' apps, keep going with the phone locked."
  fi
  set_key NSCalendarsFullAccessUsageDescription "The assistant puts events in your calendar when you ask."
  set_key NSCalendarsUsageDescription "The assistant puts events in your calendar when you ask."
  set_key NSRemindersFullAccessUsageDescription "The assistant sets reminders when you ask."
  set_key NSRemindersUsageDescription "The assistant sets reminders when you ask."
  set_key NSSpeechRecognitionUsageDescription "The glasses' microphone, as text, on the phone itself."
  set_key NSMicrophoneUsageDescription "Juno hears you through the phone when the glasses are not at hand."
  set_key NSLocalNetworkUsageDescription "Juno controls the things at home (the television) on your Wi-Fi."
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
  # More memory for the app: Whisper (632 MB) and Gemma (2.5 GB) in it together, without iOS
  # closing it. Xcode adds the capability to the App ID by itself (automatic signing).
  ent=ios/App/App/App.entitlements
  if [ ! -f "$ent" ]; then
    cat > "$ent" <<'ENT'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>com.apple.developer.kernel.increased-memory-limit</key>
	<true/>
</dict>
</plist>
ENT
  fi
  proj=ios/App/App.xcodeproj/project.pbxproj
  # The app's version is glyphOS's (one number for the glasses and the app). The App Store's build
  # also takes a build number that only grows (the date and time), as an upload must.
  version=$(node -p "require('./package.json').version")
  perl -pi -e "s/MARKETING_VERSION = [^;]+;/MARKETING_VERSION = $version;/" "$proj"
  if [ "$store" = 1 ]; then
    perl -pi -e "s/CURRENT_PROJECT_VERSION = [^;]+;/CURRENT_PROJECT_VERSION = $(date +%y%m%d%H%M);/" "$proj"
  fi
  if ! grep -q CODE_SIGN_ENTITLEMENTS "$proj"; then
    perl -pi -e 's|^(\s*)INFOPLIST_FILE = App/Info.plist;|$1CODE_SIGN_ENTITLEMENTS = App/App.entitlements;\n$1INFOPLIST_FILE = App/Info.plist;|' "$proj"
  fi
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
  # GigaAM on the phone (the plugin's Whisper.java): its library, sherpa-onnx, comes from JitPack,
  # so the generated project has to know that repository; and R8 must not rename sherpa's classes,
  # which its native library looks up by name (the app would break at run time, not at build time).
  python3 - android/build.gradle android/app/proguard-rules.pro <<'PY'
import sys
p, q = sys.argv[1], sys.argv[2]
s = open(p).read()
block = "allprojects {\n    repositories {\n        google()\n        mavenCentral()\n    }\n}"
if "jitpack.io" not in s and block in s:
    s = s.replace(block, block.replace("mavenCentral()", "mavenCentral()\n        maven { url 'https://jitpack.io' }"), 1)
    open(p, "w").write(s)
t = open(q).read()
if "sherpa" not in t:
    open(q, "w").write(t + "\n# sherpa-onnx (GigaAM, the plugin's Whisper.java): its native library reads\n# these classes and their fields by name.\n-keep class com.k2fsa.sherpa.onnx.** { *; }\n")
PY
  # Every phone we run on is arm64: its own code only, not the four kinds of processor sherpa's
  # package carries (the APK keeps the recogniser without doubling its size).
  python3 - android/app/build.gradle <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
if "abiFilters" not in s:
    s = s.replace('applicationId "com.gabrielevierti.glyphos"',
        'applicationId "com.gabrielevierti.glyphos"\n        ndk {\n            abiFilters \'arm64-v8a\'\n        }', 1)
    open(p, "w").write(s)
PY
fi

if [ "$target" = ios ] && [ "$open_only" = 0 ]; then
  # The iPhone on the cable (or on the same Wi-Fi, paired in Xcode once): built and installed
  # here, so the phone always runs what was just built (an old app left on it looked like bugs).
  udid=$(xcrun xctrace list devices 2>/dev/null | awk '/== Devices ==/{d=1;next} /== Simulators ==/{d=0} d && /iPhone/' \
    | head -1 | grep -oE '\(([0-9A-Fa-f]{8}-[0-9A-Fa-f]{16}|[0-9a-f]{40})\)$' | tr -d '()' || true)
  if [ -n "$udid" ]; then
    version=$(node -p "require('./package.json').version")
    echo "installing glyphOS app $version on the iPhone ($udid)..."
    if npx cap run ios --target "$udid"; then
      echo "done: the app on the iPhone is $version (its splash and Settings say so)."
      exit 0
    fi
    echo "could not install it from here: opening Xcode (press Run there)."
  else
    echo "no iPhone found: opening Xcode. Plug the iPhone in and press Run there."
  fi
fi
if [ "$store" = 1 ]; then
  echo
  echo "The App Store's build is ready. In Xcode: the device 'Any iOS Device (arm64)', then"
  echo "Product > Archive, then Distribute App > App Store Connect. docs/RELEASING.md has every step."
fi
npx cap open "$target"
