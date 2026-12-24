#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p installers
fetch(){ local filename="$1" digest="$2" url="$3" temp
  temp="$(mktemp "installers/.download.XXXXXX")"
  trap 'rm -f -- "$temp"' RETURN
  curl --fail --location --silent --show-error --proto '=https' --proto-redir '=https' "$url" -o "$temp"
  printf '%s  %s\n' "$digest" "$temp" | sha256sum -c
  mv -- "$temp" "installers/$filename"
  trap - RETURN
}
fetch Crystalfy-Setup.exe 75f42ce522a709797f2a62126c95d4f6798b5fb6c7e4e91296712573703247c3 https://raw.githubusercontent.com/crystaldiscordCEO/crystalfy/6b892730fa6419c35e9491d4704edab2049b4a7f/1.2.1/Crystalfy-Setup.exe
fetch Crystal-Setup.exe 87f96178c15fb0b67ef459024edbdc3036c0ee78d2c08a711475cc3500769015 https://raw.githubusercontent.com/crystaldiscordCEO/crystaldiscord/48964085acccae1ef0f414922ae7ff9747852add/Crystal-Setup.exe
fetch CrystalDiscord-Setup.exe ecfdd5965aec2cfd2dd74621bfc29e896f8ce0362e85911a2db665a757070911 https://raw.githubusercontent.com/crystaldiscordCEO/crystaldiscord/c309b36fb0e2f4575ae94d77aaed88914be78bdb/CrystalDiscord-Setup.exe
fetch CrystalTok.exe 901c5826d759e352bde4f15b8b994209185dafce901d13ea3c17843fee2c694f https://github.com/crystaldiscordCEO/crystaldiscord/releases/download/crystaltok-v0.4.2/CrystalTok-0.4.2.exe
