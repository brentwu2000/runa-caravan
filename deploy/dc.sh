#!/usr/bin/env bash
# docker compose for the production stack, with the right files and env file.
#   ./dc.sh ps | logs -f server | up -d | run --rm migrate | ...
#   RUNE_LOADTEST=1 ./dc.sh up -d      # adds compose.loadtest.yml (load tests only)
set -euo pipefail
cd "$(dirname "$0")"
if [[ ! -f .env.production ]]; then
  echo "deploy/.env.production is missing (copy .env.production.example)" >&2
  exit 1
fi
files=(-f compose.yml)
if [[ "${RUNE_LOADTEST:-}" == "1" ]]; then
  echo "WARNING: load-test overlay (guest login open). Never with real players." >&2
  files+=(-f compose.loadtest.yml)
fi
exec docker compose "${files[@]}" --env-file .env.production "$@"
