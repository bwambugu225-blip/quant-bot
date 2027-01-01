#!/usr/bin/env bash
# Assembles the Vercel output: the options terminal build at the root.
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
echo "Assembled $OUT"
