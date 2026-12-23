#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
pin="$root/assets/crystal-shield.json"
file="$root/assets/crystal-shield.zip"
value() { sed -n "s/.*\"$1\": *\"\([^\"]*\)\".*/\1/p" "$pin"; }
version="$(value version)"
sum="$(value sha256)"

fits() { [ -f "$file" ] && [ "$(sha256sum "$file" | cut -d' ' -f1)" = "$sum" ]; }

if ! fits; then
  curl -fsSL -o "$file" "https://github.com/crystaldiscordCEO/crystal-shield/releases/download/v$version/crystal-shield.zip"
fi
if ! fits; then
  rm -f "$file"
  echo "crystal-shield $version does not match its checksum" >&2
  exit 1
fi
echo "Crystal Shield $version is in place"
