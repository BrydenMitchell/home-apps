"""PC switch: shows what the gaming PC is running, and switches it between Windows and AI mode (Ubuntu)."""
import hashlib
import hmac
import json
import logging
import os
import socket
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

from flask import Flask, abort, jsonify, render_template, request

PC = os.environ.get("PC_URL", "http://10.1.10.93:9293")
MAC = os.environ.get("PC_MAC", "24:4b:fe:57:de:6e")
WAKE_TO = os.environ.get("PC_WAKE_TO", "255.255.255.255 10.1.10.255 10.1.10.93").split()
PAGE_FROM = os.environ.get("PC_PAGE_FROM")  # the front door's address: the page needs no key, so it answers only there
KEYS = Path(os.environ.get("PC_KEYS", "/etc/pc-switch"))
NAMES = {"windows": "Windows", "ubuntu": "AI mode"}
WAKING, RESTARTING, BUSY = 240, 300, 600  # seconds to wait before giving up

log = logging.getLogger("pc-switch")
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 4096


class Helper:
    """Talks to the small helper that runs on the PC, in Windows and in Ubuntu."""

    def __init__(self, url=PC, key_file=KEYS / "pc.key"):
        self.url, self.key_file = url, key_file

    def call(self, method, path, **data):
        body = json.dumps(data).encode() if method == "POST" else None
        ask = urllib.request.Request(self.url + path, body, {"X-Key": self.key_file.read_text().strip()}, method=method)
        with urllib.request.urlopen(ask, timeout=3) as answer:
            return json.load(answer)

    def state(self):
        try:
            state = self.call("GET", "/state")
            if state.get("paired") is False:  # a helper that was just installed takes the first key it is given
                self.call("POST", "/pair", key=self.key_file.read_text().strip())
                state = self.call("GET", "/state")
            return state if state.get("os") in NAMES else None
        except urllib.error.HTTPError as error:
            log.warning("the PC's helper refused: %s", error.code)
        except (OSError, ValueError):
            pass
        return None

    def switch(self, to):
        self.call("POST", "/switch", to=to)

    def cancel(self):
        self.call("POST", "/cancel")

    @staticmethod
    def wake():
        packet = b"\xff" * 6 + bytes.fromhex(MAC.replace(":", "")) * 16
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            for target in WAKE_TO:
                try:
                    s.sendto(packet, (target, 9))
                except OSError as error:
                    log.warning("wake signal to %s failed: %s", target, error)


class Switch:
    """Knows the PC's state and carries out one request at a time. look() runs every two seconds."""

    def __init__(self, helper, clock=time.monotonic):
        self.helper, self.clock, self.lock = helper, clock, threading.Lock()
        self.pc, self.goal, self.problem, self.misses = None, None, "", 0

    def ask(self, to, who, person):
        """to is windows, ubuntu, on (awake, whatever it starts) or off."""
        with self.lock:
            if self.goal and self.goal["to"] == to:
                self.goal["person"] = self.goal["person"] or person
                return
            if self.goal and self.goal["sent"]:
                raise ValueError("The PC is already switching. Try again when it has finished.")
            log.warning("%s asked for: %s", who, to)
            self.problem = ""
            self.goal = {"to": to, "person": person, "since": self.clock(), "stage": "", "woken": None, "sent": None, "boot": None}

    def cancel(self):
        with self.lock:
            goal = self.goal
            if not goal:
                return
            if goal["sent"]:
                try:
                    self.helper.cancel()
                except (OSError, ValueError):
                    raise ValueError("The PC is already restarting.")
            self.goal, self.problem = None, "Cancelled."

    def look(self):
        pc = self.helper.state()
        with self.lock:
            # One lost answer isn't "off"
            self.misses = 0 if pc else self.misses + 1
            if pc or self.misses >= 3:
                self.pc = pc
            if self.goal:
                self.step(pc)

    def end(self, problem=""):
        log.warning("finished: %s", problem or "as asked")
        self.goal, self.problem = None, problem

    def step(self, pc):
        goal, now = self.goal, self.clock()
        if pc and goal["to"] in ("on", pc["os"]):
            return self.end()
        if not pc and goal["to"] == "off":
            if self.misses >= 3:
                self.end()
            elif goal["sent"]:
                goal["stage"] = "restarting"
            return
        if not pc:
            if goal["sent"]:
                goal["stage"] = "restarting"
                if now - goal["sent"] > RESTARTING:
                    self.end("The PC restarted but hasn't answered since. Look at its screen.")
            elif self.misses >= 3:
                goal["stage"] = "waking"
                goal["woken"] = goal["woken"] or now
                if now - goal["woken"] > WAKING:
                    return self.end("The PC hasn't answered since the wake signal. Look at its screen, or turn it on by hand.")
                self.helper.wake()
            return
        if not goal["sent"]:
            if pc.get("busy") and not goal["person"] and now - goal["since"] < BUSY:
                goal["stage"] = "waiting"
                return
            try:
                self.helper.switch(goal["to"])
            except (OSError, ValueError):
                if now - goal["since"] > RESTARTING:
                    self.end("The PC doesn't accept the request.")
                return
            goal.update(sent=now, boot=pc.get("boot"), stage="switching")
        elif pc.get("boot") != goal["boot"] and goal["to"] == "off":
            self.end("The PC restarted instead of shutting down.")
        elif pc.get("boot") != goal["boot"]:
            self.end(f"The PC restarted, but came back in {NAMES[pc['os']]}.")
        elif pc.get("result") == "cancelled":
            self.end("Cancelled at the PC.")
        elif pc.get("result"):
            self.end(pc["result"])
        elif now - goal["sent"] > RESTARTING:
            self.end("The PC didn't shut down." if goal["to"] == "off" else "The PC didn't restart.")

    def show(self):
        with self.lock:
            pc, goal = self.pc or {}, self.goal
            return {"os": pc.get("os", "off"), "busy": bool(pc.get("busy")), "problem": self.problem,
                    "goal": goal and goal["to"], "stage": goal and goal["stage"],
                    "seconds": pc.get("seconds") if goal and goal["sent"] else None}


switch = Switch(Helper())


def keep_looking():
    while True:
        try:
            switch.look()
        except Exception:
            log.exception("looking at the PC failed")
        time.sleep(2)


def caller():
    """The name of the program whose key came with the request."""
    given = hashlib.sha256(request.headers.get("X-Key", "").encode()).hexdigest()
    for file in sorted(KEYS.glob("*.caller")):
        if hmac.compare_digest(given, file.read_text().strip()):
            return file.stem
    abort(401)


@app.before_request
def front_door_only():
    if PAGE_FROM and request.remote_addr != PAGE_FROM and request.path != "/health" and not request.path.startswith("/api/"):
        abort(403)


def from_page():
    """There is no sign-in, so another website must not be able to switch the PC through a visitor's browser."""
    origin = request.headers.get("Origin")
    if request.headers.get("Sec-Fetch-Site") != "same-origin" or not origin or urlsplit(origin).netloc != request.host:
        abort(403)


def carry_out(who, person):
    to = (request.get_json(silent=True) or {}).get("to")
    try:
        if to == "cancel":
            switch.cancel()
        elif to in ("windows", "ubuntu", "on", "off"):
            switch.ask(to, who, person)
        else:
            return jsonify(error="to must be windows, ubuntu, on, off or cancel"), 400
    except ValueError as error:
        return jsonify(error=str(error)), 409
    return jsonify(switch.show()), 202


@app.after_request
def headers(response):
    response.headers["Content-Security-Policy"] = "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    if not request.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/health")
def health():
    return "ok"


@app.get("/")
def home():
    return render_template("home.html")


@app.get("/state")
def state():
    return jsonify(switch.show())


@app.post("/switch")
def from_the_page():
    from_page()
    return carry_out("the page", True)


@app.get("/api/state")
def api_state():
    caller()
    return jsonify(switch.show())


@app.post("/api/switch")
def api_switch():
    return carry_out(caller(), False)


def main():
    from waitress import serve
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    threading.Thread(target=keep_looking, daemon=True).start()
    serve(app, host=os.environ.get("HOST", "127.0.0.1"), port=int(os.environ.get("PORT", 8080)))


if __name__ == "__main__":
    main()
