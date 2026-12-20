#!/bin/bash
# Starts the visible browser. Runs once per sandbox boot (called by the e2b desktop SDK as "startxfce4").
export DISPLAY="${DISPLAY:-:0}"
TZ_FILE=/home/user/.venus-tz
[ -f "$TZ_FILE" ] && export TZ="$(cat $TZ_FILE)"
# Time zone and language of the person (the server passes TZ / VENUS_LANG when it creates the sandbox).
LANG_ARG=""
[ -n "$VENUS_LANG" ] && LANG_ARG="--lang=$VENUS_LANG"

openbox >/dev/null 2>&1 &

# Persistent profile = cookies, logins, extensions and settings survive pause/resume. Chrome keeps it in /home/user/.chrome-agent
# (the same folder the agent runner uses, so there is exactly ONE Chrome and ONE profile).
mkdir -p /home/user/.chrome-agent
xsetroot -solid black 2>/dev/null
# The themed new-tab page (agent buddy, bubble, clock) is a tiny local site; Chrome is pointed to it by policy.
mkdir -p /home/user/venus-newtab; [ -f /home/user/venus-newtab/config.js ] || echo 'window.VENUS={};' > /home/user/venus-newtab/config.js
# One watchdog only: the server also starts one (ensureBrowserOnly) with this same lock.
# Two watchdogs racing to relaunch Chrome opened extra windows/tabs. Blocking flock: if
# the server's watchdog is active this script waits (staying alive for the SDK) and takes
# over if that watchdog ever dies. NOTE: needs a template rebuild to take effect.
exec 9>/tmp/browser-watch2.lock
command -v flock >/dev/null 2>&1 && flock 9
# Watchdog: if Chrome is closed (by the person or a crash) it is back within a second, so nothing else is ever on screen.
# Make every Chrome window fill the whole screen.
fit() {
  GEO=$(xdotool getdisplaygeometry 2>/dev/null) || return
  W=${GEO% *}; H=${GEO#* }
  for wid in $(xdotool search --onlyvisible --name " - Google Chrome$" 2>/dev/null); do
    eval "$(xdotool getwindowgeometry --shell $wid 2>/dev/null)"
    if [ "${WIDTH:-0}" -gt 300 ] 2>/dev/null && { [ "$WIDTH" -lt $((W-8)) ] || [ "$HEIGHT" -lt $((H-8)) ]; }; then
      xdotool windowmove $wid 0 0 windowsize $wid $W $H 2>/dev/null
    fi
  done
}
while true; do
  pgrep -f "http.server 8765" >/dev/null 2>&1 || { (cd /home/user/venus-newtab && setsid nohup python3 -m http.server 8765 --bind 127.0.0.1 >/dev/null 2>&1 < /dev/null &); sleep 1; }
  # the agent (or a profile restore) is restarting Chrome on purpose: do not race it
  if [ -n "$(find /tmp/chrome-restart.lock -mmin -2 2>/dev/null)" ]; then sleep 1; continue; fi
  if ! pgrep -f "remote-debugging-port=9222" >/dev/null 2>&1; then
  google-chrome --no-sandbox --test-type --no-first-run --no-default-browser-check \
  --disable-blink-features=AutomationControlled --disable-features=Translate,InfiniteSessionRestore \
  --remote-debugging-port=9222 --user-data-dir=/home/user/.chrome-agent \
  --window-position=0,0 --window-size=$(xdotool getdisplaygeometry 2>/dev/null | tr " " "," || echo 1920,1080) --password-store=basic $LANG_ARG http://127.0.0.1:8765/ >/dev/null 2>&1 &
  fi
  fit
  sleep 1
done
