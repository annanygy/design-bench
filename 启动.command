#!/bin/zsh
set -eu
cd -- "${0:A:h}"
if [[ ! -e private/round.json && ! -e private/votes.sqlite3 && ! -d web/exhibits ]]; then
  exec python3 -B backend/server.py --demo --open
fi
exec python3 -B backend/server.py --open
