# Mind map

Maps about any subject, as the source for a chatbot. Each map has its own purpose, kinds of nodes, sliders, link words and questions, and the helper (later also the chatbot) follows them. "About me" is only one of the starting points in `starts.json`. Nodes have ratings and thoughts, links say how two nodes relate and can have thoughts too, and example answers show what a good answer sounds like.

**Private:** Claude never opens the real `app.db`, its copies or backups, or anything the helper is sent or answers. Work on this app uses made-up data only. Put this rule in every brief that touches it.

| File | What it does |
| --- | --- |
| `app.py` | The password, the database and the commands the page uses |
| `helper.py` | The AI helper: asks questions and suggests nodes and links. It saves nothing; Bryden keeps or skips each suggestion |
| `starts.json` | What a new map can start from. Changing it changes no existing map |
| `static/map.js`, `static/app.js` | The drawing of the map, and everything beside it |
| `server` | For its own container: `setup.sh` prepares it, `try-helper` tries the AI with a made-up map, `map-copy` copies the maps out or back. `on-ai` gives it a key on the switchboard. On Proxmox, `mindmap-backup` saves an encrypted copy every night, and `add-to-backup-check` adds it to the monthly check. `unlock-maps` is for Bryden, on the MacBook |
| `preview` | `build.py OUT.html` makes a preview with made-up maps that needs no server |

It runs in its own container, not on `apps`, because what it holds is private.

- **Settings** (environment): `APP_DATA`, `HOST`, `PORT`, `AI_URL`, `AI_KEY_FILE` and `AI_MODELS`, a list in which the first model that answers is used. Without `AI_URL`, the helper asks standard questions. `INSECURE=1` allows signing in without HTTPS, for tests only.
- **Password:** chosen at the first visit. If it's lost, `runuser -u mindmap -- env APP_DATA=/var/lib/mindmap python3 /opt/mindmap/app.py --forget-password` in the container lets the next visitor choose a new one; the maps stay.
- **Private marks:** `private` on a node, link, thought or answer means the chatbot may not use it with anyone but Bryden.
- **What it can reach:** only the AI switchboard, `ai` on port 9292, with a key of its own. Its firewall stops the program from sending anything anywhere else, the internet included. That connection has no HTTPS, and doesn't leave the home server.
- **Backups:** nightly at 2:20, locked before they reach the NAS, 7 daily, 4 weekly and 6 monthly. `unlock-maps check` shows that the newest one opens, and `unlock-maps restore` puts one back. Both need the "Server backup key" from Bitwarden.
- **Updating:** run `server/setup.sh` of the new commit in the container. It keeps the maps and the key, and the program from before stays in `/opt/mindmap.before`.
