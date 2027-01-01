#!/usr/bin/env bash
# Tests the menu and publishes it as the image rayno-cli.
#
#   docker login ghcr.io     once, with a token that may write packages
#   bash publish.sh
#
# Always the tag "latest": the menu is not tied to a product version, and servers fetch the newest one.
set -euo pipefail

cd "$(dirname "$0")"
image=ghcr.io/raynoinc/rayno-cli:latest

[[ -z $(git status --porcelain) ]] || { echo 'Commit your changes first.' >&2; exit 1; }
node --test
docker build --platform linux/amd64 --pull \
  --label org.opencontainers.image.source=https://github.com/raynoinc/rayno-cli \
  --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" \
  -t "$image" .
docker push "$image"
echo "Published $image"
