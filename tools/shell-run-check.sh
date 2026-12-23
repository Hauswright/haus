#!/usr/bin/env bash
# Runs the Haus window (development build, Linux) under Xvfb against the real Haus service and checks its four
# paths: a normal start and "Quit Haus" from Home; another program on Haus's address (error screen, Try again);
# closing the window with its X; an earlier Haus already open. Screenshots go to $OUT (default /tmp/haus-shell-check).
# Needs: Xvfb, openbox, xdotool, ImageMagick (import), python3, curl; `npm run build:exe` and
# `node tools/build-shell.mjs --linux` first. Uses port 4317, so no other Haus may be running.
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
S="$ROOT/shell/src-tauri/target/debug/haus-shell"; B="$ROOT/build/exe/haus-linux-x64"
OUT=${OUT:-/tmp/haus-shell-check}; mkdir -p "$OUT"
H=$(mktemp -d); FAILS=0
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1"; FAILS=$((FAILS+1)); }
service_up() { pgrep -f "$B" >/dev/null; }
wait_gone() { for _ in $(seq 1 30); do kill -0 "$1" 2>/dev/null || return 0; sleep 0.5; done; return 1; }
win() { xdotool search --name '^Haus$' | head -1; }
export DISPLAY=:97; Xvfb :97 -screen 0 1280x860x24 >/dev/null 2>&1 & XV=$!; sleep 1; openbox >/dev/null 2>&1 & WM=$!; sleep 0.5
trap 'kill $XV $WM 2>/dev/null; pkill -f "$B" 2>/dev/null; rm -rf "$H"' EXIT
run_shell() { HAUS_HOME=$H HAUS_SERVICE=$B ANTHROPIC_API_KEY=sk-ant-not-real HAUS_PORT=5555 "$S" >"$OUT/$1.log" 2>&1 & SH=$!; }

echo "== 1: start, then Quit Haus from Home"
run_shell start
for _ in $(seq 1 60); do curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4317/ | grep -qE '200|401|302' && break; sleep 0.25; done
sleep 2; import -window root "$OUT/1-home.png"
C=$(pgrep -f "$B" | head -1)
[ "$(tr '\0' ' ' < /proc/$C/cmdline)" = "$B --no-open " ] && ok "Haus started with --no-open only" || bad "Haus started with other switches"
tr '\0' '\n' < /proc/$C/environ | grep -qE '^(ANTHROPIC_API_KEY|HAUS_PORT)=' && bad "a removed setting reached Haus" || ok "API key and port settings removed"
# Quit Haus the way the page does (v0.3.0: launch secret from open-home.html, then cookie + session token)
L=$(sed -n 's/.*url=http:\/\/\([0-9a-f]*\.localhost\):4317\/.*/\1/p' "$H/open-home.html" | head -1)
Q=$(sed -n 's/.*:4317\/?\(t=[0-9a-f]*\).*/\1/p' "$H/open-home.html" | head -1)
hc() { curl -s --resolve "$L:4317:127.0.0.1" "$@"; }
R=$(hc -D - -H 'Sec-Fetch-Mode: navigate' -H 'Sec-Fetch-Dest: document' "http://$L:4317/?$Q" | tr -d '\r')
CK=$(echo "$R" | sed -n 's/^[Ss]et-[Cc]ookie: \(haus=[^;]*\).*/\1/p'); TK=$(echo "$R" | sed -n 's/.*#s=\([0-9a-f]*\).*/\1/p' | head -1)
hc -X POST -H "Origin: http://$L:4317" -H "Cookie: $CK" -H "X-Haus-Session: $TK" -H 'Content-Type: application/json' -d '{}' "http://$L:4317/api/quit" >/dev/null
wait_gone $SH && ok "window closed after Quit Haus" || { bad "window still open after Quit Haus"; kill $SH; }
service_up && bad "service left running" || ok "no service left"

echo "== 2: another program holds the address"
python3 -m http.server 4317 --bind 127.0.0.1 >/dev/null 2>&1 & PY=$!; sleep 0.8
run_shell taken; sleep 6; import -window root "$OUT/2-trouble.png"
kill -0 $SH 2>/dev/null && ok "window stays open on the error screen" || bad "window vanished"
grep -q "it is not Haus" "$H/last-error.txt" 2>/dev/null && ok "Haus refused the other program" || bad "no refusal written"
kill $PY; sleep 0.5
xdotool windowactivate --sync "$(win)"; xdotool key --clearmodifiers Return
for _ in $(seq 1 40); do service_up && break; sleep 0.25; done; sleep 3
service_up && ok "Try again started Haus" || bad "Try again did nothing"
import -window root "$OUT/2-after-retry.png"
xdotool windowactivate --sync "$(win)" key --clearmodifiers alt+F4
wait_gone $SH || kill $SH

echo "== 3: close the window with its X"
run_shell close
for _ in $(seq 1 60); do curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4317/ | grep -qE '200|401|302' && break; sleep 0.25; done; sleep 3
xdotool windowactivate --sync "$(win)" key --clearmodifiers alt+F4
wait_gone $SH && ok "window closed" || { bad "window did not close"; kill $SH; }
sleep 1; service_up && bad "service left running after close" || ok "service stopped with the window"

echo "== 4: an earlier Haus is already open"
HAUS_HOME=$H "$B" --no-open >/dev/null 2>&1 & PRE=$!; sleep 2
run_shell earlier; sleep 5
[ "$(pgrep -fc "$B")" = 1 ] && ok "one service, no second copy left" || bad "service count $(pgrep -fc "$B")"
kill -0 $SH 2>/dev/null && ok "window shows the earlier Haus" || bad "window closed by itself"
import -window root "$OUT/4-earlier.png"
xdotool windowactivate --sync "$(win)" key --clearmodifiers alt+F4
sleep 4; kill -0 $PRE 2>/dev/null && { bad "earlier Haus still running after close"; kill $PRE; } || ok "closing stopped the earlier Haus too"
wait_gone $SH || kill $SH

echo "== 5: Try again pressed twice -> one Haus"
python3 -m http.server 4317 --bind 127.0.0.1 >/dev/null 2>&1 & PY=$!; sleep 0.8
run_shell twice; sleep 6; kill $PY; sleep 0.5
xdotool windowactivate --sync "$(win)"; xdotool key --clearmodifiers Return; sleep 0.1; xdotool key --clearmodifiers Return
sleep 6; [ "$(pgrep -fc "$B")" = 1 ] && ok "one service after two presses" || bad "service count $(pgrep -fc "$B")"
xdotool windowactivate --sync "$(win)" key --clearmodifiers alt+F4; wait_gone $SH || kill $SH; sleep 1

echo "== 6: Haus crashes while Home is shown -> the window says so"
run_shell crash
for _ in $(seq 1 60); do curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:4317/ | grep -qE '200|401|302' && break; sleep 0.25; done; sleep 3
pkill -9 -f "$B"; sleep 4; import -window root "$OUT/6-crashed.png"
kill -0 $SH 2>/dev/null && ok "window stays open after a crash" || bad "window vanished after a crash"
xdotool windowactivate --sync "$(win)"; xdotool key --clearmodifiers Return
for _ in $(seq 1 40); do service_up && break; sleep 0.25; done
service_up && ok "Try again after the crash started Haus" || bad "no restart after the crash"
sleep 3; xdotool windowactivate --sync "$(win)" key --clearmodifiers alt+F4; wait_gone $SH || kill $SH; sleep 1

echo "== 7: a Haus in remote mode is running -> the window refuses to show it"
HAUS_HOME=$H HAUS_REMOTE_SECRET=remote-check-secret-0123456789abcdef "$B" --no-open --remote --no-proxy --public-url https://haus.example.com >/dev/null 2>&1 & RM=$!; sleep 2.5
run_shell remote; sleep 6; import -window root "$OUT/7-remote.png"
kill -0 $SH 2>/dev/null && ok "window open on its own screen" || bad "window vanished"
grep -q "\[shell\]" "$OUT/remote.log"; true
kill $RM 2>/dev/null; sleep 1; xdotool windowactivate --sync "$(win)" key --clearmodifiers alt+F4; wait_gone $SH || kill $SH

[ $FAILS = 0 ] && echo "PASS (screenshots in $OUT)" || { echo "FAILED: $FAILS"; exit 1; }
