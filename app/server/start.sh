#!/bin/sh
# Starts the Spectrum TV helper server (server.js) if it isn't already answering.
# Called by the app's launcher page through the Homebrew Channel, and safe to run any time.
DIR="$(cd "$(dirname "$0")" && pwd)"
PORT=8765

if curl -s -m 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
  echo "running"
  exit 0
fi

mkdir -p /var/lib/spectrumtv/cache
chmod 755 "$DIR/esbuild" 2>/dev/null
SPX_CACHE=/var/lib/spectrumtv/cache SPX_ESBUILD="$DIR/esbuild" \
  nohup /usr/bin/node "$DIR/server.js" >>/tmp/spectrumtv-server.out 2>&1 </dev/null &

i=0
while [ $i -lt 20 ]; do
  if curl -s -m 1 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
    echo "started"
    exit 0
  fi
  sleep 1
  i=$((i + 1))
done
echo "failed to start; see /tmp/spectrumtv-server.out and /tmp/spectrumtv.log"
exit 1
