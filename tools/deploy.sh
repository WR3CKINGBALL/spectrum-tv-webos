#!/usr/bin/env bash
# Build Spectrum TV and install it on the TV over SSH (Git Bash on Windows, PuTTY's plink).
# It doesn't open the app unless you pass --launch, because opening it takes over the TV screen.
#
#   tools/deploy.sh            build + install
#   tools/deploy.sh --launch   build + install + open on the TV
set -euo pipefail
cd "$(dirname "$0")/.."

# Your TV's address, root password and SSH host key go in tools/tv.env (copy tools/tv.env.example;
# it's kept out of git). Variables already set in the environment win.
[ -f tools/tv.env ] && . tools/tv.env
: "${TV_HOST:?set TV_HOST in tools/tv.env (see tools/tv.env.example)}"
TV_PASS="${TV_PASS:-alpine}"        # Homebrew Channel's default root password
: "${TV_HOSTKEY:?set TV_HOSTKEY in tools/tv.env (see tools/tv.env.example)}"
PLINK="${PLINK:-/c/Program Files/PuTTY/plink.exe}"
tv() { "$PLINK" -ssh -batch -hostkey "$TV_HOSTKEY" -pw "$TV_PASS" "root@$TV_HOST" "$@"; }

python tools/build.py
IPK="$(ls -t dist/*.ipk | head -1)"
node tools/cdp_blank.js "$TV_HOST" || true          # end the stream cleanly before the app is killed
echo "uploading $IPK"
tv "cat > /tmp/spectrumtv.ipk" < "$IPK"
tv -m "$(cygpath -w tools/tv_install.sh)"

if [ "${1:-}" = "--launch" ]; then
  # Right after an install webOS switches back to the last input, which can swallow a launch;
  # wait, launch, and retry once if the app isn't in front.
  sleep 8
  for attempt in 1 2; do
    tv "luna-send -n 1 luna://com.webos.applicationManager/launch '{\"id\":\"org.local.spectrumtv\"}'" >/dev/null
    sleep 5
    if tv "luna-send -n 1 luna://com.webos.applicationManager/getForegroundAppInfo '{}'" | grep -q org.local.spectrumtv; then
      echo "launched"; break
    fi
  done
fi
