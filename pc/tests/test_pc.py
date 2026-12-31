import hashlib
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))
import app as pc  # noqa: E402


class FakePC:
    """A PC that needs `slow` looks to restart or wake."""

    def __init__(self, os="windows", slow=2):
        self.os, self.boot, self.slow, self.left = os, 1, slow, 0
        self.busy, self.result, self.next, self.countdown, self.woken = False, "", None, 0, 0

    def state(self):
        if self.left:
            self.left -= 1
            if not self.left:
                self.os, self.boot = None if self.next == "off" else self.next or "windows", self.boot + 1
                self.next = None
            return None
        if not self.os:
            return None
        if self.countdown:
            self.countdown -= 1
            if not self.countdown:
                self.left = self.slow
                return None
        return {"os": self.os, "boot": self.boot, "busy": self.busy, "result": self.result, "seconds": self.countdown}

    def switch(self, to):
        self.result, self.next, self.countdown = "", to, 2

    def cancel(self):
        self.countdown, self.next, self.result = 0, None, "cancelled"

    def wake(self):
        self.woken += 1
        if not self.left and not self.os:
            self.left = self.slow


@pytest.fixture
def make():
    def build(**kwargs):
        clock = [0]
        s = pc.Switch(FakePC(**kwargs), lambda: clock[0])

        def look(times=1):
            for _ in range(times):
                clock[0] += 2
                s.look()
        s.run = look
        look()
        return s
    return build


@pytest.mark.parametrize("start,to", [("windows", "ubuntu"), ("ubuntu", "windows")])
def test_switches_both_ways(make, start, to):
    s = make(os=start)
    s.ask(to, "test", True)
    s.run(8)
    assert s.show() | {"seconds": 0} == {"os": to, "busy": False, "problem": "", "goal": None, "stage": None, "seconds": 0}


def test_wakes_then_switches(make):
    s = make(os=None)
    s.run(3)
    assert s.show()["os"] == "off"
    s.ask("ubuntu", "test", False)
    s.run(15)
    assert (s.show()["os"], s.goal, s.problem) == ("ubuntu", None, "") and s.helper.woken


def test_on_only_wakes(make):
    s = make(os=None)
    s.run(3)
    s.ask("on", "test", False)
    s.run(6)
    assert (s.show()["os"], s.goal) == ("windows", None)


@pytest.mark.parametrize("start", ["windows", "ubuntu"])
def test_shuts_down_and_stays_off(make, start):
    s = make(os=start)
    s.ask("off", "test", True)
    s.run(12)
    assert (s.show()["os"], s.goal, s.problem, s.helper.woken) == ("off", None, "", 0)
    s.ask("off", "test", True)
    s.run()
    assert s.goal is None and not s.helper.woken


def test_shutdown_can_be_cancelled(make):
    s = make()
    s.ask("off", "test", True)
    s.run()
    s.helper.cancel()
    s.run()
    assert s.problem == "Cancelled at the PC." and s.show()["os"] == "windows"


def test_gives_up_waking(make):
    s = make(os=None, slow=10**6)
    s.run(3)
    s.ask("windows", "test", True)
    s.run(130)
    assert s.goal is None and "wake signal" in s.problem


def test_automation_waits_for_the_ai_but_a_person_does_not(make):
    s = make(os="ubuntu")
    s.helper.busy = True
    s.ask("windows", "jarvis", False)
    s.run(5)
    assert s.show()["stage"] == "waiting" and not s.helper.next
    s.ask("windows", "the page", True)
    s.run()
    assert s.goal["sent"]


def test_automation_waits_ten_minutes_at_most(make):
    s = make(os="ubuntu")
    s.helper.busy = True
    s.ask("windows", "jarvis", False)
    s.run(310)
    assert s.show()["os"] == "windows"


def test_cancel_at_the_pc_and_on_the_page(make):
    s = make()
    s.ask("ubuntu", "test", True)
    s.run()
    s.helper.cancel()
    s.run()
    assert s.goal is None and s.problem == "Cancelled at the PC." and s.show()["os"] == "windows"
    s.ask("ubuntu", "test", True)
    s.run()
    s.cancel()
    s.run(8)
    assert s.problem == "Cancelled." and s.show()["os"] == "windows"


def test_says_so_when_the_wrong_system_comes_back(make):
    s = make()
    s.ask("ubuntu", "test", True)
    s.run()
    s.helper.next = "windows"
    s.run(8)
    assert s.problem == "The PC restarted, but came back in Windows."


def test_one_lost_answer_is_not_off(make):
    s = make()
    s.helper.left, s.helper.next = 1, "windows"
    s.run()
    assert s.show()["os"] == "windows"


@pytest.fixture
def web(make, tmp_path, monkeypatch):
    monkeypatch.setattr(pc, "KEYS", tmp_path)
    monkeypatch.setattr(pc, "switch", make())
    (tmp_path / "jarvis.caller").write_text(hashlib.sha256(b"secret").hexdigest())
    return pc.app.test_client()


def test_page_requests_must_come_from_the_page(web):
    assert web.get("/").status_code == web.get("/state").status_code == 200
    assert web.post("/switch", json={"to": "ubuntu"}).status_code == 403
    assert web.post("/switch", json={"to": "ubuntu"}, headers={"Origin": "https://evil.example", "Sec-Fetch-Site": "cross-site"}).status_code == 403
    good = {"Origin": "http://localhost", "Sec-Fetch-Site": "same-origin"}
    assert web.post("/switch", json={"to": "sleep"}, headers=good).status_code == 400
    answer = web.post("/switch", json={"to": "ubuntu"}, headers=good)
    assert answer.status_code == 202 and answer.json["goal"] == "ubuntu" and pc.switch.goal["person"]


def test_programs_need_a_key(web):
    assert web.get("/api/state").status_code == web.post("/api/switch", json={"to": "ubuntu"}).status_code == 401
    assert web.get("/api/state", headers={"X-Key": "wrong"}).status_code == 401
    assert web.post("/api/switch", json={"to": "ubuntu"}, headers={"X-Key": "secret"}).status_code == 202
    assert not pc.switch.goal["person"]


def test_page_answers_only_the_front_door(web, monkeypatch):
    monkeypatch.setattr(pc, "PAGE_FROM", "10.1.20.128")
    good = {"Origin": "http://localhost", "Sec-Fetch-Site": "same-origin"}
    assert web.get("/").status_code == web.post("/switch", json={"to": "ubuntu"}, headers=good).status_code == 403
    assert web.get("/health").status_code == web.get("/api/state", headers={"X-Key": "secret"}).status_code == 200
    assert web.get("/", environ_base={"REMOTE_ADDR": "10.1.20.128"}).status_code == 200
