#!/usr/bin/env bash
set -euo pipefail

pages="${1:?usage: scripts/release.sh /path/to/gh-pages-checkout}"
root="$(cd "$(dirname "$0")/.." && pwd)"
target=x86_64-pc-windows-gnu
export CC_x86_64_pc_windows_gnu=x86_64-w64-mingw32-gcc
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-gcc

version="$(grep -m1 '^version' "$root/Cargo.toml" | cut -d'"' -f2)"
setup_version="$(grep -m1 '^version' "$root/setup/Cargo.toml" | cut -d'"' -f2)"
if [ "$version" != "$setup_version" ]; then
  echo "setup/Cargo.toml has $setup_version, Cargo.toml has $version" >&2
  exit 1
fi

cd "$root"
cargo build --release --target "$target"
mkdir -p setup/payload
cp "target/$target/release/crystal.exe" setup/payload/
cp "$(ls target/$target/release/build/webview2-com-sys-*/out/x64/WebView2Loader.dll | head -1)" setup/payload/
(cd setup && cargo build --release --target "$target")

installer="setup/target/$target/release/Crystal-Setup.exe"
sum="$(sha256sum "$installer" | cut -d' ' -f1)"
base="https://crystaldiscordceo.github.io/crystaldiscord"

mkdir -p "$pages/crystal"
find "$pages/crystal" -name 'Crystal-Setup-*.exe' ! -name "Crystal-Setup-$version.exe" -delete
cp "$installer" "$pages/Crystal-Setup.exe"
cp "$installer" "$pages/crystal/Crystal-Setup-$version.exe"
work="$(mktemp -d)"
mkdir "$work/Crystal"
cp setup/payload/crystal.exe setup/payload/WebView2Loader.dll "$work/Crystal/"
rm -f "$pages/Crystal-windows-x64.zip"
(cd "$work" && zip -9 -qr "$pages/Crystal-windows-x64.zip" Crystal)
rm -rf "$work"
cat > "$pages/crystal/latest.json" <<JSON
{
  "version": "$version",
  "setup": "$base/crystal/Crystal-Setup-$version.exe",
  "sha256": "$sum"
}
JSON
echo "Crystal $version ready in $pages, sha256 $sum"
