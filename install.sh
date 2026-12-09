#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
mode="${1:-install}"
case "$mode" in install|--build-only) ;; *) echo 'Usage: bash install.sh [--build-only]' >&2; exit 2;; esac
case "$(uname -s)" in
  Darwin) platform=macos ;;
  Linux) platform=linux ;;
  *) echo 'Use Setup.cmd on Windows.' >&2; exit 1 ;;
esac
for tool in cmake ninja node npm cargo python3; do
  command -v "$tool" >/dev/null || { echo "Missing dependency: $tool (see README.md)" >&2; exit 1; }
done
if (( $(node -p 'process.versions.node.split(".")[0]') < 20 )); then
  echo 'Node.js 20 or newer is required.' >&2; exit 1
fi
cmake -S "$root/server-source" -B "$root/server-source/build" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF -DBUILD_WEB_APP=ON
cmake --build "$root/server-source/build" --target lemond lemonade --parallel "${BUILD_JOBS:-2}"
cmake --build "$root/server-source/build" --target web-app
(
  cd "$root/source/src/app"
  npm ci
  npm run typecheck
  if [[ "$platform" == macos ]]; then npm run build:mac; else npm run build:nobundle; fi
)
package="$root/dist/native/$platform-$(uname -m)"
mkdir -p "$package/bin/resources" "$package/app"
cp "$root/server-source/build/lemond" "$root/server-source/build/lemonade" "$package/bin/"
cp -R "$root/server-source/build/resources/." "$package/bin/resources/"
if [[ "$platform" == macos ]]; then
  ditto "$root/source/src/app/src-tauri/target/release/bundle/macos/lemonade-app.app" "$package/app/lemonade-app.app"
else
  cp "$root/source/src/app/src-tauri/target/release/lemonade-app" "$package/app/"
fi
cp "$root/scripts/Start-Unix.sh" "$package/Start.sh"
cp "$root/LICENSE" "$root/NOTICE.md" "$package/"
chmod +x "$package/Start.sh" "$package/bin/lemond" "$package/bin/lemonade"
if [[ "$mode" == --build-only ]]; then echo "Built: $package"; exit 0; fi
destination="${JENA_INSTALL_HOME:-$HOME/.local/share/lemonade-jena}"
release="$destination/releases/$(date +%Y%m%d-%H%M%S)-$$"
mkdir -p "$release" "$HOME/.local/bin"
cp -R "$package/." "$release/"
ln -sfn "$release" "$destination/current"
# Resolve the install directory at generation time, preserving spaces in the home path.
printf '#!/usr/bin/env bash\nexec %q "$@"\n' "$destination/current/Start.sh" > "$HOME/.local/bin/lemonade-jena"
chmod +x "$HOME/.local/bin/lemonade-jena"
echo "Installed: $release"
echo "Start: $HOME/.local/bin/lemonade-jena"
