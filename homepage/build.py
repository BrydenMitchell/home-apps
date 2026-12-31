#!/usr/bin/env python3
"""Builds the homepage from sites.json into dist/. To add a site, add an entry to sites.json and run this again.
A site with "app" shows only where that app is installed, so it can be listed before it goes live.
Usage: build.py [output folder] [--installed FOLDER]   FOLDER holds one file per installed app"""
import argparse, json, shutil
from html import escape
from pathlib import Path

HERE = Path(__file__).resolve().parent
ICONS = {
    "bingo": "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 17l2.500 2.500 4-4.500",
    "play": "M3 5h18v14H3zM10 9l5 3-5 3z",
    "server": "M3 4h18v7H3zM3 13h18v7H3zM7 7.500h.01M7 16.500h.01",
    "disk": "M4 6c0-4 16-4 16 0s-16 4-16 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0",
    "wifi": "M3 9a13 13 0 0 1 18 0M6.500 13a8 8 0 0 1 11 0M12 18h.01",
    "lock": "M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3",
    "chat": "M4 5h16v11H11l-5 4v-4H4zM8 9h8M8 12h5",
    "power": "M12 3v9M7 6.500a8 8 0 1 0 10 0",
    "page": "M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h7",  # for any site without its own
}
ARROW = '<svg class="go" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg>'
SEARCH = '<label><input id="find" type="search" aria-label="Find a site" placeholder="Find a site"></label>\n<p id="none" hidden>No site matches that.</p>\n'

def link(site, arrow):
    if not site["url"].startswith("https://"):
        raise SystemExit(f"{site['name']}: the address must start with https://")
    icon = ICONS[site.get("icon", "page")]
    return (f'<a href="{escape(site["url"])}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="{icon}"/></svg>'
            f'<span><b>{escape(site["name"])}</b><small>{escape(site["note"])}</small></span>{arrow}</a>')

def main():
    args = argparse.ArgumentParser()
    args.add_argument("out", nargs="?", type=Path, default=HERE / "dist")
    args.add_argument("--installed", type=Path)
    args = args.parse_args()
    out = args.out
    sites = json.loads((HERE / "sites.json").read_text())
    if args.installed:
        sites = [s for s in sites if "app" not in s or (args.installed / s["app"]).exists()]
    everyday = [s for s in sites if s["group"] == "Everyday"]
    admin = [s for s in sites if s["group"] == "Admin"]
    if len(everyday) + len(admin) != len(sites):
        raise SystemExit('Every site needs the group "Everyday" or "Admin".')
    page = (HERE / "template.html").read_text()
    for key, value in {
        "@SIZE@": "many" if len(everyday) > 4 else "few",
        "@SEARCH@": SEARCH if len(sites) > 8 else "",
        "@EVERYDAY@": "\n".join(link(s, "") for s in everyday),
        "@ADMIN@": "\n".join(link(s, ARROW) for s in admin),
    }.items():
        page = page.replace(key, value)
    out.mkdir(parents=True, exist_ok=True)
    if (HERE / "assets").exists():  # on the server the font and icons are already in place
        for asset in (HERE / "assets").iterdir():
            shutil.copyfile(asset, out / asset.name)
    new = out / "index.html.new"
    new.write_text(page)
    new.replace(out / "index.html")
    print(f"Built {len(sites)} sites into {out}")

if __name__ == "__main__":
    main()
