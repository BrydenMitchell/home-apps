# Mind map

Where Bryden keeps likes, dislikes and the reasons for them, as the source for a chatbot that answers as Bryden would. Nodes (things, reasons, opinions) have ratings on sliders Bryden chooses, and thoughts, links say how two nodes relate and can have thoughts too, and example answers show opinions and writing style.

**Private:** Claude never opens the real `app.db`, its copies or backups, or anything the helper is sent or answers. Work on this app uses made-up data only. Put this rule in every brief that touches it.

| File | What it does |
| --- | --- |
| `app.py` | The password, the database and the commands the page uses |
| `helper.py` | The AI helper: asks questions and suggests nodes and links. It saves nothing; Bryden keeps or skips each suggestion |
| `questions.json` | The questions on the Answers page |
| `static/map.js`, `static/app.js` | The drawing of the map, and everything beside it |
| `preview` | `build.py OUT.html` makes a preview with a made-up person that needs no server |

It runs in its own container, not on `apps`, because what it holds is private.

- **Settings** (environment): `APP_DATA`, `HOST`, `PORT`, `AI_URL`, `AI_KEY_FILE` and `AI_MODELS`, a list in which the first model that answers is used. Without `AI_URL`, the helper asks standard questions. `INSECURE=1` allows signing in without HTTPS, for tests only.
- **Password:** chosen at the first visit. If it's lost, `python3 app.py --forget-password` as the app's own user lets the next visitor choose a new one; the map stays.
- **Private marks:** `private` on a node, link, thought or answer means the chatbot may not use it with anyone but Bryden.
