#!/usr/bin/env bash
# ONE command builds every browser template (Chrome + Node baked in) and prints the env lines.
# Usage:  E2B_API_KEY=... bash scripts/build-browser-templates.sh
# Needs the E2B CLI once:  npm i -g @e2b/cli   (then: e2b auth login)
set -euo pipefail
cd "$(dirname "$0")/../e2b-template"
command -v e2b >/dev/null || { echo "Install the E2B CLI first: npm i -g @e2b/cli && e2b auth login"; exit 1; }
e2b template build -n agenticvenus-browser      -d e2b.Dockerfile --cpu-count 2 --memory-mb 2048
e2b template build -n agenticvenus-browser-pro  -d e2b.Dockerfile --cpu-count 4 --memory-mb 4096
e2b template build -n agenticvenus-browser-plus -d e2b.Dockerfile --cpu-count 4 --memory-mb 8192
e2b template build -n agenticvenus-browser-max  -d e2b.Dockerfile --cpu-count 8 --memory-mb 8192
cat <<'ENV'

Done. Set these in the server / bridge environment (next to E2B_API_KEY) and restart:
E2B_TEMPLATE=agenticvenus-browser
E2B_TEMPLATE_PRO=agenticvenus-browser-pro
E2B_TEMPLATE_PLUS=agenticvenus-browser-plus
E2B_TEMPLATE_MAX=agenticvenus-browser-max
ENV
