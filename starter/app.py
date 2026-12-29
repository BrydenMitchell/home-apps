"""@TITLE@: @NOTE@."""
import os
import sqlite3
from pathlib import Path
from urllib.parse import urlsplit

from flask import Flask, abort, g, redirect, render_template, request, url_for

DATA = Path(os.environ.get("APP_DATA", Path(__file__).parent / "data"))
# Each entry upgrades the database by one version. Add to the end, and never change an entry that has gone live.
MIGRATIONS = [
    "CREATE TABLE item (id INTEGER PRIMARY KEY, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0)",
]

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 20 * 1024 * 1024


def connect():
    db = sqlite3.connect(DATA / "app.db", timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def prepare():
    DATA.mkdir(parents=True, exist_ok=True)
    db = connect()
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version > len(MIGRATIONS):
        raise SystemExit("This data was saved by a newer version of the app.")
    for number, step in enumerate(MIGRATIONS[version:], version + 1):
        db.executescript(f"BEGIN; {step}; PRAGMA user_version = {number}; COMMIT;")
    db.close()


def db():
    if "db" not in g:
        g.db = connect()
    return g.db


@app.teardown_appcontext
def close(_):
    if "db" in g:
        g.db.close()


@app.before_request
def only_from_this_page():
    """There is no sign-in, so another website must not be able to change anything through a visitor's browser."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    origin = request.headers.get("Origin")
    if request.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin" or (
            origin is not None and urlsplit(origin).netloc != request.host):
        abort(403)


@app.after_request
def headers(response):
    response.headers["Content-Security-Policy"] = "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    return response


@app.get("/health")
def health():
    db().execute("SELECT 1")
    return "ok"


@app.get("/")
def home():
    return render_template("home.html", items=db().execute("SELECT * FROM item ORDER BY done, id DESC").fetchall())


@app.post("/items")
def add():
    text = request.form.get("text", "").strip()[:200]
    if text:
        with db():
            db().execute("INSERT INTO item (text) VALUES (?)", (text,))
    return redirect(url_for("home"), 303)


@app.post("/items/<int:item>/toggle")
def toggle(item):
    with db():
        if not db().execute("UPDATE item SET done = 1 - done WHERE id = ?", (item,)).rowcount:
            abort(404)
    return redirect(url_for("home"), 303)


prepare()

if __name__ == "__main__":
    app.run(port=int(os.environ.get("PORT", 8080)))
