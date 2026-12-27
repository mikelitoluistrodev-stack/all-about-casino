#!/usr/bin/env bash
# Launch the Slot Research static server on Linux/macOS.
# Usage: ./start.sh [port]   (default port 8000)
set -euo pipefail

PORT="${1:-8000}"

if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 not found. Install it and retry." >&2
  echo "  Debian/Ubuntu: sudo apt update && sudo apt install -y python3" >&2
  echo "  Fedora:        sudo dnf install -y python3" >&2
  echo "  Arch:          sudo pacman -S python3" >&2
  exit 1
fi

echo "Slot Research running at http://localhost:${PORT}"
echo "Open that URL in your browser. Press Ctrl+C to stop."
exec python3 -m http.server "${PORT}"
