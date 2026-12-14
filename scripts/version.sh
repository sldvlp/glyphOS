#!/usr/bin/env bash
# glyphOS has one version, MAJOR.MINOR.PATCH, for the firmware and the phone app together:
# shell/version.h is where it lives; this sets it everywhere else it is written.
#
#   scripts/version.sh            # says it
#   scripts/version.sh 0.5.0      # sets it: shell/version.h, the app's and the runtime's package.json, the iOS
#                                 # project (version, and the build number from it)
#   scripts/version.sh patch      # 0.5.0 -> 0.5.1; 0.5.9 -> 0.6.0 (one digit each part)
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
H="$HERE/shell/version.h"
now=$(sed -n 's/.*GLYPHOS_VERSION "\(.*\)".*/\1/p' "$H")
[ $# -eq 0 ] && { echo "$now"; exit 0; }
IFS=. read -r MA MI PA <<<"$now"
# Each part is one digit, 0-9: past 9 the next part goes up (0.4.9 -> 0.5.0, 0.9.9 -> 1.0.0).
case "$1" in
  major) v="$((MA + 1)).0.0" ;;
  minor) if [ "$MI" -ge 9 ]; then v="$((MA + 1)).0.0"; else v="$MA.$((MI + 1)).0"; fi ;;
  patch) if [ "$PA" -lt 9 ]; then v="$MA.$MI.$((PA + 1))"
         elif [ "$MI" -lt 9 ]; then v="$MA.$((MI + 1)).0"
         else v="$((MA + 1)).0.0"; fi ;;
  *) v="$1" ;;
esac
[[ "$v" =~ ^[0-9]\.[0-9]\.[0-9]$ ]] || { echo "not MAJOR.MINOR.PATCH, one digit each: $v" >&2; exit 1; }
IFS=. read -r MA MI PA <<<"$v"
# In place without a temporary file (sed -i differs between macOS and Linux).
edit() { local f=$1; shift; [ -f "$f" ] || return 0; local t; t=$(sed "$@" "$f"); printf '%s\n' "$t" >"$f"; }
edit "$H" -e "s/GLYPHOS_VERSION \"[^\"]*\"/GLYPHOS_VERSION \"$v\"/"
for j in companion/package.json runtime/package.json; do
  edit "$HERE/$j" -e "1,/\"version\"/s/\"version\": \"[^\"]*\"/\"version\": \"$v\"/"
done
P="$HERE/companion/ios/App/App.xcodeproj/project.pbxproj"
edit "$P" -e "s/MARKETING_VERSION = [^;]*;/MARKETING_VERSION = $v;/" \
  -e "s/CURRENT_PROJECT_VERSION = [^;]*;/CURRENT_PROJECT_VERSION = $((MA * 10000 + MI * 100 + PA));/"
G="$HERE/companion/android/app/build.gradle"
edit "$G" -e "s/versionName \"[^\"]*\"/versionName \"$v\"/" -e "s/versionCode [0-9]*/versionCode $((MA * 10000 + MI * 100 + PA))/"
echo "glyphOS $v (was $now): firmware, app$( [ -f "$P" ] && echo ", iOS project")$( [ -f "$G" ] && echo ", Android project")"
# The app's own lens is glyphOS too (companion/lens, WebAssembly): built again at the new version
# where its compiler is, or the app would say one version and its lens another.
if command -v clang >/dev/null 2>&1 && command -v wasm-ld >/dev/null 2>&1; then
  (cd "$HERE/companion/lens" && bash build.sh >/dev/null) && echo "the app's lens: built at $v"
else
  echo "the app's lens was NOT rebuilt (no clang with wasm-ld here): companion/static/lens.wasm still says the old version"
fi
