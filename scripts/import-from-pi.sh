#!/usr/bin/env bash
# Copy your settings from a QTHClock on a Raspberry Pi into the Docker
# install on this machine (callsign, grid, plugins, display layout, caches).
#
#   bash scripts/import-from-pi.sh pi@192.0.2.20             # Pi folder ~/qthclock
#   bash scripts/import-from-pi.sh pi@192.0.2.20 /home/pi/qc  # another folder
#
# Run it from the QTHClock folder on this machine. Needs SSH access to the Pi.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $# -ge 1 ]] || { sed -n '2,8p' "$0"; exit 1; }
pi=$1
dir=${2:-qthclock}
if docker info >/dev/null 2>&1; then DOCKER=(docker); else DOCKER=(sudo docker); fi
compose() { "${DOCKER[@]}" compose "$@"; }

echo "Reading $dir/config.json and $dir/data from $pi…"
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
# config.json goes to the top of /data; the Pi's data/ folder contents too.
ssh "$pi" "cd $dir && tar czf - config.json -C data ." >"$tmp"
tar tzf "$tmp" | grep -qx 'config.json' || { echo "No config.json found in $dir on $pi"; exit 1; }

compose build -q
compose stop qthclock 2>/dev/null || true
compose run --rm --no-deps -T --entrypoint tar qthclock xzf - -C /data <"$tmp"
compose up -d --wait
echo
echo "Imported. QTHClock is running here with your Pi's settings."
echo "Stop it on the Pi so both don't run:  ssh $pi 'systemctl --user disable --now qthclock'"
