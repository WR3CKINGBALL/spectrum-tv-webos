#!/bin/sh
# Runs on the TV (via tools/deploy.sh): installs /tmp/spectrumtv.ipk with the TV's app
# installer, then restarts the helper server so it runs the new code. Doesn't open the app.
ID=org.local.spectrumtv
IPK=/tmp/spectrumtv.ipk
LOG=/tmp/spectrumtv-install.log

curl -s -m 2 -X POST http://127.0.0.1:8765/quit >/dev/null 2>&1

luna-send -i 'luna://com.webos.appInstallService/dev/install' \
  "{\"id\":\"$ID\",\"ipkUrl\":\"$IPK\",\"subscribe\":true}" >"$LOG" 2>&1 &
PID=$!
RESULT=timeout
i=0
while [ $i -lt 120 ]; do
  if grep -q '"installed"' "$LOG"; then RESULT=installed; break; fi
  if grep -qiE 'failed|returnValue": *false' "$LOG"; then RESULT=failed; break; fi
  sleep 1
  i=$((i + 1))
done
kill $PID 2>/dev/null
echo "install: $RESULT"
tail -c 600 "$LOG"; echo
rm -f "$IPK"

if [ "$RESULT" = installed ]; then
  APPDIR=/media/developer/apps/usr/palm/applications/$ID
  # The Homebrew Channel runs these at boot: 40 adds the newer root certificates sign-in needs,
  # 41 starts the helper server (the app itself can't). Copied only when missing or changed.
  INITD=/var/lib/webosbrew/init.d
  mkdir -p "$INITD"
  for f in certs/40-spectrumtv-certs server/41-spectrumtv-helper; do
    dst="$INITD/$(basename "$f")"
    if ! cmp -s "$APPDIR/$f" "$dst"; then
      cp "$APPDIR/$f" "$dst" && chmod 755 "$dst" && echo "boot script installed: $(basename "$f")"
      # apply the certificates now rather than at the next reboot
      [ "$f" = certs/40-spectrumtv-certs ] && sh "$dst"
    fi
  done
  sh "$APPDIR/server/start.sh"
fi
