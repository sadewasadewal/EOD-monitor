#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJECT_ROOT"

if ! command -v brew >/dev/null 2>&1; then
  echo "Homebrew is required. Install it from https://brew.sh/ and rerun this script."
  exit 1
fi

brew list --versions node@24 >/dev/null 2>&1 || brew install node@24
brew list --versions python >/dev/null 2>&1 || brew install python
brew list --versions tesseract >/dev/null 2>&1 || brew install tesseract
if ! brew list --cask --versions google-chrome >/dev/null 2>&1 &&
  [[ ! -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ]]; then
  brew install --cask google-chrome
fi

export PATH="$(brew --prefix node@24)/bin:$(brew --prefix python)/bin:$(brew --prefix)/bin:$PATH"

if [[ "$(node -p 'process.versions.node.split(".")[0]')" != "24" ]]; then
  echo "Node.js 24 is required. Check your PATH and rerun this script."
  exit 1
fi

npm ci
if ! node -e "require('better-sqlite3')" >/dev/null 2>&1; then
  echo "Rebuilding the SQLite native module; Xcode Command Line Tools may be required."
  npm_config_build_from_source=true npm rebuild better-sqlite3
fi
node -e "require('better-sqlite3')"
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt

if [[ ! -f .env ]]; then
  cp .env.example .env
  echo "Created .env with production enabled. Set WHATSAPP_GROUP_NAME before starting."
fi

npm test
echo
echo "Setup complete. Review README.md before enabling production monitoring."
echo "Run ./start-macos.command to start the app."
