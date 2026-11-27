#!/bin/sh
# Packs the plugin folder into an installable weldments.physcadplugin (a plain zip).
# (deprecated/wireframe.physcadplugin is the last separate Wireframe: it is no longer rebuilt.)
set -e
cd "$(dirname "$0")"
mkdir -p dist
for p in weldments; do
  rm -f "dist/$p.physcadplugin"
  (cd "$p" && zip -q -r "../dist/$p.physcadplugin" . -x '.*')
  echo "dist/$p.physcadplugin"
done
