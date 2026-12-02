#!/usr/bin/env python3
"""Extract story-world-v29.html into site/ static ES modules (no build step)."""
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "legacy" / "story-world-v29.html"
SITE = ROOT / "site"

STORE_LINE = (
    'const store={get(k,d){try{const v=localStorage.getItem("br4_"+k);return v?JSON.parse(v):d}catch(e){return d}},'
    'set(k,v){try{localStorage.setItem("br4_"+k,JSON.stringify(v))}catch(e){}}};'
)

BINDING_RE = re.compile(
    r"^(?:const|var|let|function)\s+([A-Za-z_$][\w$]*)",
    re.MULTILINE,
)

LAYER_META = [
    ("reader", "/* ---------- parsing the markup", "/* ---------- v24 world art", "Reader: parse, render, lens, review, wiring."),
    ("world", "/* ---------- v24 world art", "/* ---------- v27: game layer", "Story world map, scenes, dialogue."),
    ("game", "/* ---------- v27: game layer", "/* ---------- v28:", "HUD, training, studio, secrets."),
    ("act", "/* ---------- v28:", "/* ---------- v29:", "Act-it-out embodied vocabulary layer (v28)."),
    ("duo", "/* ---------- v29:", None, "Nova + Quinn two-guide layer (v29)."),
]


def read_html() -> str:
    return SRC.read_text(encoding="utf-8")


def extract_styles(html: str) -> list[str]:
    return re.findall(r"<style>(.*?)</style>", html, flags=re.DOTALL)


def extract_body_inner(html: str) -> str:
    m = re.search(r"</head>\s*<body>(.*?)\s*<script>", html, flags=re.DOTALL | re.IGNORECASE)
    if not m:
        raise SystemExit("body not found")
    return m.group(1).strip()


def extract_scripts(html: str) -> str:
    parts = re.findall(r"<script>(.*?)</script>", html, flags=re.DOTALL)
    if len(parts) < 2:
        raise SystemExit(f"expected 2 script blocks, got {len(parts)}")
    return parts[0].strip() + "\n\n" + parts[1].strip()


def write(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


def split_css(blocks: list[str]) -> dict[str, str]:
    reader = blocks[0].strip()
    world_block = blocks[1].strip()
    tokens_end = reader.find("/* ---------- v8:")
    if tokens_end < 0:
        tokens_end = reader.find("*{box-sizing")
    tokens = reader[:tokens_end].strip()
    reader_css = reader[tokens_end:].strip()

    w_v27 = world_block.find("/* ---------- v27 game layer:")
    w_v28 = -1
    for needle in ("/* ---------- v28: Act it out", "/* v28: Act it out"):
        w_v28 = world_block.find(needle)
        if w_v28 >= 0:
            break
    if w_v28 < 0:
        w_v28 = world_block.find("#actlayer")
    world_css = world_block[:w_v27].strip() if w_v27 >= 0 else world_block
    w_v29 = world_block.find("/* v29: two guides")
    if w_v27 >= 0 and w_v28 >= 0:
        game_css = world_block[w_v27:w_v28].strip()
        if w_v29 >= 0:
            act_css = world_block[w_v28:w_v29].strip()
            duo_css = world_block[w_v29:].strip()
        else:
            act_css = world_block[w_v28:].strip()
            duo_css = ""
    elif w_v27 >= 0:
        game_css = world_block[w_v27:].strip()
        act_css = ""
        duo_css = ""
    else:
        game_css = ""
        act_css = world_block[w_v28:].strip() if w_v28 >= 0 else ""
        duo_css = world_block[w_v29:].strip() if w_v29 >= 0 and w_v28 >= 0 else ""

    out = {
        "tokens.css": tokens,
        "reader.css": reader_css,
        "world.css": world_css,
        "game.css": game_css,
        "act.css": act_css,
        "duo.css": duo_css,
    }
    if len(game_css) < 500:
        raise SystemExit(
            "game.css split looks empty — check v27/v28 markers in split_css()"
        )
    if len(act_css) < 200:
        raise SystemExit(
            "act.css split looks empty — check v28 marker in split_css()"
        )
    return out


def find_bindings(code: str) -> list[str]:
    names = BINDING_RE.findall(code)
    out, seen = [], set()
    for n in names:
        if n not in seen:
            seen.add(n)
            out.append(n)
    return out


def import_destructure(names: list[str], source: str = "_data") -> str:
    return f"const {{\n  {',\n  '.join(names)},\n}} = {source};\n"


def build_play_html(body: str) -> str:
    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Gerontonomia Story</title>
  <meta name="claude:viewport-fit-sides" content="cover">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400&family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700;12..96,800&display=swap">
  <link rel="stylesheet" href="css/tokens.css">
  <link rel="stylesheet" href="css/reader.css">
  <link rel="stylesheet" href="css/world.css">
  <link rel="stylesheet" href="css/game.css">
  <link rel="stylesheet" href="css/act.css">
  <link rel="stylesheet" href="css/duo.css">
</head>
<body>
{body}
<script type="module" src="js/boot.js"></script>
</body>
</html>
"""


def main() -> None:
    html = read_html()
    styles = extract_styles(html)
    body = extract_body_inner(html)
    script = extract_scripts(html).replace(STORE_LINE, "")

    for name, text in split_css(styles).items():
        write(SITE / "css" / name, text + "\n")

    write(
        SITE / "js/store.js",
        "/** br4_* localStorage wrapper (same keys/shapes as v28). */\n" + STORE_LINE + "\nexport { store };\n",
    )

    # Stop before reader helpers that close over `S`, `esc`, `document`, etc.
    data_end = script.find("function tagCol(l)")
    if data_end < 0:
        data_end = script.find("/* ---------- parsing the markup")
    data_body = script[:data_end].strip()
    data_names = find_bindings(data_body)
    write(
        SITE / "js/data/content.js",
        'import { store } from "../store.js";\n\n' + data_body + "\n\nexport {\n  "
        + ",\n  ".join([*data_names, "store"])
        + ",\n};\n",
    )

    runtime = script[data_end:]
    resume_guard = (
        "// Resume safety: if any chapter is solved but training wasn’t finished, don’t keep the map tut-locked.\n"
        "if(WG.mascot&&WG.tut>0&&WG.tut<9&&WORDER.some(k=>WS.clear[k])){WG.tut=9;saveG()}\n"
    )
    save_g = "const saveG=()=>store.set(\"game\",WG);"
    if save_g in runtime and resume_guard.strip().split("\n")[1] not in runtime:
        runtime = runtime.replace(
            save_g,
            save_g + "\n" + resume_guard,
            1,
        )
    write(
        SITE / "js/app.js",
        'import { store } from "./store.js";\n'
        'import * as _data from "./data/content.js";\n'
        + import_destructure(data_names)
        + "\n/** Runtime: parse + reader + world + game + act + duo (v29 parity). */\n"
        + runtime
        + "\n",
    )

    write(SITE / "js/boot.js", 'import "./app.js";\n')

    write(
        SITE / "js/parse/markup.js",
        "/** Markup helpers live in app.js (from “parsing the markup” through walkAll). */\n"
        'export { store } from "../store.js";\n',
    )
    for layer, start, end, desc in LAYER_META:
        i = script.find(start)
        j = len(script) if end is None else script.find(end)
        write(
            SITE / "js" / layer / "README.md",
            f"# {layer} layer\n\n{desc}\n\n"
            f"Source span in monolith: `{start}` … `{end or 'EOF'}`.\n"
            "Implementation is in `../app.js` until a follow-up splits cross-layer `globalThis` hooks.\n",
        )

    # Game shell lives at play.html; landing index.html is hand-maintained.
    write(SITE / "play.html", build_play_html(body))
    print(f"Wrote site/ under {SITE} (play.html; landing index.html not overwritten)")


if __name__ == "__main__":
    main()