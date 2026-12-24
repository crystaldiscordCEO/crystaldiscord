#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
go test -buildvcs=false ./...
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags="-s -w -H windowsgui" -o CrystalLauncher.exe .
sha256sum CrystalLauncher.exe
