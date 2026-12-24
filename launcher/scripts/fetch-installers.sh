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
fetch Crystalfy-Setup.exe 44d0576f29720eda78470ef7d0e746fa884a36497a557f92c7794df5752f420b https://raw.githubusercontent.com/crystaldiscordCEO/crystalfy/155259ba280518dd0ce4384dc36acd508a029594/1.2.3/Crystalfy-Setup.exe
fetch Crystal-Setup.exe 87f96178c15fb0b67ef459024edbdc3036c0ee78d2c08a711475cc3500769015 https://raw.githubusercontent.com/crystaldiscordCEO/crystaldiscord/48964085acccae1ef0f414922ae7ff9747852add/Crystal-Setup.exe
fetch CrystalDiscord-Setup.exe ecfdd5965aec2cfd2dd74621bfc29e896f8ce0362e85911a2db665a757070911 https://raw.githubusercontent.com/crystaldiscordCEO/crystaldiscord/c309b36fb0e2f4575ae94d77aaed88914be78bdb/CrystalDiscord-Setup.exe
fetch CrystalTok.exe 12f7a5dda9c8d4a865bd66a1e780a30fb813ea018b8061e974bc58d412b3ef29 https://github.com/crystaldiscordCEO/crystaldiscord/releases/download/crystaltok-v0.4.3/CrystalTok-0.4.3.exe
