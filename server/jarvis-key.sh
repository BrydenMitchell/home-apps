#!/bin/bash
# Gives Claude on jarvis a key that can only read this repo. Run on the MacBook, with all access closed on https://approver.
# The private half is made on jarvis and never leaves it. Safe to run again.
# UNDO: gh repo deploy-key list -R BrydenMitchell/home-apps, then: gh repo deploy-key delete ID -R BrydenMitchell/home-apps
#       on jarvis: sudo rm -r /home/claude/home-apps /home/claude/.ssh/home-apps-read /home/claude/.ssh/home-apps-read.pub
set -euo pipefail
R=BrydenMitchell/home-apps V=bryden@10.1.20.84
s() { ssh -o BatchMode=yes -o ConnectTimeout=10 "$V" "$@"; }
s 'sudo -u claude bash -s' <<'X'
set -euo pipefail; cd; install -d -m 700 .ssh
[ -e .ssh/home-apps-read ] || ssh-keygen -q -t ed25519 -N '' -C 'jarvis, reads home-apps' -f .ssh/home-apps-read
# GitHub's own key, as published at https://api.github.com/meta
echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' > .ssh/home-apps-known-hosts
X
pub=$(s 'sudo cat /home/claude/.ssh/home-apps-read.pub'); [[ $pub == "ssh-ed25519 "* ]]
key=$(cut -d' ' -f2 <<< "$pub")
if ! gh api "repos/$R/keys" --jq '.[].key' | grep -qF "$key"; then
  gh api "repos/$R/keys" -f title='jarvis, read only' -f key="$pub" -F read_only=true --jq '"added, read only: \(.read_only)"'
fi
s 'sudo -u claude bash -s' <<'X'
set -euo pipefail; cd
c="ssh -F none -i ~/.ssh/home-apps-read -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=~/.ssh/home-apps-known-hosts"
[ -d home-apps/.git ] || GIT_SSH_COMMAND="$c" git clone -q git@github.com:BrydenMitchell/home-apps.git home-apps
git -C home-apps config core.sshCommand "$c"; git -C home-apps fetch -q origin
echo "reads: $(git -C home-apps log -1 --format=%h\ %s origin/main)"
if git -C home-apps push -q origin origin/main:refs/heads/write-test 2>/dev/null; then echo "PROBLEM: the key can write"; exit 1; else echo "writing is refused, as it should be"; fi
X
