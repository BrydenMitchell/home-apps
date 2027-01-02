"""Mind map: maps about any subject, made of nodes, links and thoughts. Only Bryden uses it, behind a password.
What is saved here is private. Claude works on this app with made-up data and never opens the real app.db."""
import json
import os
import secrets
import sqlite3
import sys
import threading
import time
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit

from flask import Flask, Response, abort, g, jsonify, redirect, render_template, request, session, url_for
from werkzeug.security import check_password_hash, generate_password_hash

import helper

DATA = Path(os.environ.get("APP_DATA", Path(__file__).parent / "data"))
# Each entry upgrades the database by one version. Add to the end, and never change an entry that has gone live.
# "private" means that the chatbot may use it only with Bryden, never with anyone else.
MIGRATIONS = [
    """
    CREATE TABLE setting (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE map (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, purpose TEXT NOT NULL DEFAULT '',
        hows TEXT NOT NULL DEFAULT '[]', questions TEXT NOT NULL DEFAULT '[]',
        colour INTEGER REFERENCES slider ON DELETE SET NULL, size INTEGER REFERENCES slider ON DELETE SET NULL, changed REAL NOT NULL);
    CREATE UNIQUE INDEX map_name ON map (name COLLATE NOCASE);
    CREATE TABLE kind (
        id INTEGER PRIMARY KEY, map INTEGER NOT NULL REFERENCES map ON DELETE CASCADE,
        name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', changed REAL NOT NULL);
    CREATE UNIQUE INDEX kind_name ON kind (map, name COLLATE NOCASE);
    CREATE TABLE slider (
        id INTEGER PRIMARY KEY, map INTEGER NOT NULL REFERENCES map ON DELETE CASCADE,
        name TEXT NOT NULL, low TEXT NOT NULL, high TEXT NOT NULL, both INTEGER NOT NULL DEFAULT 0,
        hidden INTEGER NOT NULL DEFAULT 0, changed REAL NOT NULL);
    CREATE UNIQUE INDEX slider_name ON slider (map, name COLLATE NOCASE);
    CREATE TABLE node (
        id INTEGER PRIMARY KEY, map INTEGER NOT NULL REFERENCES map ON DELETE CASCADE, kind INTEGER NOT NULL REFERENCES kind,
        name TEXT NOT NULL, about TEXT NOT NULL DEFAULT '', x REAL, y REAL,
        private INTEGER NOT NULL DEFAULT 0, changed REAL NOT NULL);
    CREATE UNIQUE INDEX node_name ON node (map, name COLLATE NOCASE);
    CREATE INDEX node_kind ON node (kind);
    CREATE TABLE rating (
        node INTEGER NOT NULL REFERENCES node ON DELETE CASCADE, slider INTEGER NOT NULL REFERENCES slider ON DELETE CASCADE,
        value INTEGER NOT NULL CHECK (value BETWEEN -5 AND 5), PRIMARY KEY (node, slider)) WITHOUT ROWID;
    CREATE TABLE link (
        id INTEGER PRIMARY KEY, a INTEGER NOT NULL REFERENCES node ON DELETE CASCADE,
        b INTEGER NOT NULL REFERENCES node ON DELETE CASCADE, how TEXT NOT NULL,
        private INTEGER NOT NULL DEFAULT 0, changed REAL NOT NULL, CHECK (a <> b), UNIQUE (a, b, how));
    CREATE INDEX link_b ON link (b);
    CREATE TABLE thought (
        id INTEGER PRIMARY KEY, node INTEGER REFERENCES node ON DELETE CASCADE, link INTEGER REFERENCES link ON DELETE CASCADE,
        text TEXT NOT NULL, private INTEGER NOT NULL DEFAULT 0, changed REAL NOT NULL, CHECK ((node IS NULL) <> (link IS NULL)));
    CREATE INDEX thought_node ON thought (node);
    CREATE INDEX thought_link ON thought (link);
    CREATE TABLE answer (
        id INTEGER PRIMARY KEY, map INTEGER NOT NULL REFERENCES map ON DELETE CASCADE, question TEXT NOT NULL, text TEXT NOT NULL,
        private INTEGER NOT NULL DEFAULT 0, changed REAL NOT NULL)
    """,
    """
    ALTER TABLE slider ADD COLUMN low_colour TEXT NOT NULL DEFAULT '';
    ALTER TABLE slider ADD COLUMN high_colour TEXT NOT NULL DEFAULT ''
    """,
]
# What a request may set: text fields with their longest length, and lists with their longest item and most items
TEXTS = {"map": {"name": 60, "purpose": 1000}, "kind": {"name": 30, "about": 300}, "slider": {"name": 40, "low": 30, "high": 30},
         "node": {"name": 80, "about": 2000}, "link": {"how": 40}, "thought": {"text": 4000}, "answer": {"question": 500, "text": 8000}}
LISTS = {"hows": (200, 30), "questions": (500, 200)}  # a link word can have its meaning behind it, as "part of: The first belongs inside the second"
COLOURS = {"", "grey", "red", "orange", "yellow", "lime", "green", "blue", "purple", "pink", "brown"}  # for the ends of a slider, each with a light and a dark shade in style.css. Empty is the usual one
MAY_BE_EMPTY = {"about", "purpose"}
MOST = {"kind": 6, "slider": 20}  # for each map. There are six shapes to draw kinds with
TRIES, WAIT = 5, 60  # wrong passwords in a row, then seconds to wait

app = Flask(__name__)
app.config.update(MAX_CONTENT_LENGTH=1024 * 1024, SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Strict",
                  SESSION_COOKIE_SECURE=os.environ.get("INSECURE") != "1", PERMANENT_SESSION_LIFETIME=timedelta(days=30))
failures = {"count": 0, "until": 0.0}
failures_lock = threading.Lock()


def connect():
    db = sqlite3.connect(DATA / "app.db", timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    db.execute("PRAGMA secure_delete = ON")  # what is deleted is overwritten, not just forgotten
    return db


def prepare():
    DATA.mkdir(parents=True, exist_ok=True)
    db = connect()
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version > len(MIGRATIONS):
        raise SystemExit("This data was saved by a newer version of the app.")
    for number, step in enumerate(MIGRATIONS[version:], version + 1):
        db.executescript(f"BEGIN; {step}; PRAGMA user_version = {number}; COMMIT;")
    with db:
        db.execute("INSERT OR IGNORE INTO setting VALUES ('secret', ?)", (secrets.token_hex(32),))
    app.secret_key = db.execute("SELECT value FROM setting WHERE name = 'secret'").fetchone()[0]
    db.close()


def db():
    if "db" not in g:
        g.db = connect()
    return g.db


@app.teardown_appcontext
def close(_):
    if "db" in g:
        g.db.close()


# ---- who may come in ----

def password():
    row = db().execute("SELECT value FROM setting WHERE name = 'password'").fetchone()
    return row and row[0]


@app.before_request
def guard():
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        origin = request.headers.get("Origin")
        if request.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin" or (
                origin is not None and urlsplit(origin).netloc != request.host):
            abort(403)
    if request.endpoint in ("static", "health", "sign_in"):
        return
    # The end of the password's fingerprint is in the session, so a new password signs every other device out
    saved = password()
    if not saved or session.get("for") != saved[-16:]:
        if request.path.startswith("/api/"):
            return jsonify(error="Sign in again."), 401
        return redirect(url_for("sign_in"))


@app.after_request
def headers(response):
    response.headers["Content-Security-Policy"] = "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    if request.endpoint != "static":
        response.headers["Cache-Control"] = "no-store"
    return response


def set_password(new):
    saved = generate_password_hash(new)
    with db():
        db().execute("INSERT OR REPLACE INTO setting VALUES ('password', ?)", (saved,))
    enter(saved)


def enter(saved):
    session.clear()
    session.permanent = True
    session["for"] = saved[-16:]


def password_is(given):
    """Checks a password, and makes guessing slow."""
    with failures_lock:
        if time.monotonic() < failures["until"]:
            return None
        if check_password_hash(password(), given):
            failures["count"] = 0
            return True
        failures["count"] += 1
        if failures["count"] >= TRIES:
            failures.update(count=0, until=time.monotonic() + WAIT)
        return False


@app.route("/sign-in", methods=["GET", "POST"])
def sign_in():
    first, problem = not password(), ""
    if request.method == "POST":
        given = request.form.get("password", "")
        if first and len(given) < 10:
            problem = "Use at least 10 characters."
        elif first and given != request.form.get("again"):
            problem = "The two passwords aren't the same."
        elif first:
            set_password(given)
            return redirect(url_for("home"), 303)
        else:
            right = password_is(given)
            if right:
                enter(password())
                return redirect(url_for("home"), 303)
            problem = "Too many tries. Wait a minute, then try again." if right is None else "That isn't the password."
    return render_template("sign-in.html", first=first, problem=problem), 400 if problem else 200


@app.post("/sign-out")
def sign_out():
    session.clear()
    return redirect(url_for("sign_in"), 303)


@app.post("/api/password")
def change_password():
    given = body()
    new = given.get("new")
    if not isinstance(new, str) or len(new) < 10:
        return wrong("Use at least 10 characters.")
    right = password_is(str(given.get("old", "")))
    if not right:
        return wrong("Too many tries. Wait a minute, then try again." if right is None else "The current password isn't right.")
    set_password(new)
    return jsonify(ok=True)


# ---- the map ----

class Wrong(Exception):
    pass


def wrong(message, code=400):
    return jsonify(error=message), code


@app.errorhandler(Wrong)
def say(error):
    return wrong(str(error))


@app.errorhandler(sqlite3.IntegrityError)
def clash(error):
    about = str(error)
    if "FOREIGN KEY" in about:
        return wrong("Some nodes are still of this kind. Give them another kind first.", 409)
    for sign, message in (("link.", "That link is already there."), ("slider", "There is already a slider with that name. Look under the removed ones too."),
                          ("kind", "There is already a kind with that name."), ("map_name", "There is already a map with that name."), ("map.name", "There is already a map with that name.")):
        if sign in about:
            return wrong(message, 409)
    return wrong("There is already a node with that name.", 409)


def body():
    given = request.get_json(silent=True)
    if not isinstance(given, dict):
        raise Wrong("Nothing was sent.")
    return given


def row(table, number, on=None):
    """A row that must be there, and on this map if one is given."""
    found = type(number) is int and db().execute(f"SELECT * FROM {table} WHERE id = ?", (number,)).fetchone()
    if not found or (on is not None and found["map"] != on):
        raise Wrong(f"That {table} isn't there any more.")
    return found


def check(table, given, new, on=None):
    """The fields of a request that may be saved in this table, checked. on is the map it belongs to."""
    out = {}
    for field, longest in TEXTS[table].items():
        if field in given or (new and field not in MAY_BE_EMPTY):
            value = given.get(field)
            if not isinstance(value, str) or (not value.strip() and field not in MAY_BE_EMPTY):
                raise Wrong("Write something first.")
            value = value.strip()
            if len(value) > longest:
                raise Wrong(f"That's too long. {longest} characters is the most.")
            out[field] = " ".join(value.split()) if field in ("name", "how", "low", "high") else value
    if table == "map":
        for field, (longest, most) in LISTS.items():
            if field in given:
                items = given[field]
                if not isinstance(items, list) or not all(isinstance(i, str) for i in items):
                    raise Wrong("That list can't be saved.")
                items = list(dict.fromkeys(" ".join(i.split()) for i in items if i.strip()))
                if len(items) > most or any(len(i) > longest for i in items):
                    raise Wrong(f"{most} lines of {longest} characters is the most.")
                if field == "hows" and any(len(i.split(": ")[0]) > TEXTS["link"]["how"] for i in items):
                    raise Wrong("That link word is too long. Put a colon and a space between the word and its meaning.")
                out[field] = json.dumps(items, ensure_ascii=False)
        for field in {"colour", "size"} & given.keys():
            out[field] = given[field] if given[field] is None else row("slider", given[field], on)["id"]
    if table == "node":
        if "kind" in given:
            out["kind"] = row("kind", given["kind"], on)["id"]
        if {"x", "y"} & given.keys():
            place = [given.get("x"), given.get("y")]
            if place != [None, None] and not all(type(p) in (int, float) and abs(p) < 1e5 for p in place):
                raise Wrong("That place isn't possible.")
            out["x"], out["y"] = place
    if table == "slider":
        if "hidden" in given:
            out["hidden"] = int(bool(given["hidden"]))
        for field in {"low_colour", "high_colour"} & given.keys():
            if not isinstance(given[field], str) or given[field] not in COLOURS:
                raise Wrong("That colour isn't one of the choices.")
            out[field] = given[field]
        if new:  # not later: the ratings already given would no longer fit
            out["both"] = int(bool(given.get("both")))
    elif table in ("node", "link", "thought", "answer") and "private" in given:
        out["private"] = int(bool(given["private"]))
    return out


def rate(node, ratings):
    """Saves {slider number: rating, or null to clear}. Returns whether there was anything to save."""
    if not isinstance(ratings, dict):
        raise Wrong("That rating isn't possible.")
    for number, value in ratings.items():
        slider = row("slider", int(number) if number.isdecimal() else None, node["map"])
        if value is None:
            db().execute("DELETE FROM rating WHERE node = ? AND slider = ?", (node["id"], slider["id"]))
        elif type(value) is int and (-5 if slider["both"] else 1) <= value <= 5:
            db().execute("INSERT OR REPLACE INTO rating VALUES (?, ?, ?)", (node["id"], slider["id"], value))
        else:
            raise Wrong("That rating isn't possible.")
    return bool(ratings)


def insert(table, values):
    values = values | {"changed": time.time()}
    names = ", ".join(values)  # only names from check() and this file
    return db().execute(f"INSERT INTO {table} ({names}) VALUES ({', '.join('?' * len(values))})", tuple(values.values())).lastrowid


def add_node(given, on):
    values = check("node", given, True, on) | {"map": on}
    if "kind" not in values:
        values["kind"] = db().execute("SELECT MIN(id) FROM kind WHERE map = ?", (on,)).fetchone()[0]
    number = insert("node", values)
    if "ratings" in given:
        rate(row("node", number), given["ratings"])
    return number


def find_or_add(end, on):
    """One end of a new link: the number of a node, or a name, which is added if it is new."""
    if type(end) is int:
        return row("node", end, on)["id"]
    given = end if isinstance(end, dict) else {"name": end}
    name = check("node", given, True, on)["name"]
    there = db().execute("SELECT id FROM node WHERE map = ? AND name = ? COLLATE NOCASE", (on, name)).fetchone()
    return there[0] if there else add_node(given, on)


def whole(number):
    """Everything on one map."""
    the_map = dict(row("map", number))
    for field in LISTS:
        the_map[field] = json.loads(the_map[field])
    the_map["hows"] = [MEANINGS.get(how.casefold(), how) for how in the_map["hows"]]  # a familiar word without a meaning gets the usual one
    get = lambda query: [dict(r) for r in db().execute(query, (number,))]
    nodes = "SELECT id FROM node WHERE map = ?1"
    out = {"map": the_map, **{t + "s": get(f"SELECT * FROM {t} WHERE map = ?1 ORDER BY id") for t in ("kind", "slider", "node", "answer")},
           "links": get(f"SELECT * FROM link WHERE a IN ({nodes}) ORDER BY id"),
           "thoughts": get(f"SELECT * FROM thought WHERE node IN ({nodes}) OR link IN (SELECT id FROM link WHERE a IN ({nodes})) ORDER BY id")}
    for r in (r for rows in out.values() if isinstance(rows, list) for r in rows):
        for field in {"private", "hidden", "both"} & r.keys():
            r[field] = bool(r[field])
    ratings = {}
    for r in get(f"SELECT * FROM rating WHERE node IN ({nodes})"):
        ratings.setdefault(r["node"], {})[str(r["slider"])] = r["value"]
    for r in out["nodes"]:
        r["ratings"] = ratings.get(r["id"], {})
    return out


@app.get("/api/maps")
def maps():
    return jsonify(maps=[dict(r) for r in db().execute(
        "SELECT id, name, purpose, (SELECT COUNT(*) FROM node WHERE map = map.id) AS nodes FROM map ORDER BY id")],
        starts=[{"id": s["id"], "name": s["name"], "purpose": s["purpose"], "kinds": s["kinds"], "sliders": [x[0] for x in s["sliders"]]} for s in STARTS],
        helper=helper.ready())


@app.get("/api/map/<int:number>")
def get_map(number):
    return jsonify(whole(number))


@app.get("/api/export")
def export():
    numbers = [r[0] for r in db().execute("SELECT id FROM map ORDER BY id")]
    return Response(json.dumps({"maps": [whole(n) for n in numbers]}, ensure_ascii=False, indent=1), mimetype="application/json",
                    headers={"Content-Disposition": f"attachment; filename=mind-maps-{time.strftime('%Y-%m-%d')}.json"})


@app.post("/api/map")
def add_map():
    given = body()
    start = next((s for s in STARTS if s["id"] == given.get("start")), None)
    if not start:
        raise Wrong("That starting point doesn't exist.")
    lists = {f: json.dumps(start[f], ensure_ascii=False) for f in LISTS}
    with db():
        number = insert("map", {"purpose": start["purpose"]} | check("map", {k: given[k] for k in ("name", "purpose") if k in given}, True) | lists)
        for name, about in start["kinds"]:
            insert("kind", {"map": number, "name": name, "about": about})
        made = [insert("slider", {"map": number, "name": n, "low": low, "high": high, "both": int(both)}) for n, low, high, both in start["sliders"]]
        for field in ("colour", "size"):
            if start[field] is not None:
                db().execute(f"UPDATE map SET {field} = ? WHERE id = ?", (made[start[field]], number))
    return jsonify(id=number), 201


@app.post("/api/map/<int:number>/tidy")
def tidy(number):
    """Lets the app place every node again, also the ones that were put somewhere by hand."""
    with db():
        db().execute("UPDATE node SET x = NULL, y = NULL WHERE map = ?", (row("map", number)["id"],))
    return jsonify(ok=True)


@app.post("/api/<any(node, link, thought, answer, slider, kind):table>")
def add(table):
    given, more = body(), {}
    with db():
        if table == "node":
            number = add_node(given, row("map", given.get("map"))["id"])
        elif table == "link":
            values, ends = check(table, given, True), [given.get("a"), given.get("b")]
            known = next((e for e in ends if type(e) is int), None)
            on = row("map", given.get("map"))["id"] if known is None else row("node", known)["map"]
            more = dict(zip("ab", (find_or_add(e, on) for e in ends)))
            if more["a"] == more["b"]:
                raise Wrong("A node can't be linked to itself.")
            number = insert(table, values | more)
        elif table == "thought":
            places = [p for p in ("node", "link") if given.get(p) is not None]
            if len(places) != 1:
                raise Wrong("A thought belongs to one node or one link.")
            number = insert(table, check(table, given, True) | {places[0]: row(places[0], given[places[0]])["id"]})
        else:
            on = row("map", given.get("map"))["id"]
            if table in MOST and db().execute(f"SELECT COUNT(*) FROM {table} WHERE map = ?", (on,)).fetchone()[0] >= MOST[table]:
                raise Wrong(f"{MOST[table]} {table}s is the most for one map.")
            number = insert(table, check(table, given, True) | {"map": on})
    return jsonify(id=number, **more), 201


@app.patch("/api/<any(map, node, link, thought, answer, slider, kind):table>/<int:number>")
def change(table, number):
    given = body()
    with db():
        old = row(table, number)
        values = check(table, given, False, {"map": number, "node": old["map"] if table == "node" else None}.get(table))
        rated = table == "node" and "ratings" in given and rate(old, given["ratings"])
        if not values and not rated:
            raise Wrong("Nothing was changed.")
        if set(values) - {"x", "y"} or rated:  # moving a node on the map isn't news
            values["changed"] = time.time()
        fields = ", ".join(f"{name} = ?" for name in values)
        db().execute(f"UPDATE {table} SET {fields} WHERE id = ?", (*values.values(), number))
    return jsonify(ok=True)


@app.delete("/api/<any(map, node, link, thought, answer, slider, kind):table>/<int:number>")
def remove(table, number):
    with db():
        old = row(table, number)
        if table == "kind" and db().execute("SELECT COUNT(*) FROM kind WHERE map = ?", (old["map"],)).fetchone()[0] == 1:
            raise Wrong("A map needs at least one kind.")
        if table == "map":  # its nodes first, as they hold on to its kinds
            db().execute("DELETE FROM node WHERE map = ?", (number,))
        db().execute(f"DELETE FROM {table} WHERE id = ?", (number,))
    return jsonify(ok=True)


# ---- the AI helper: it only suggests, and nothing is saved until Bryden keeps it ----

@app.post("/api/talk")
def talk():
    given = body()
    turns = given.get("turns")
    if not isinstance(turns, list) or not all(
            isinstance(t, dict) and t.get("who") in ("you", "helper") and isinstance(t.get("text"), str) for t in turns):
        raise Wrong("Nothing was sent.")
    now, about = whole(row("map", given.get("map"))["id"]), given.get("node")
    if about is not None:
        row("node", about, now["map"]["id"])
    job = helper.start(now, about, [{"who": t["who"], "text": t["text"][:4000]} for t in turns[-8:]])
    if not job:
        return wrong("The helper is still busy with the last question.", 409)
    return jsonify(job=job), 202


@app.get("/api/talk/<job>")
def talk_result(job):
    result = helper.result(job)
    return jsonify(result) if result else wrong("That answer is gone. Ask again.", 404)


@app.get("/health")
def health():
    db().execute("SELECT 1 FROM node LIMIT 1")
    return "ok"


@app.get("/")
def home():
    return render_template("home.html")


STARTS = json.loads((Path(__file__).parent / "starts.json").read_text())
MEANINGS = {line.split(": ")[0]: line for s in STARTS for line in s["hows"]}
prepare()

if __name__ == "__main__":
    if sys.argv[1:] == ["--forget-password"]:
        # For when the password is lost: the next visit to the page chooses a new one. Everything else stays
        with connect() as forgotten:
            forgotten.execute("DELETE FROM setting WHERE name = 'password'")
        print("The password is gone. Open the page now and choose a new one.")
        sys.exit()
    from waitress import serve
    serve(app, host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 8080)))
