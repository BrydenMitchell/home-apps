"""Mind map: what Bryden likes and why, as nodes, links and thoughts. Only Bryden uses it, behind a password.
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
    CREATE TABLE node (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'thing', about TEXT NOT NULL DEFAULT '',
        likes INTEGER CHECK (likes BETWEEN -5 AND 5),
        private INTEGER NOT NULL DEFAULT 0, changed REAL NOT NULL);
    CREATE UNIQUE INDEX node_name ON node (name COLLATE NOCASE);
    CREATE TABLE slider (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, low TEXT NOT NULL, high TEXT NOT NULL,
        hidden INTEGER NOT NULL DEFAULT 0, changed REAL NOT NULL);
    CREATE UNIQUE INDEX slider_name ON slider (name COLLATE NOCASE);
    CREATE TABLE rating (
        node INTEGER NOT NULL REFERENCES node ON DELETE CASCADE, slider INTEGER NOT NULL REFERENCES slider ON DELETE CASCADE,
        value INTEGER NOT NULL CHECK (value BETWEEN 1 AND 5), PRIMARY KEY (node, slider)) WITHOUT ROWID;
    INSERT INTO slider VALUES (1, 'Importance', 'Barely matters', 'Part of who I am', 0, 0), (2, 'Uniqueness', 'Anyone would say it', 'Very much me', 0, 0);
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
        id INTEGER PRIMARY KEY, question TEXT NOT NULL, text TEXT NOT NULL,
        private INTEGER NOT NULL DEFAULT 0, changed REAL NOT NULL)
    """,
]
KINDS = ("thing", "reason", "opinion")
# What a request may set: text fields with their longest length, and numbers with their range
TEXTS = {"node": {"name": 80, "about": 2000}, "link": {"how": 40}, "thought": {"text": 4000}, "answer": {"question": 500, "text": 8000},
         "slider": {"name": 40, "low": 30, "high": 30}}
MOST_SLIDERS = 20
MAY_BE_EMPTY = {"about"}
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
    return wrong("That link is already there." if "link.a" in str(error) else "There is already a slider with that name. Look under the removed ones too."
                 if "slider" in str(error) else "There is already a node with that name.", 409)


def body():
    given = request.get_json(silent=True)
    if not isinstance(given, dict):
        raise Wrong("Nothing was sent.")
    return given


def in_range(value, low):
    if value is not None and (type(value) is not int or not low <= value <= 5):
        raise Wrong("That rating isn't possible.")
    return value


def rate(node, ratings):
    """Saves {slider number: 1 to 5, or null to clear}. Returns whether there was anything to save."""
    if not isinstance(ratings, dict):
        raise Wrong("That rating isn't possible.")
    for slider, value in ratings.items():
        if not slider.isdecimal() or not db().execute("SELECT 1 FROM slider WHERE id = ?", (int(slider),)).fetchone():
            raise Wrong("That slider isn't there any more.")
        if in_range(value, 1) is None:
            db().execute("DELETE FROM rating WHERE node = ? AND slider = ?", (node, int(slider)))
        else:
            db().execute("INSERT OR REPLACE INTO rating VALUES (?, ?, ?)", (node, int(slider), value))
    return bool(ratings)


def check(table, given, new):
    """The fields of a request that may be saved in this table, checked."""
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
    if table == "node":
        if "likes" in given:
            out["likes"] = in_range(given["likes"], -5)
        if "kind" in given:
            if given["kind"] not in KINDS:
                raise Wrong("That kind doesn't exist.")
            out["kind"] = given["kind"]
    if table == "slider":
        if "hidden" in given:
            out["hidden"] = int(bool(given["hidden"]))
    elif "private" in given:
        out["private"] = int(bool(given["private"]))
    return out


def insert(table, values):
    values = values | {"changed": time.time()}
    names = ", ".join(values)  # only names from check() and this file
    return db().execute(f"INSERT INTO {table} ({names}) VALUES ({', '.join('?' * len(values))})", tuple(values.values())).lastrowid


def find_or_add(end):
    """One end of a new link: the number of a node, or a name, which is added if it is new."""
    if type(end) is int:
        if not db().execute("SELECT 1 FROM node WHERE id = ?", (end,)).fetchone():
            raise Wrong("That node isn't there any more.")
        return end
    given = end if isinstance(end, dict) else {"name": end}
    values = check("node", given, True)
    row = db().execute("SELECT id FROM node WHERE name = ? COLLATE NOCASE", (values["name"],)).fetchone()
    return row[0] if row else insert("node", values)


def everything():
    rows = {t: [dict(r) for r in db().execute(f"SELECT * FROM {t} ORDER BY id")] for t in ("node", "link", "thought", "answer", "slider")}
    for row in (r for t in rows.values() for r in t):
        for field in {"private", "hidden"} & row.keys():
            row[field] = bool(row[field])
    ratings = {}
    for r in db().execute("SELECT * FROM rating"):
        ratings.setdefault(r["node"], {})[str(r["slider"])] = r["value"]
    for row in rows["node"]:
        row["ratings"] = ratings.get(row["id"], {})
    return {"sliders": rows["slider"], "nodes": rows["node"], "links": rows["link"], "thoughts": rows["thought"], "answers": rows["answer"]}


@app.get("/api/map")
def get_map():
    return jsonify(everything() | {"questions": QUESTIONS, "helper": helper.ready()})


@app.get("/api/export")
def export():
    return Response(json.dumps(everything(), ensure_ascii=False, indent=1), mimetype="application/json",
                    headers={"Content-Disposition": f"attachment; filename=mind-map-{time.strftime('%Y-%m-%d')}.json"})


@app.post("/api/<any(node, link, thought, answer, slider):table>")
def add(table):
    given = body()
    with db():
        values = check(table, given, True)
        if table == "link":
            values |= {"a": find_or_add(given.get("a")), "b": find_or_add(given.get("b"))}
            if values["a"] == values["b"]:
                raise Wrong("A node can't be linked to itself.")
        if table == "thought":
            place = [p for p in ("node", "link") if type(given.get(p)) is int]
            if len(place) != 1 or not db().execute(f"SELECT 1 FROM {place[0]} WHERE id = ?", (given[place[0]],)).fetchone():
                raise Wrong("That node or link isn't there any more.")
            values[place[0]] = given[place[0]]
        if table == "slider" and db().execute("SELECT COUNT(*) FROM slider").fetchone()[0] >= MOST_SLIDERS:
            raise Wrong(f"{MOST_SLIDERS} sliders is the most. Delete one for good first.")
        number = insert(table, values)
    return jsonify(id=number, **({"a": values["a"], "b": values["b"]} if table == "link" else {})), 201


@app.patch("/api/<any(node, link, thought, answer, slider):table>/<int:number>")
def change(table, number):
    given = body()
    values = check(table, given, False) | {"changed": time.time()}
    with db():
        fields = ", ".join(f"{name} = ?" for name in values)
        if not db().execute(f"UPDATE {table} SET {fields} WHERE id = ?", (*values.values(), number)).rowcount:
            return wrong("That isn't there any more.", 404)
        rated = table == "node" and "ratings" in given and rate(number, given["ratings"])
        if len(values) == 1 and not rated:
            raise Wrong("Nothing was changed.")
    return jsonify(ok=True)


@app.delete("/api/<any(node, link, thought, answer, slider):table>/<int:number>")
def remove(table, number):
    with db():
        if not db().execute(f"DELETE FROM {table} WHERE id = ?", (number,)).rowcount:
            return wrong("That isn't there any more.", 404)
    return jsonify(ok=True)


# ---- the AI helper: it only suggests, and nothing is saved until Bryden keeps it ----

@app.post("/api/talk")
def talk():
    given = body()
    turns = given.get("turns")
    if not isinstance(turns, list) or not all(
            isinstance(t, dict) and t.get("who") in ("you", "helper") and isinstance(t.get("text"), str) for t in turns):
        raise Wrong("Nothing was sent.")
    about = given.get("node")
    now = everything()
    if about is not None and not any(n["id"] == about for n in now["nodes"]):
        raise Wrong("That node isn't there any more.")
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


QUESTIONS = json.loads((Path(__file__).parent / "questions.json").read_text())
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
