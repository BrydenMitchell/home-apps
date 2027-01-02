#!/bin/bash
# Prepares the container "mindmap". Runs inside it as root, from the unpacked folder mindmap/server. Safe to run again: it keeps the maps and the key.
# Private: it never opens the maps, and the program itself can reach nothing but the AI switchboard, not even the internet.
set -euo pipefail
cd "$(dirname "$0")"
export DEBIAN_FRONTEND=noninteractive
apt="apt-get install -y -qq --no-install-recommends -o Dpkg::Options::=--force-confold"

id mindmap >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin mindmap

# Firewall first, before anything listens
cat > /etc/nftables.conf <<'NFT'
#!/usr/sbin/nft -f
flush ruleset
table inet mindmap {
	chain input {
		type filter hook input priority filter; policy drop;
		iif "lo" accept
		ct state established,related accept
		meta l4proto { icmp, ipv6-icmp } accept
		ip saddr 10.1.20.128 tcp dport 8080 accept comment "frontdoor"
		ip saddr { 10.1.20.4, 10.1.20.5, 10.1.20.84 } tcp dport 22 accept comment "Claude access"
	}
	chain output {
		type filter hook output priority filter; policy accept;
		oif "lo" accept
		ct state established,related accept
		ip daddr 10.1.20.228 tcp dport 9292 accept comment "ai: switchboard"
		meta skuid "mindmap" reject comment "the program can't send the maps anywhere else"
		udp sport 68 udp dport 67 accept comment "address from the router"
		ip daddr 10.1.20.1 udp dport 53 accept comment "names from the router"
		ip daddr 10.1.20.1 tcp dport 53 accept
		meta l4proto ipv6-icmp accept
		meta nfproto ipv6 reject comment "IPv4 only, so home machines can't be reached another way"
		ip daddr { 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16 } reject
	}
}
NFT
chmod 755 /etc/nftables.conf
apt-get update -qq
$apt nftables >/dev/null
systemctl enable -q nftables; systemctl restart nftables
# SSH is only for Claude's look-only and approved access, set up by new-machines-access in home-network. Without its keys nobody can sign in
$apt openssh-server >/dev/null
printf 'AllowUsers root claude-look\nPermitRootLogin prohibit-password\nPasswordAuthentication no\nKbdInteractiveAuthentication no\n' > /etc/ssh/sshd_config.d/10-mindmap.conf
systemctl disable -q --now ssh.socket 2>/dev/null || true
systemctl enable -q ssh.service; systemctl restart ssh.service
apt-get full-upgrade -y -qq -o Dpkg::Options::=--force-confold >/dev/null
$apt curl unattended-upgrades python3-flask python3-waitress >/dev/null
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades

# The key for the AI switchboard is made on ai and put in this file from Proxmox, never shown. Until then the helper can't use the models
install -d -m 750 -g mindmap /etc/mindmap
[ -e /etc/mindmap/ai.key ] || install -m 640 -g mindmap /dev/null /etc/mindmap/ai.key

# The program's files belong to root, so it can't change itself
rm -rf /opt/mindmap.new; install -d -m 755 /opt/mindmap.new
cp -r ../app.py ../helper.py ../starts.json ../templates ../static /opt/mindmap.new/
chown -R root:root /opt/mindmap.new; chmod -R u=rwX,go=rX /opt/mindmap.new
rm -rf /opt/mindmap.before; [ ! -e /opt/mindmap ] || mv /opt/mindmap /opt/mindmap.before
mv /opt/mindmap.new /opt/mindmap
install -m 755 map-copy try-helper /usr/local/sbin/

cat > /etc/systemd/system/mindmap.service <<'UNIT'
[Unit]
Description=Mind map
Wants=network-online.target
After=network-online.target nftables.service
[Service]
User=mindmap
WorkingDirectory=/opt/mindmap
StateDirectory=mindmap
StateDirectoryMode=0700
UMask=0077
Environment=HOST=0.0.0.0 APP_DATA=/var/lib/mindmap PYTHONDONTWRITEBYTECODE=1
Environment=AI_URL=http://10.1.20.228:9292/v1 AI_KEY_FILE=/etc/mindmap/ai.key
ExecStart=/usr/bin/python3 /opt/mindmap/app.py
Restart=always
RestartSec=5
MemoryMax=384M
LimitCORE=0
NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
RestrictAddressFamilies=AF_INET AF_UNIX
SystemCallFilter=@system-service
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable -q mindmap; systemctl restart mindmap
for i in $(seq 20); do curl -fs http://127.0.0.1:8080/health >/dev/null && break; sleep 1; done
curl -fsS http://127.0.0.1:8080/health >/dev/null
echo "Installed. The mind map answers."
