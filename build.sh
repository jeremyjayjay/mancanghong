#!/bin/sh
set -eu

mkdir -p dist
cp server.js package.json run.sh dist/
cp -R src public dist/
chmod 755 dist/run.sh
