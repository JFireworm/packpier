#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(<Scripts/sparkle.version)
dest="build/Dependencies/Sparkle-$version"
mkdir -p "$dest"
tmp=$(mktemp -d "$dest/.sparkle.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
curl --fail --location --silent --show-error --retry 2 --output "$tmp/Sparkle.tar.xz" "https://github.com/sparkle-project/Sparkle/releases/download/$version/Sparkle-$version.tar.xz"
echo "34940e60a4f8a0b1c3bcbb8a6ecc15a0708b55d0b667e9a3bfc732df354bb89e  $tmp/Sparkle.tar.xz" | shasum -a 256 -c -
tar -xf "$tmp/Sparkle.tar.xz" -C "$dest" Sparkle.framework bin LICENSE
