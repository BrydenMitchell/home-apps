#!/bin/bash
# Prepares the container "pc", which holds the PC switch. Runs inside it as root, from the unpacked folder pc/server. Safe to run again.
# It keeps the keys. It can reach nothing but the gaming PC, the router (names) and the internet (updates).
set -euo pipefail
cd "$(dirname "$0")"
export DEBIAN_FRONTEND=noninteractive
apt="apt-get install -y -qq --no-install-recommends -o Dpkg::Options::=--force-confold"

# Firewall first, before anything listens
cat > /etc/nftables.conf <<'NFT'
#!/usr/sbin/nft -f
flush ruleset
table inet pc {
	chain input {
		type filter hook input priority filter; policy drop;
		iif "lo" accept
		ct state established,related accept
		meta l4proto { icmp, ipv6-icmp } accept
		ip saddr 10.1.20.128 tcp dport 8080 accept comment "frontdoor"
		ip saddr 10.1.20.84 tcp dport 8080 accept comment "jarvis, which also needs its own key"
		ip saddr { 10.1.20.4, 10.1.20.5, 10.1.20.84 } tcp dport 22 accept comment "Claude access"
	}
	chain output {
		type filter hook output priority filter; policy accept;
		oif "lo" accept
		ct state established,related accept
		ip daddr 10.1.10.93 tcp dport 9293 accept comment "the PC's helper"
		ip daddr { 10.1.10.93, 10.1.10.255, 255.255.255.255 } udp dport 9 accept comment "wake signal"
		udp sport 68 udp dport 67 accept comment "address from the router"
		ip daddr { 10.1.10.1, 10.1.20.1 } udp dport 53 accept comment "names from the router"
		ip daddr { 10.1.10.1, 10.1.20.1 } tcp dport 53 accept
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
printf 'AllowUsers root claude-look\nPermitRootLogin prohibit-password\nPasswordAuthentication no\nKbdInteractiveAuthentication no\n' > /etc/ssh/sshd_config.d/10-pc.conf
systemctl disable -q --now ssh.socket 2>/dev/null || true
systemctl enable -q ssh.service; systemctl restart ssh.service
apt-get full-upgrade -y -qq -o Dpkg::Options::=--force-confold >/dev/null
$apt curl unattended-upgrades python3-flask python3-waitress >/dev/null
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades

id pc-switch >/dev/null 2>&1 || useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin pc-switch
install -d -m 750 -g pc-switch /etc/pc-switch
# The key that the PC's helpers accept. Made here once and never shown
[ -s /etc/pc-switch/pc.key ] || head -c 48 /dev/urandom | base64 -w0 | tr -dc 'A-Za-z0-9' > /etc/pc-switch/pc.key
chown root:pc-switch /etc/pc-switch/pc.key; chmod 640 /etc/pc-switch/pc.key

# The program's files belong to root, so it can't change itself
rm -rf /opt/pc-switch.new; install -d -m 755 /opt/pc-switch.new
cp -r ../app.py ../templates ../static /opt/pc-switch.new/
chown -R root:root /opt/pc-switch.new; chmod -R u=rwX,go=rX /opt/pc-switch.new
rm -rf /opt/pc-switch.before; [ ! -e /opt/pc-switch ] || mv /opt/pc-switch /opt/pc-switch.before
mv /opt/pc-switch.new /opt/pc-switch
install -m 755 pc-caller /usr/local/sbin/pc-caller

cat > /etc/systemd/system/pc-switch.service <<'UNIT'
[Unit]
Description=PC switch
Wants=network-online.target
After=network-online.target nftables.service
[Service]
User=pc-switch
WorkingDirectory=/opt/pc-switch
Environment=HOST=0.0.0.0 PC_PAGE_FROM=10.1.20.128 PYTHONDONTWRITEBYTECODE=1
ExecStart=/usr/bin/python3 /opt/pc-switch/app.py
Restart=always
RestartSec=5
MemoryMax=192M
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
systemctl enable -q pc-switch; systemctl restart pc-switch
for i in $(seq 20); do curl -fs http://127.0.0.1:8080/health >/dev/null && break; sleep 1; done
curl -fsS http://127.0.0.1:8080/health >/dev/null
echo "Installed. The PC switch answers."
