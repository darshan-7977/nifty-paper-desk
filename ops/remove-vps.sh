#!/usr/bin/env bash
set -euo pipefail
cd /opt/nifty-paper-desk
test "$(pwd -P)" = /opt/nifty-paper-desk
case "$(git remote get-url origin)" in
  https://github.com/darshan-7977/nifty-paper-desk|https://github.com/darshan-7977/nifty-paper-desk.git|git@github.com:darshan-7977/nifty-paper-desk.git) ;;
  *) printf 'Unexpected Git remote. Stopping.\n' >&2; exit 1 ;;
esac

service=nifty-paper-ngrok.service
if systemctl cat "$service" >/dev/null 2>&1; then
    test "$(systemctl show -p FragmentPath --value "$service")" = "/etc/systemd/system/$service"
    grep -Fq '/opt/nifty-paper-ngrok/ngrok start paper-monitor' "/etc/systemd/system/$service"
    has_service=1
else
    has_service=0
fi

case "${1:-}" in
    backup)
        if [ "$has_service" = 1 ]; then systemctl stop "$service"; fi
        docker compose -p nifty-paper-desk stop >&2
        temp=$(mktemp -d /tmp/nifty-paper-desk-removal.XXXXXXXXXX)
        cd desk-data
        files=()
        for item in logs orders ticks backtests live-orders paper-worker-state.json; do
            if [ -e "$item" ]; then files+=("$item"); fi
        done
        if [ "${#files[@]}" -gt 0 ]; then
            tar --create --gzip --file="$temp/records.tar.gz" -- "${files[@]}"
        else
            tar --create --gzip --file="$temp/records.tar.gz" --files-from=/dev/null
        fi
        printf '%s\n' "$temp"
        sha256sum "$temp/records.tar.gz" | cut -d ' ' -f1
        ;;
    remove)
        temp="${2:-}"
        if [[ ! "$temp" =~ ^/tmp/nifty-paper-desk-removal\.[A-Za-z0-9]{10}$ ]]; then exit 1; fi
        test -f "$temp/records.tar.gz"
        for folder in /opt/nifty-paper-desk /opt/nifty-paper-ngrok /etc/nifty-paper-desk; do
            if [ -e "$folder" ] || [ -L "$folder" ]; then test "$(realpath -e "$folder")" = "$folder"; fi
        done
        if [ "$has_service" = 1 ]; then
            systemctl disable --now "$service"
            rm -- "/etc/systemd/system/$service"
            systemctl daemon-reload
        fi
        docker compose -p nifty-paper-desk down
        cd /opt
        rm -rf --one-file-system -- /opt/nifty-paper-desk /opt/nifty-paper-ngrok /etc/nifty-paper-desk
        rm -- "$temp/records.tar.gz"
        rmdir -- "$temp"
        ;;
    *) exit 2 ;;
esac
