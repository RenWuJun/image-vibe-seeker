#!/bin/bash
# Bootstrap only Node here; dependency preparation and launch are shared across OSes.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
case "$(uname -s)" in
  Darwin) platform=darwin ;;
  Linux) platform=linux ;;
  *) echo 'This launcher supports macOS and Linux.' >&2; exit 1 ;;
esac
case "$(uname -m)" in
  arm64|aarch64) arch=arm64 ;;
  x86_64) arch=x64 ;;
  *) echo 'Unsupported CPU architecture.' >&2; exit 1 ;;
esac
# Prefer native ARM Node even if the terminal was opened under Rosetta.
if [ "$platform" = darwin ] && [ "$(sysctl -in hw.optional.arm64 2>/dev/null || true)" = 1 ]; then arch=arm64; fi
version=''
while read -r os cpu ver archive digest; do
  if [ "$os" = "$platform" ] && [ "$cpu" = "$arch" ]; then
    version=$ver; node_archive=$archive; node_digest=$digest; break
  fi
done < scripts/source-node.tsv
if [ -z "$version" ]; then
  echo "Source launcher does not yet support $platform/$arch. Supported: macOS ARM64/x64, Linux x64, Windows x64." >&2
  exit 1
fi
runtime="$PWD/.source-runtime"
node_dir="$runtime/node-v$version-$platform-$arch"
mkdir -p "$runtime"
if [ ! -x "$node_dir/bin/node" ]; then
  command -v curl >/dev/null || { echo 'Install curl using your Linux package manager, then retry.' >&2; exit 1; }
  command -v tar >/dev/null || { echo 'Install tar, then retry.' >&2; exit 1; }
  stage=$(mktemp -d "$runtime/node-download.XXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  printf 'Preparing Image Vibe Seeker: downloading Node.js %s…\n' "$version"
  curl --fail --location --proto '=https' --proto-redir '=https' --retry 3 --connect-timeout 20 --max-time 900 \
    "https://nodejs.org/dist/v$version/$node_archive" -o "$stage/$node_archive"
  if command -v shasum >/dev/null; then
    actual=$(shasum -a 256 "$stage/$node_archive"); actual=${actual%% *}
  elif command -v sha256sum >/dev/null; then
    actual=$(sha256sum "$stage/$node_archive"); actual=${actual%% *}
  else
    echo 'A SHA-256 utility (shasum or sha256sum) is required.' >&2; exit 1
  fi
  [ "$actual" = "$node_digest" ] || { echo 'Node download checksum mismatch. Please retry.' >&2; exit 1; }
  tar -xzf "$stage/$node_archive" -C "$stage"
  # Publish a complete runtime; a simultaneous launch may have finished first.
  if [ ! -d "$node_dir" ]; then mv "$stage/node-v$version-$platform-$arch" "$node_dir"; fi
  rm -rf -- "$stage"
  trap - EXIT
fi
"$node_dir/bin/node" scripts/start-source.cjs "$@"
