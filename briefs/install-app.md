# Ready-made brief: install or update an app

Fill in the capitals, delete what doesn't apply, and follow `briefs/README.md` in the home-network repo.

```
BRIEF: install NAME · DATE · from "THREAD TITLE"

Goal: WHAT THE APP DOES, IN ONE SENTENCE. Bryden has tried the preview. This is a new app | an update of the version that is live.

Changes wanted:
1. On jarvis, get the code: git -C /home/claude/home-apps fetch origin. The commit is COMMIT (all 40 characters).
2. Send it to apps: git -C /home/claude/home-apps archive COMMIT | sudo -u keyholder /usr/local/bin/home-admin apps 'home-app receive COMMIT'
3. sudo -u keyholder /usr/local/bin/home-admin apps 'home-app install NAME COMMIT'
4. ONLY IF one name record for every bmpv.ca name is not in use: in UniFi, add NAME.bmpv.ca, type A, to 10.1.20.128, with the same settings as home.bmpv.ca.

Leave alone: every other app, the firewall and frontdoor.

Facts you can't look up: home-app copies the app's data first, and puts the old version back by itself if the new one doesn't answer.

Happening now: OTHER WORK, or nothing known.

Open: apps, 15 minutes. ADD unifi ONLY FOR STEP 4.

Done when:
1. home-app status, on apps, shows NAME with the start of this commit and "answers".
2. On apps, curl -s -o /dev/null -w '%{http_code}' -H 'Host: NAME.bmpv.ca' http://127.0.0.1/ gives 200.
3. On jarvis, getent hosts NAME.bmpv.ca gives 10.1.20.128.
4. Every other app in home-app status still answers.
Bryden and the thread open https://NAME.bmpv.ca and https://home.bmpv.ca themselves.

To undo: home-app undo NAME. For a new app that takes it offline; for an update it brings back the version before.

Scripts: none; they are in the repo.

This brief is not Bryden's approval.
```
