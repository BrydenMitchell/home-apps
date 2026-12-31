#!/bin/bash
# Installs the PC switch's helper in Ubuntu on gpu-ai. Runs as root, from this folder. Safe to run again.
#   install.sh ADDRESS     the address of the PC switch, the only machine that may talk to the helper
set -euo pipefail
[ "$(hostname)" = gpu-ai ] && [ "$(id -u)" = 0 ] || { echo "Run this as root on gpu-ai." >&2; exit 1; }
[[ ${1:-} =~ ^10\.1\.[0-9]{1,3}\.[0-9]{1,3}$ ]] || { echo "Usage: install.sh ADDRESS" >&2; exit 1; }
install -m 755 pc-helper /usr/local/sbin/pc-helper
cat > /etc/systemd/system/pc-helper.service <<'UNIT'
[Unit]
Description=Helper of the PC switch
After=network-online.target nftables.service
Wants=network-online.target
[Service]
ExecStart=/usr/local/sbin/pc-helper
Restart=always
RestartSec=5
ProtectHome=yes
PrivateTmp=yes
[Install]
WantedBy=multi-user.target
UNIT
rule="ip saddr $1 tcp dport 9293 accept comment \"PC switch\""
sed -i '/comment "PC switch"/d' /etc/nftables.conf
sed -i "/comment \"ai: switchboard\"/a\\\t\t$rule" /etc/nftables.conf
grep -q "$rule" /etc/nftables.conf || { echo "The firewall line wasn't added." >&2; exit 1; }
nft -c -f /etc/nftables.conf
systemctl restart nftables
systemctl daemon-reload
systemctl enable -q pc-helper; systemctl restart pc-helper
sleep 2; systemctl is-active pc-helper
