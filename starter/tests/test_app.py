import importlib
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


@pytest.fixture
def page(tmp_path, monkeypatch):
    monkeypatch.setenv("APP_DATA", str(tmp_path))
    sys.modules.pop("app", None)
    return importlib.import_module("app").app.test_client()


def test_opens(page):
    assert page.get("/health").text == "ok"
    assert page.get("/").status_code == 200


def test_add_and_finish(page):
    page.post("/items", data={"text": "<b>Milk</b>"})
    assert "&lt;b&gt;Milk" in page.get("/").text
    page.post("/items/1/toggle")
    assert "Reopen" in page.get("/").text
    assert page.post("/items/9/toggle").status_code == 404


def test_other_websites_cannot_change_anything(page):
    for headers in ({"Origin": "https://evil.example"}, {"Sec-Fetch-Site": "cross-site"}, {"Origin": "null"}):
        assert page.post("/items", data={"text": "x"}, headers=headers).status_code == 403
    assert page.post("/items", data={"text": "x"}, headers={"Origin": "http://localhost"}).status_code == 303
