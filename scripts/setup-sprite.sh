#!/bin/sh
# Run INSIDE the Sprite, from the repo folder:
#   sh scripts/setup-sprite.sh
# Registers the agent as a Sprite service on port 8080. Services restart on
# every cold wake; the state lives on the durable disk in $DATA_DIR.
set -eu

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR="${DATA_DIR:-$HOME/overthink-data}"
mkdir -p "$DATA_DIR"

node --version
cd "$APP_DIR"
npm test
npm run doctor || true

# Recreate cleanly if it already exists.
sprite-env services delete overthink 2>/dev/null || true
sprite-env services create overthink \
  --cmd node \
  --args "src/server.js" \
  --dir "$APP_DIR" \
  --env "DATA_DIR=$DATA_DIR,PORT=8080" \
  --http-port 8080

sprite-env services list
echo "Logs: tail -f /.sprite/logs/services/overthink.log"
