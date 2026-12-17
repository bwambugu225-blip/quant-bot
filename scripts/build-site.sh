#!/usr/bin/env bash
# Assembles the Vercel output: the terminal build at the root, plus the OAuth
# callback bridge at "/callback.html". Run by Vercel via vercel.json.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/public_out"

# The repo is an npm workspace, so the lockfile and install live at the root.
# Vercel can export NODE_ENV=production during the build, which makes a plain
# `npm ci` skip devDependencies and breaks `vite build`. Install them explicitly.
cd "$ROOT"
npm ci --include=dev --no-audit --no-fund
npm run build --workspace=deriv-replica

cd "$ROOT"
rm -rf "$OUT"
mkdir -p "$OUT"

cp -r deriv-replica/dist/. "$OUT/"
if [ -f callback.html ]; then cp callback.html "$OUT/callback.html"; fi

echo "Assembled $OUT"
