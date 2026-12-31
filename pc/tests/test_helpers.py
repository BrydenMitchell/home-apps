"""Runs the real helpers of Windows and Ubuntu, with stand-ins for the commands that restart a PC."""
import json
import os
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[1]
sys.path.insert(0, str(ROOT))
import app as pc  # noqa: E402

PWSH = os.environ.get("PWSH") or shutil.which("pwsh")
KEY = "k" * 48


def wait_for(check, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        if check():
            return True
        time.sleep(.2)
    return False


@pytest.fixture
def windows(tmp_path):
    if not PWSH:
        pytest.skip("needs PowerShell")
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    desk = tmp_path / "desk"
    desk.mkdir()
    (tmp_path / "pc.key").write_text(KEY)
    (tmp_path / "fake.ps1").write_text(f"""
function Get-BootId {{ 'b1' }}
function Test-SomeoneIsIn {{ Test-Path '{tmp_path}/someone' }}
function Show-Window {{ 'x' | Add-Content '{tmp_path}/shown' }}
function Get-StartEntries {{ Get-Content -Raw '{tmp_path}/entries' }}
function Set-NextStart($id) {{ $id | Set-Content '{tmp_path}/next' }}
function Restart-Now {{ 'x' | Add-Content '{tmp_path}/restarted' }}
function Stop-Now {{ 'x' | Add-Content '{tmp_path}/stopped' }}
""")
    (tmp_path / "entries").write_text("""
Firmware Boot Manager
---------------------
identifier              {fwbootmgr}
displayorder            {bootmgr}
                        {0b1c2d3e-0000-11f0-8000-00aa00bb00cc}

Windows Boot Manager
--------------------
identifier              {bootmgr}
description             Windows Boot Manager

Firmware Application (101fffff)
-------------------------------
identifier              {0b1c2d3e-0000-11f0-8000-00aa00bb00cc}
device                  unknown
path                    \\EFI\\ubuntu\\shimx64.efi
description             ubuntu
""".replace("\n", "\r\n"), newline="")
    run = subprocess.Popen([PWSH, "-NoProfile", "-File", ROOT / "windows/helper.ps1", "-Data", tmp_path,
                            "-Listen", f"http://127.0.0.1:{port}/", "-Commands", tmp_path / "fake.ps1"])
    helper = pc.Helper(f"http://127.0.0.1:{port}", tmp_path / "pc.key")
    assert wait_for(helper.state), "the helper didn't start"
    yield tmp_path, helper
    run.kill()


def test_windows_pairs_once(windows):
    folder, helper = windows
    assert (folder / "key.txt").read_text() == KEY
    (folder / "other.key").write_text("z" * 48)
    assert pc.Helper(helper.url, folder / "other.key").state() is None
    assert helper.state() == {"os": "windows", "boot": "b1", "busy": False, "result": "", "seconds": 0}


def test_windows_restarts_at_once_when_nobody_is_in(windows):
    folder, helper = windows
    helper.switch("ubuntu")
    assert wait_for((folder / "restarted").exists)
    assert (folder / "next").read_text().strip() == "{0b1c2d3e-0000-11f0-8000-00aa00bb00cc}"
    assert not (folder / "shown").exists()


def test_windows_counts_down_and_can_be_cancelled(windows):
    folder, helper = windows
    (folder / "someone").touch()
    (folder / "desk/start").touch()
    assert wait_for(lambda: 50 < helper.state()["seconds"] <= 60) and (folder / "shown").exists()
    (folder / "desk/cancel").touch()
    assert wait_for(lambda: helper.state()["result"] == "cancelled")
    assert not (folder / "desk/countdown.txt").exists()
    helper.switch("ubuntu")
    helper.cancel()
    assert helper.state()["seconds"] == 0 and not (folder / "restarted").exists()
    helper.switch("ubuntu")
    (folder / "desk/now").touch()
    assert wait_for((folder / "restarted").exists)


def test_windows_shuts_down(windows):
    folder, helper = windows
    (folder / "someone").touch()
    helper.switch("off")
    assert (folder / "desk/countdown.txt").read_text().endswith(" off")
    helper.cancel()
    (folder / "someone").unlink()
    helper.switch("off")
    assert wait_for((folder / "stopped").exists)
    assert not (folder / "restarted").exists() and not (folder / "next").exists()


def test_windows_without_ubuntu_does_not_restart(windows):
    folder, helper = windows
    (folder / "entries").write_text("identifier {bootmgr}\ndescription Windows Boot Manager\n")
    helper.switch("ubuntu")
    assert "start list" in helper.state()["result"] and not (folder / "restarted").exists()


ENTRIES = "BootCurrent: 0002\nBootOrder: 0002,0000\nBoot0000* Windows Boot Manager\tHD(1)\nBoot0002* ubuntu\tHD(1)\n"


@pytest.fixture
def ubuntu(tmp_path):
    fake = tmp_path / "bin"
    fake.mkdir()
    for name, text in {"efibootmgr": f'[ $# = 0 ] && printf "{ENTRIES}"; printf "%s\\n" "$*" >> {tmp_path}/efi',
                       "systemctl": f'echo "$@" >> {tmp_path}/restarted', "nvidia-smi": "echo 80"}.items():
        (fake / name).write_text("#!/bin/bash\n" + text + "\n")
        (fake / name).chmod(0o755)
    code = (ROOT / "ubuntu/pc-helper").read_text().replace("/etc/pc-helper.key", f"{tmp_path}/key").replace('"0.0.0.0", 9293', '"127.0.0.1", 19293')
    (tmp_path / "helper.py").write_text(code)
    (tmp_path / "pc.key").write_text(KEY)
    run = subprocess.Popen([sys.executable, tmp_path / "helper.py"], env=os.environ | {"PATH": f"{fake}:{os.environ['PATH']}"})
    helper = pc.Helper("http://127.0.0.1:19293", tmp_path / "pc.key")
    assert wait_for(helper.state), "the helper didn't start"
    yield tmp_path, helper
    run.kill()
    run.wait()


def test_ubuntu(ubuntu):
    folder, helper = ubuntu
    assert "-o 0000,0002" in (folder / "efi").read_text()  # Windows was put first again
    assert (folder / "key").stat().st_mode & 0o777 == 0o600
    assert wait_for(lambda: helper.state()["busy"])
    helper.switch("windows")
    assert wait_for((folder / "restarted").exists)
    assert (folder / "restarted").read_text() == "reboot\n" and "-n 0000" in (folder / "efi").read_text()
    helper.switch("off")
    assert wait_for(lambda: (folder / "restarted").read_text() == "reboot\npoweroff\n")
    (folder / "other.key").write_text("z" * 48)
    assert pc.Helper(helper.url, folder / "other.key").state() is None
