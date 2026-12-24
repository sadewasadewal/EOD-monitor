#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_ROOT"

if ! command -v brew >/dev/null 2>&1; then
  echo "Homebrew was not found. Run setup-macos.sh first."
  exit 1
fi

export PATH="$(brew --prefix node@24)/bin:$PATH"
exec node src/index.js
