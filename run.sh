#!/bin/sh
set -eu

PORT="${PORT:-8000}"
export PORT
exec node server.js
