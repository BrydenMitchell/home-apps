# home-apps

Small web apps for Bryden's home network. Each app is one folder, and all of them run on the container `apps` (111). The rules for new apps are in the [App request policy](https://claude.ai/artifact/UbQifD5sY7EhRWUXJzYGnC): read it before you start one.

No keys, passwords or real data belong here. Claude on jarvis can read this repo and nothing else on GitHub.

| Folder | What it is |
| --- | --- |
| `starter` | What every new app begins as: a small working list with the common look, light and dark modes, and tests |
| `homepage` | The page at https://home.bmpv.ca. `sites.json` is its list of links |
| `pc` | The PC switch at https://pc.bmpv.ca: switches the gaming PC between Windows and AI mode. It runs in its own container, not on `apps`, because it has to reach the PC |
| `mindmap` | Private maps about any subject: nodes, links and thoughts, as the source for a chatbot. It runs in its own container (114), because what it holds is private: never open its real data |
| `server` | `setup.sh` prepares the container. `home-app` installs, updates, undoes, copies and retires apps |
| `briefs` | The ready-made brief for installing or updating an app |

## A new app

1. `./new-app recipes "Recipes" "What we cook"` makes the folder, icon and homepage link. The link stays hidden until the app is installed.
2. Change `app.py`, `templates` and `static`. Keep `/health`, which the installer uses, and `APP_DATA`, the only folder the app may write to.
3. Test and try it:
   ```sh
   python3 -m venv .venv && .venv/bin/pip install flask waitress pillow pytest
   .venv/bin/pytest recipes
   .venv/bin/python recipes/app.py      # http://localhost:8080
   ```
4. After Bryden has tried the preview, merge to main and fill in `briefs/install-app.md` with the full commit.

## Every new site gets a homepage link

- **A small app on `apps`:** `new-app` adds the link, installing the app shows it, and retiring the app removes it.
- **A site on its own machine, such as ai:** `./new-app NAME "TITLE" "NOTE" --link` adds the link. Put step 3 of `briefs/install-app.md` in the brief that sets up the site, in its form for a link.
- **Not listed:** names that aren't pages for people, such as models.bmpv.ca.

Put `--admin` after either one if only Bryden needs it.

## Rules an app must keep

- The database is `app.db` in `APP_DATA`. Change its tables only by adding to `MIGRATIONS`, so that updating is automatic.
- Only Debian 13's own Python packages are on the server. Add a new one to `server/setup.sh`.
- An app has no internet access unless its `app.conf` says `internet=yes`. It can never reach other home machines.
- There is no sign-in, so keep the check in `app.py` that refuses changes sent from other websites.
- Uploaded files are limited to 20 MB, in both `app.py` and `home-app`.

## On the server

Run `home-app` without options on the container to see what it can do. In short:

- An install that doesn't work puts the version before it back, with its data.
- `home-app undo NAME` goes back one version. Add `--data` if the newer version changed the tables, which also drops anything saved since the update. A copy of that data is kept.
- Databases are copied every night at 1:45 AM, 14 nights back, and before every update. Photos and other files are only in the container's nightly backups.
- `home-app retire NAME` takes an app offline and keeps everything it had. Nothing deletes it later.
