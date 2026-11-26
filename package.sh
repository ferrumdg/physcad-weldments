#!/bin/sh
# Packs each plugin folder into an installable <name>.physcadplugin (a plain zip).
set -e
cd "$(dirname "$0")"
mkdir -p dist
for p in weldments wireframe; do
  rm -f "dist/$p.physcadplugin"
  (cd "$p" && zip -q -r "../dist/$p.physcadplugin" . -x '.*')
  echo "dist/$p.physcadplugin"
done
