import importlib
import json
import sqlite3
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
WORD = "a made-up password"


def fresh(tmp_path, monkeypatch, **env):
    monkeypatch.setenv("APP_DATA", str(tmp_path))
    monkeypatch.setenv("INSECURE", "1")
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    for name in ("app", "helper"):
        sys.modules.pop(name, None)
    return importlib.import_module("app")


@pytest.fixture
def module(tmp_path, monkeypatch):
    return fresh(tmp_path, monkeypatch)


@pytest.fixture
def page(module):
    client = module.app.test_client()
    assert client.post("/sign-in", data={"password": WORD, "again": WORD}).status_code == 303
    return client


@pytest.fixture
def m(page):
    """A map made from the "About me" starting point. Its first slider runs from -5 to 5, the second from 1 to 5."""
    return add(page, "map", start="me", name="Robin")


def see(page, m):
    return page.get(f"/api/map/{m}").json


def add(page, table, **data):
    answer = page.post(f"/api/{table}", json=data)
    assert answer.status_code == 201, answer.text
    return answer.json["id"]


def test_nothing_without_the_password(module, page):
    stranger = module.app.test_client()
    assert stranger.get("/health").text == "ok"
    assert stranger.get("/").status_code == 302
    for rule in module.app.url_map.iter_rules():
        if rule.rule.startswith("/api/"):
            path = rule.rule.replace("<int:number>", "1").replace("<job>", "x").replace("<any(map, node, link, thought, answer, slider, kind):table>", "node").replace("<any(node, link, thought, answer, slider, kind):table>", "node")
            for method in rule.methods - {"HEAD", "OPTIONS"}:
                assert stranger.open(path, method=method, json={}).status_code == 401, (method, path)
    # Once there is a password, a stranger can't choose a new one
    assert stranger.post("/sign-in", data={"password": "another password", "again": "another password"}).status_code == 400
    assert stranger.get("/api/maps").status_code == 401


def test_guessing_is_slow(module, page):
    stranger = module.app.test_client()
    for _ in range(5):
        assert "isn&#39;t the password" in stranger.post("/sign-in", data={"password": "guess"}).text
    assert "Too many tries" in stranger.post("/sign-in", data={"password": WORD}).text
    module.failures["until"] = 0
    assert stranger.post("/sign-in", data={"password": WORD}).status_code == 303


def test_a_new_password_signs_others_out(module, page):
    other = module.app.test_client()
    other.post("/sign-in", data={"password": WORD})
    assert other.get("/api/maps").status_code == 200
    assert page.post("/api/password", json={"old": "wrong", "new": "x" * 12}).status_code == 400
    assert page.post("/api/password", json={"old": WORD, "new": "short"}).status_code == 400
    assert page.post("/api/password", json={"old": WORD, "new": "x" * 12}).status_code == 200
    assert page.get("/api/maps").status_code == 200
    assert other.get("/api/maps").status_code == 401


def test_other_websites_cannot_change_anything(page):
    for headers in ({"Origin": "https://evil.example"}, {"Sec-Fetch-Site": "cross-site"}, {"Origin": "null"}):
        assert page.post("/api/node", json={"name": "x"}, headers=headers).status_code == 403


def test_nodes(page, m):
    n, two, one = add(page, "node", map=m, name="  Hand   planes "), *[str(s["id"]) for s in see(page, m)["sliders"][:2]]
    assert page.patch(f"/api/node/{n}", json={"ratings": {two: -5, one: 5}, "private": True, "x": 3.5, "y": -2}).status_code == 200
    node = see(page, m)["nodes"][0]
    assert (node["name"], node["ratings"], node["private"], node["x"], node["y"]) == ("Hand planes", {two: -5, one: 5}, True, 3.5, -2)
    for bad in ({"ratings": {two: 6}}, {"ratings": {two: True}}, {"ratings": {two: 1.5}}, {"ratings": {one: 0}}, {"ratings": {one: -1}}, {"ratings": {"999": 1}}, {"ratings": {"x": 1}}, {"ratings": []}, {"ratings": {}},
                {"kind": "x"}, {"kind": 999}, {"name": " "}, {"name": "x" * 81}, {"x": 1}, {"x": "a", "y": 1}, {"changed": 1}, {}):
        assert page.patch(f"/api/node/{n}", json=bad).status_code == 400, bad
    assert page.post("/api/node", json={"map": m, "name": "hand PLANES"}).status_code == 409
    assert page.patch("/api/node/99", json={"name": "x"}).status_code == 400
    assert page.post(f"/api/map/{m}/tidy").status_code == 200
    assert see(page, m)["nodes"][0]["x"] is None


def test_maps_are_separate(page, m):
    other = add(page, "map", start="blank", name="Tomatoes", purpose="Growing them")
    assert page.post("/api/map", json={"start": "blank", "name": "tomatoes"}).status_code == 409
    assert page.post("/api/map", json={"start": "nothing", "name": "x"}).status_code == 400
    mine, theirs = see(page, m), see(page, other)
    assert mine["map"]["colour"] == mine["sliders"][0]["id"] and not theirs["sliders"] and theirs["map"]["purpose"] == "Growing them"
    # The same name can be on both, and nothing crosses over
    a, b = add(page, "node", map=m, name="Water"), add(page, "node", map=other, name="Water")
    assert page.post("/api/link", json={"a": a, "b": b, "how": "x"}).status_code == 400
    assert page.patch(f"/api/node/{b}", json={"ratings": {str(mine["sliders"][0]["id"]): 1}}).status_code == 400
    assert page.patch(f"/api/node/{b}", json={"kind": mine["kinds"][0]["id"]}).status_code == 400
    assert page.patch(f"/api/map/{other}", json={"size": mine["sliders"][0]["id"]}).status_code == 400
    assert page.post("/api/node", json={"name": "No map"}).status_code == 400
    assert page.patch(f"/api/map/{other}", json={"name": "Veg", "hows": [" prevents ", "", "prevents", "causes"], "questions": []}).status_code == 200
    assert see(page, other)["map"]["hows"] == ["prevents: The first stops the second from happening", "causes"], "a familiar word gets its usual meaning"
    assert page.patch(f"/api/map/{other}", json={"hows": ["prevents: My own meaning"]}).status_code == 200
    assert see(page, other)["map"]["hows"] == ["prevents: My own meaning"]
    assert page.patch(f"/api/map/{other}", json={"hows": ["x" * 41 + ": too long a word"]}).status_code == 400
    add(page, "answer", map=m, question="Why?", text="So.")
    assert page.delete(f"/api/map/{m}").status_code == 200
    assert [x["name"] for x in page.get("/api/maps").json["maps"]] == ["Veg"] and page.get(f"/api/map/{m}").status_code == 400
    assert len(see(page, other)["nodes"]) == 1


def test_kinds(page, m):
    kinds = see(page, m)["kinds"]
    n = add(page, "node", map=m, name="Pottery")
    assert page.delete(f"/api/kind/{kinds[0]['id']}").status_code == 409, "still used"
    assert page.patch(f"/api/node/{n}", json={"kind": kinds[1]["id"]}).status_code == 200
    assert page.delete(f"/api/kind/{kinds[0]['id']}").status_code == 200
    for i in range(4):
        add(page, "kind", map=m, name=f"k{i}")
    assert page.post("/api/kind", json={"map": m, "name": "one more"}).status_code == 400
    assert page.patch(f"/api/kind/{kinds[1]['id']}", json={"name": "K0"}).status_code == 409
    blank = add(page, "map", start="blank", name="Blank")
    assert page.delete(f"/api/kind/{see(page, blank)['kinds'][0]['id']}").status_code == 400, "the last one"


def test_own_sliders(page, m):
    n = add(page, "node", map=m, name="Pottery")
    s, one = add(page, "slider", map=m, name="Nostalgia", low="None", high="Lots"), str(see(page, m)["sliders"][1]["id"])
    assert page.patch(f"/api/node/{n}", json={"ratings": {str(s): 4, one: 2}}).status_code == 200
    # Removing hides it and keeps the ratings; only deleting drops them
    assert page.patch(f"/api/slider/{s}", json={"hidden": True}).status_code == 200
    now = see(page, m)
    assert now["sliders"][-1]["hidden"] and now["nodes"][0]["ratings"] == {str(s): 4, one: 2}
    assert page.post("/api/slider", json={"map": m, "name": "nostalgia", "low": "a", "high": "b"}).status_code == 409
    assert page.post("/api/slider", json={"map": m, "name": "x", "low": "", "high": "b"}).status_code == 400
    assert page.patch(f"/api/node/{n}", json={"ratings": {one: None}}).status_code == 200
    # One wrong rating saves none of them
    assert page.patch(f"/api/node/{n}", json={"ratings": {one: 1, "99": 1}}).status_code == 400
    assert see(page, m)["nodes"][0]["ratings"] == {str(s): 4}
    page.delete(f"/api/slider/{s}")
    assert see(page, m)["nodes"][0]["ratings"] == {}
    page.delete(f"/api/slider/{see(page, m)['map']['colour']}")
    assert see(page, m)["map"]["colour"] is None
    for i in range(18):
        add(page, "slider", map=m, name=f"s{i}", low="a", high="b")
    assert page.post("/api/slider", json={"map": m, "name": "one more", "low": "a", "high": "b"}).status_code == 400


def test_slider_colours(page, m):
    first = lambda: see(page, m)["sliders"][0]
    assert (first()["low_colour"], first()["high_colour"]) == ("", "")
    assert page.patch(f"/api/slider/{first()['id']}", json={"low_colour": "red", "high_colour": "blue"}).status_code == 200
    assert (first()["low_colour"], first()["high_colour"]) == ("red", "blue")
    for wrong in ("url(x)", "#fff", None, ["red"]):
        assert page.patch(f"/api/slider/{first()['id']}", json={"low_colour": wrong}).status_code == 400
    assert first()["low_colour"] == "red"


def test_maps_from_before_slider_colours(tmp_path, monkeypatch, module):
    old, where = tmp_path / "old", "app.db"
    old.mkdir()
    db = sqlite3.connect(old / where)
    db.executescript(f"{module.MIGRATIONS[0]}; PRAGMA user_version = 1;"
                     "INSERT INTO map (id, name, changed) VALUES (1, 'Made up', 0);"
                     "INSERT INTO slider (id, map, name, low, high, changed) VALUES (1, 1, 'Cost', 'Free', 'Dear', 0);"
                     "INSERT INTO kind (id, map, name, changed) VALUES (1, 1, 'Note', 0);"
                     "INSERT INTO node (id, map, kind, name, changed) VALUES (1, 1, 1, 'Kiln', 0); INSERT INTO rating VALUES (1, 1, 4);")
    db.close()
    client = fresh(old, monkeypatch).app.test_client()
    client.post("/sign-in", data={"password": WORD, "again": WORD})
    now = see(client, 1)
    assert now["nodes"][0]["ratings"] == {"1": 4} and now["sliders"][0]["name"] == "Cost" and now["sliders"][0]["low_colour"] == ""


def test_links_and_thoughts(page, m):
    thing, reason = [k["id"] for k in see(page, m)["kinds"][:2]]
    n = add(page, "node", map=m, name="Woodworking")
    l = add(page, "link", a=n, b={"name": "I can repair it", "kind": reason}, how="because of")
    t = add(page, "thought", link=l, text="A chair is\nnever finished")
    add(page, "thought", node=n, text="Quiet")
    now = see(page, m)
    assert [x["kind"] for x in now["nodes"]] == [thing, reason] and len(now["thoughts"]) == 2
    # An existing name is used, not added twice
    assert page.post("/api/link", json={"a": n, "b": "i can REPAIR it", "how": "because of"}).status_code == 409
    assert page.post("/api/link", json={"a": n, "b": "woodworking", "how": "x"}).status_code == 400
    # A link that fails leaves no half-made node behind
    assert page.post("/api/link", json={"map": m, "a": "New one", "b": 99, "how": "x"}).status_code == 400
    assert len(see(page, m)["nodes"]) == 2
    for bad in ({"text": "x"}, {"text": "x", "node": n, "link": l}, {"text": "x", "node": 99}, {"text": "", "node": n}):
        assert page.post("/api/thought", json=bad).status_code == 400, bad
    assert page.patch(f"/api/thought/{t}", json={"private": True}).status_code == 200
    page.delete(f"/api/node/{n}")
    now = see(page, m)
    assert not now["links"] and not now["thoughts"] and len(now["nodes"]) == 1


def test_answers_and_export(page, m):
    a = add(page, "answer", map=m, question="Why?", text="Because.")
    assert page.patch(f"/api/answer/{a}", json={"text": "Just because."}).status_code == 200
    saved = page.get("/api/export")
    assert json.loads(saved.text)["maps"][0]["answers"][0]["text"] == "Just because." and "attachment" in saved.headers["Content-Disposition"]
    assert "password" not in saved.text


def test_data_survives_a_restart(tmp_path, monkeypatch, page, m):
    add(page, "node", map=m, name="Stays")
    again = fresh(tmp_path, monkeypatch).app.test_client()
    again.post("/sign-in", data={"password": WORD})
    assert see(again, m)["nodes"][0]["name"] == "Stays"


@pytest.fixture
def ai():
    """A stand-in for the switchboard. By default gpu/one is away and two answers."""
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            sent = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            server.seen.append((sent, self.headers["Authorization"]))
            code = 502 if sent["model"].startswith("gpu/") else 200
            self.send_response(code)
            self.end_headers()
            self.wfile.write(json.dumps({"choices": [{"message": {"content": server.says}}]}).encode() if code == 200 else b"{}")

        def log_message(self, *_):
            pass
    server = HTTPServer(("127.0.0.1", 0), Handler)
    server.seen, server.says = [], "{}"
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()


def talk(page, **data):
    answer = page.post("/api/talk", json=data)
    assert answer.status_code == 202, answer.text
    for _ in range(100):
        out = page.get(f"/api/talk/{answer.json['job']}").json
        if out["state"] != "working":
            return out
        time.sleep(.05)
    raise AssertionError("never finished")


def test_helper(tmp_path, monkeypatch, ai):
    (tmp_path / "key").write_text("made-up-key\n")
    module = fresh(tmp_path, monkeypatch, AI_URL=f"http://127.0.0.1:{ai.server_port}/v1", AI_KEY_FILE=str(tmp_path / "key"), AI_MODELS="gpu/one two")
    page = module.app.test_client()
    page.post("/sign-in", data={"password": WORD, "again": WORD})
    m = add(page, "map", start="me", name="Robin", purpose="To test {braces}")
    reason = see(page, m)["kinds"][1]["id"]
    n = add(page, "node", map=m, name="Woodworking")
    add(page, "node", map=m, name="Old tools")
    ai.says = json.dumps({"question": "What did you fix last?", "nodes": [
        {"name": "I can repair it", "kind": "Reason", "quote": "I can fix it MYSELF."},
        {"name": "Saving money", "kind": "Reason", "quote": "I hate spending"},
        {"name": "woodworking", "kind": "Thing", "quote": ""}], "links": [
        {"from": "Woodworking", "how": "because of", "to": "I can repair it"},
        {"from": "Woodworking", "how": "similar to", "to": "Something unknown"},
        {"from": "Old tools", "how": "x", "to": "old tools"}]})
    out = talk(page, map=m, node=n, turns=[{"who": "helper", "text": "Why?"}, {"who": "you", "text": "Because I can fix it myself, mostly."}])
    assert out["state"] == "done" and out["model"] == "two"
    assert [x["name"] for x in out["nodes"]] == ["I can repair it", "Saving money"]
    assert {x["kind"] for x in out["nodes"]} == {reason}
    assert [x["quote"] for x in out["nodes"]] == ["I can fix it MYSELF.", ""], "a quote Bryden didn't write is dropped"
    assert out["links"] == [{"from": "Woodworking", "how": "because of", "to": "I can repair it"}]
    assert len(see(page, m)["nodes"]) == 2, "the helper saves nothing"
    sent, key = ai.seen[-1]
    assert "To test {braces}" in sent["messages"][0]["content"] and "Opinion: A view they hold" in sent["messages"][0]["content"]
    assert "- part of (The first belongs inside" in sent["messages"][0]["content"]
    assert key == "Bearer made-up-key" and [m["role"] for m in sent["messages"]] == ["system", "user", "assistant", "user"]
    # The PC was away, so it isn't tried again right after
    talk(page, map=m, node=None, turns=[])
    assert [s["model"] for s, _ in ai.seen] == ["gpu/one", "two", "two"]
    ai.says = "not json"
    assert talk(page, map=m, node=n, turns=[])["state"] == "failed"
    assert page.post("/api/talk", json={"map": m, "node": 99, "turns": []}).status_code == 400
    assert page.post("/api/talk", json={"map": m, "turns": [{"who": "system", "text": "x"}]}).status_code == 400


def test_helper_without_ai(page, m):
    assert talk(page, map=m, node=None, turns=[])["state"] == "failed"


SERVER = Path(__file__).resolve().parents[1] / "server"


def test_try_helper(tmp_path, ai):
    (tmp_path / "key").write_text("made-up-key")
    ai.says = json.dumps({"question": "Which one tastes best?", "nodes": [{"name": "Taste", "kind": "Reason", "quote": ""}], "links": []})
    out = subprocess.run([sys.executable, SERVER / "try-helper", "two"], capture_output=True, text=True, env={
        "AI_URL": f"http://127.0.0.1:{ai.server_port}/v1", "AI_KEY_FILE": str(tmp_path / "key"), "APP": str(SERVER.parent)})
    assert out.returncode == 0 and "OK: two" in out.stdout and "Taste" in out.stdout, out.stderr


def test_copy_and_put_back(page, m, tmp_path):
    def copy(what, data=None):
        return subprocess.run([sys.executable, SERVER / "map-copy", what], input=data, capture_output=True, env={"APP_DATA": str(tmp_path)})
    add(page, "node", map=m, name="Woodworking")
    saved = copy("out").stdout
    assert copy("check", saved).returncode == 0
    add(page, "node", map=m, name="A later one")
    for bad in (b"junk", saved[:30000], saved[:20000] + b"x" * 9000 + saved[29000:]):
        assert copy("in", bad).returncode != 0
    assert len(see(page, m)["nodes"]) == 2, "a damaged copy changes nothing"
    assert copy("in", saved).returncode == 0
    assert [n["name"] for n in see(page, m)["nodes"]] == ["Woodworking"]
    assert (tmp_path / "app.db.before").exists()
