#!/bin/sh
# Packs each plugin folder into an installable <name>.physcadplugin (a plain zip).
set -e
cd "$(dirname "$0")"
for p in weldments wireframe; do
  rm -f "$p.physcadplugin"
  (cd "$p" && zip -q -r "../$p.physcadplugin" . -x '.*')
  echo "$p.physcadplugin"
done
