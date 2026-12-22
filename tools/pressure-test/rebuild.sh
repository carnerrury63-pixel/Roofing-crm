#!/bin/bash
# Rebuild the app and restart the private test copy on the same database.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$DIR/../.." && pwd)"
cd "$ROOT" && npx tsc -b && npm run build -w @reroof/web > /tmp/build.log 2>&1 || { tail -30 /tmp/build.log; exit 1; }
pkill -f "node env.mjs" || true; pkill -f "next start -p 3140" || true; pkill -f next-server || true; sleep 3
cd "$DIR" && (node env.mjs > state/env.log 2>&1 &)
for i in $(seq 1 60); do grep -q READY state/env.log 2>/dev/null && break; sleep 1; done
# Apply any new migrations to the existing test database.
cd "$ROOT/apps/web" && DATABASE_URL=postgres://owner:pw2@localhost:54340/app node --experimental-strip-types scripts/migrate.ts | tail -1
echo RESTARTED
