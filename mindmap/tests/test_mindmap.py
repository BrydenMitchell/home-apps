import importlib
import json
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
            path = rule.rule.replace("<int:number>", "1").replace("<job>", "x").replace("<any(node, link, thought, answer, slider):table>", "node")
            for method in rule.methods - {"HEAD", "OPTIONS"}:
                assert stranger.open(path, method=method, json={}).status_code == 401, (method, path)
    # Once there is a password, a stranger can't choose a new one
    assert stranger.post("/sign-in", data={"password": "another password", "again": "another password"}).status_code == 400
    assert stranger.get("/api/map").status_code == 401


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
    assert other.get("/api/map").status_code == 200
    assert page.post("/api/password", json={"old": "wrong", "new": "x" * 12}).status_code == 400
    assert page.post("/api/password", json={"old": WORD, "new": "short"}).status_code == 400
    assert page.post("/api/password", json={"old": WORD, "new": "x" * 12}).status_code == 200
    assert page.get("/api/map").status_code == 200
    assert other.get("/api/map").status_code == 401


def test_other_websites_cannot_change_anything(page):
    for headers in ({"Origin": "https://evil.example"}, {"Sec-Fetch-Site": "cross-site"}, {"Origin": "null"}):
        assert page.post("/api/node", json={"name": "x"}, headers=headers).status_code == 403


def test_nodes(page):
    n = add(page, "node", name="  Hand   planes ")
    assert page.patch(f"/api/node/{n}", json={"likes": -5, "ratings": {"1": 5}, "private": True}).status_code == 200
    node = page.get("/api/map").json["nodes"][0]
    assert (node["name"], node["likes"], node["ratings"], node["private"]) == ("Hand planes", -5, {"1": 5}, True)
    for bad in ({"likes": 6}, {"likes": True}, {"likes": 1.5}, {"ratings": {"1": 0}}, {"ratings": {"1": True}}, {"ratings": {"9": 1}}, {"ratings": {"x": 1}}, {"ratings": []}, {"ratings": {}}, {"kind": "x"}, {"name": " "}, {"name": "x" * 81}, {"changed": 1}, {}):
        assert page.patch(f"/api/node/{n}", json=bad).status_code == 400, bad
    assert page.post("/api/node", json={"name": "hand PLANES"}).status_code == 409
    assert page.patch("/api/node/99", json={"likes": 1}).status_code == 404


def test_own_sliders(page):
    n = add(page, "node", name="Pottery")
    s = add(page, "slider", name="Nostalgia", low="None", high="Lots")
    assert page.patch(f"/api/node/{n}", json={"ratings": {str(s): 4, "1": 2}}).status_code == 200
    # Removing hides it and keeps the ratings; only deleting drops them
    assert page.patch(f"/api/slider/{s}", json={"hidden": True}).status_code == 200
    now = page.get("/api/map").json
    assert now["sliders"][-1]["hidden"] and now["nodes"][0]["ratings"] == {str(s): 4, "1": 2}
    assert page.post("/api/slider", json={"name": "nostalgia", "low": "a", "high": "b"}).status_code == 409
    assert page.post("/api/slider", json={"name": "x", "low": "", "high": "b"}).status_code == 400
    assert page.patch(f"/api/node/{n}", json={"ratings": {"1": None}}).status_code == 200
    # One wrong rating saves none of them
    assert page.patch(f"/api/node/{n}", json={"likes": 3, "ratings": {"1": 1, "99": 1}}).status_code == 400
    node = page.get("/api/map").json["nodes"][0]
    assert node["ratings"] == {str(s): 4} and node["likes"] is None
    page.delete(f"/api/slider/{s}")
    assert page.get("/api/map").json["nodes"][0]["ratings"] == {}
    for i in range(18):
        add(page, "slider", name=f"s{i}", low="a", high="b")
    assert page.post("/api/slider", json={"name": "one more", "low": "a", "high": "b"}).status_code == 400


def test_links_and_thoughts(page):
    n = add(page, "node", name="Woodworking")
    l = add(page, "link", a=n, b={"name": "I can repair it", "kind": "reason"}, how="because of")
    t = add(page, "thought", link=l, text="A chair is\nnever finished")
    add(page, "thought", node=n, text="Quiet")
    now = page.get("/api/map").json
    assert [x["kind"] for x in now["nodes"]] == ["thing", "reason"] and len(now["thoughts"]) == 2
    # An existing name is used, not added twice
    assert page.post("/api/link", json={"a": n, "b": "i can REPAIR it", "how": "because of"}).status_code == 409
    assert page.post("/api/link", json={"a": n, "b": "woodworking", "how": "x"}).status_code == 400
    # A link that fails leaves no half-made node behind
    assert page.post("/api/link", json={"a": "New one", "b": 99, "how": "x"}).status_code == 400
    assert len(page.get("/api/map").json["nodes"]) == 2
    for bad in ({"text": "x"}, {"text": "x", "node": n, "link": l}, {"text": "x", "node": 99}, {"text": "", "node": n}):
        assert page.post("/api/thought", json=bad).status_code == 400, bad
    assert page.patch(f"/api/thought/{t}", json={"private": True}).status_code == 200
    page.delete(f"/api/node/{n}")
    now = page.get("/api/map").json
    assert not now["links"] and not now["thoughts"] and len(now["nodes"]) == 1


def test_answers_and_export(page):
    a = add(page, "answer", question="Why?", text="Because.")
    assert page.patch(f"/api/answer/{a}", json={"text": "Just because."}).status_code == 200
    saved = page.get("/api/export")
    assert json.loads(saved.text)["answers"][0]["text"] == "Just because." and "attachment" in saved.headers["Content-Disposition"]
    assert "password" not in saved.text


def test_data_survives_a_restart(tmp_path, monkeypatch, page):
    add(page, "node", name="Stays")
    again = fresh(tmp_path, monkeypatch).app.test_client()
    again.post("/sign-in", data={"password": WORD})
    assert again.get("/api/map").json["nodes"][0]["name"] == "Stays"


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
    n = add(page, "node", name="Woodworking")
    add(page, "node", name="Old tools")
    ai.says = json.dumps({"question": "What did you fix last?", "nodes": [
        {"name": "I can repair it", "kind": "reason", "quote": "I can fix it MYSELF."},
        {"name": "Saving money", "kind": "reason", "quote": "I hate spending"},
        {"name": "woodworking", "kind": "thing", "quote": ""}], "links": [
        {"from": "Woodworking", "how": "because of", "to": "I can repair it"},
        {"from": "Woodworking", "how": "similar to", "to": "Something unknown"},
        {"from": "Old tools", "how": "x", "to": "old tools"}]})
    out = talk(page, node=n, turns=[{"who": "helper", "text": "Why?"}, {"who": "you", "text": "Because I can fix it myself, mostly."}])
    assert out["state"] == "done" and out["model"] == "two"
    assert [x["name"] for x in out["nodes"]] == ["I can repair it", "Saving money"]
    assert [x["quote"] for x in out["nodes"]] == ["I can fix it MYSELF.", ""], "a quote Bryden didn't write is dropped"
    assert out["links"] == [{"from": "Woodworking", "how": "because of", "to": "I can repair it"}]
    assert len(page.get("/api/map").json["nodes"]) == 2, "the helper saves nothing"
    sent, key = ai.seen[-1]
    assert key == "Bearer made-up-key" and [m["role"] for m in sent["messages"]] == ["system", "user", "assistant", "user"]
    # The PC was away, so it isn't tried again right after
    talk(page, node=None, turns=[])
    assert [s["model"] for s, _ in ai.seen] == ["gpu/one", "two", "two"]
    ai.says = "not json"
    assert talk(page, node=n, turns=[])["state"] == "failed"
    assert page.post("/api/talk", json={"node": 99, "turns": []}).status_code == 400
    assert page.post("/api/talk", json={"turns": [{"who": "system", "text": "x"}]}).status_code == 400


def test_helper_without_ai(page):
    assert talk(page, node=None, turns=[])["state"] == "failed"
