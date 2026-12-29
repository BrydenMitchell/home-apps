#!/bin/bash
# Prepares the container apps (111) for small apps. Runs there as root, from an unpacked copy of this repo. Safe to run again.
# It doesn't change the live homepage or its nginx settings.
set -euo pipefail
cd "$(dirname "$0")"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends git nginx sqlite3 curl python3-flask python3-waitress python3-pil python3-fpdf >/dev/null
install -d -m 755 /opt/apps /var/lib/home-app /var/lib/home-app/installed /opt/homepage
install -d -m 700 /var/lib/home-app/incoming /var/backups/apps
install -m 755 home-app /usr/local/sbin/home-app
install -m 644 ../homepage/{build.py,template.html,sites.json} /opt/homepage/
cat > /etc/systemd/system/app@.service <<'UNIT'
[Unit]
Description=Home app %i
After=network.target

[Service]
User=app-%i
Group=app-%i
WorkingDirectory=/opt/apps/%i/current
Environment=APP_DATA=/var/lib/apps/%i PYTHONDONTWRITEBYTECODE=1
ExecStart=/usr/bin/python3 -m waitress --unix-socket=/run/apps/%i/app.sock --unix-socket-perms=660 app:app
Restart=on-failure
RestartSec=2
StateDirectory=apps/%i
StateDirectoryMode=0700
RuntimeDirectory=apps/%i
RuntimeDirectoryMode=0750
UMask=0077
MemoryMax=512M
NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=yes
ProtectProc=invisible
PrivateTmp=yes
RestrictSUIDSGID=yes
LockPersonality=yes
SystemCallFilter=@system-service
RestrictAddressFamilies=AF_UNIX

[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/home-app-copy.service <<'UNIT'
[Unit]
Description=Copy every app's database

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/home-app copy
UNIT
cat > /etc/systemd/system/home-app-copy.timer <<'UNIT'
[Unit]
Description=Copy every app's database each night, before the container's backup at 2:30

[Timer]
OnCalendar=*-*-* 01:45
Persistent=true

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable -q --now home-app-copy.timer
echo "apps is ready for apps"
