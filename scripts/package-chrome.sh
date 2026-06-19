#!/usr/bin/env bash

set -euo pipefail

# package-chrome.sh ============================================================
# What it does:
# - Produces a Chrome-loadable build of the extension from the shared source.
# - Buildless: copies the runtime files into dist-chrome/ and swaps in
#   manifest.chrome.json as manifest.json (no bundler, no transpile).
#
# Requirements:
#   - bash 4+
#   - rsync, cp, mkdir

## Help ========================================================================

if [ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ]; then
    cat <<'HELP'
Build a Chrome-loadable copy of the extension from the shared source tree.

Usage: package-chrome.sh [OPTIONS]

Options:
  -h, --help    Show this help message and exit

Example:
  bash scripts/package-chrome.sh
  # then: chrome://extensions -> Developer mode -> Load unpacked -> web-ext-artifacts/chrome/
HELP
    exit 0
fi

## Configuration ===============================================================

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/web-ext-artifacts/chrome"
CHROME_MANIFEST="${ROOT_DIR}/manifest.chrome.json"

# Runtime asset directories that ship inside the extension package.
RUNTIME_DIRS=(background blocked dashboard options popup styles icons)

## Script ======================================================================

if [ ! -f "${CHROME_MANIFEST}" ]; then
    echo "Error: ${CHROME_MANIFEST} not found" >&2
    exit 1
fi

# Sync in place (no rm -rf of OUT_DIR) so a `web-ext run` file watcher pointed
# at this directory keeps working and hot-reloads on rebuild.
echo "Syncing build into ${OUT_DIR}"
mkdir -p "${OUT_DIR}"

for dir in "${RUNTIME_DIRS[@]}"; do
    if [ ! -d "${ROOT_DIR}/${dir}" ]; then
        echo "Error: runtime directory ${dir} missing" >&2
        exit 1
    fi
    echo "Syncing ${dir}/"
    # Exclude OS/editor junk so it can't leak into the Chrome Web Store bundle
    # (matches web-ext's ignore hygiene on the Firefox side).
    rsync -a --delete \
        --exclude='.DS_Store' --exclude='Thumbs.db' --exclude='*.swp' \
        "${ROOT_DIR}/${dir}/" "${OUT_DIR}/${dir}/"
done

echo "Installing Chrome manifest as manifest.json"
cp "${CHROME_MANIFEST}" "${OUT_DIR}/manifest.json"

echo "Chrome build ready: ${OUT_DIR}"
echo "Load it: chrome://extensions -> enable Developer mode -> Load unpacked -> select ${OUT_DIR}"
