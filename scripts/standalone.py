"""Build the same static atlas as a single HTML file that also opens via file://."""
import argparse
import base64
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
IMPORT = re.compile(r"""(?P<prefix>\b(?:from\s*|import\s*))(?P<quote>["'])(?P<path>\.{1,2}/[^"']+)(?P=quote)""")


def serialise(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")


def build(output):
    html = (WEB / "index.html").read_text()
    css_link = re.compile(r'<link rel="stylesheet" href="([^"]+)">')
    html = css_link.sub(lambda m: "<style>" + (WEB / m[1]).read_text() + "</style>", html)
    entry = re.search(r'<script type="module" src="([^"]+)"></script>', html)
    if entry is None:
        raise ValueError("Expected a module entry in index.html")
    modules = {}

    def bundle(path):
        path = path.resolve()
        name = "uaciv/" + path.relative_to(WEB).as_posix()
        if name in modules:
            return name
        modules[name] = None
        def linked(match):
            target = bundle(path.parent / match["path"])
            return match["prefix"] + json.dumps(target)
        code = IMPORT.sub(linked, path.read_text())
        modules[name] = "data:text/javascript;base64," + base64.b64encode(code.encode()).decode()
        return name

    main = bundle(WEB / entry[1])
    datasets = {path.stem: json.loads(path.read_bytes()) for path in sorted((WEB / "data").glob("*.json"))}
    missing = {"map", "cities", "population", "city-cells"} - datasets.keys()
    if missing:
        raise ValueError(f"Missing atlas datasets: {sorted(missing)}")
    scripts = (
        "<script>window.UACIV_DATA=" + serialise(datasets) + "</script>\n"
        '<script type="importmap">' + serialise({"imports": modules}) + "</script>\n"
        '<script type="module">import ' + json.dumps(main) + "</script>"
    )
    html = html[:entry.start()] + scripts + html[entry.end():]
    license_text = (WEB / "LICENSE.txt").read_text()
    html = html.replace("</head>", "<!--\n" + license_text + "\n-->\n</head>")
    output.write_text(html)
    print(f"{output} ({output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, nargs="?", default=ROOT / "UACiv.html")
    build(parser.parse_args().output)
