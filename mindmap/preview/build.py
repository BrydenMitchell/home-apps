#!/usr/bin/env python3
"""Builds the preview: the real page with made-up data, in one file that needs no server. Usage: build.py OUTPUT.html"""
import base64, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
read = lambda name: (ROOT / name).read_text()
css = read("static/style.css").replace("url(font.woff2)", "url(data:font/woff2;base64," + base64.b64encode((ROOT / "static/font.woff2").read_bytes()).decode() + ")")
css += "\n:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}\n.note{margin:0;padding:6px 24px;background:var(--hover);font-size:15px}\n"
page = re.search(r"<!-- page -->(.*)<!-- /page -->", read("templates/home.html"), re.S)[1]
page = page.replace("</header>", '</header>\n<p class="note">Preview with made-up maps. Nothing is kept, and the helper is a stand-in, not your AI.</p>', 1)
Path(sys.argv[1]).write_text(f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Mind map preview</title>
<meta name="claude:search" content="A working preview of a private mind map app that works for any subject, with made-up maps. Nodes sit on a zoomable map, joined by links. People rate nodes with their own sliders, write thoughts, link nodes, and answer questions. Blue header, white or dark page.">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>{css}</style>
</head>
<body>{page}
<script>window.previewStarts = {read("starts.json")};</script>
<script>{read("static/map.js")}</script>
<script>{read("preview/fake.js")}</script>
<script>{read("static/app.js")}</script>
</body>
</html>
""")
