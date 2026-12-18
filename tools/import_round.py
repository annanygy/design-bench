"""One-way, pinned import of the private headphone pilot. No network or project imports."""

import argparse
import csv
import hashlib
import io
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "web" / "exhibits"
PRIVATE = ROOT / "private" / "round.json"
# SHA-256 over the sorted source paths and individual hashes. In particular the
# original per-work acceptance reports do not cover the 150 screenshot files.
SNAPSHOT = "b53fb49439b70d0cd3bdaaa30bdeb8d686e9505735c1e7195c9e218311bce658"
# Pin the extracted fields independently of the evolving offline reviewer UI.
ROSTER = "ac7519d5f5743f972ac30fa6f568bfcb8721209f5703c889fb210146cdde1b84"


def require(condition, what):
    if not condition:
        raise ValueError(what)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def blind(content):
    # These exact tokens occur in implementation comments and one public JS
    # identifier. Retain original licenses, font metadata and signed images.
    return (content.replace(b"taste-skill", b"site")
            .replace(b"tasteBackgrounds", b"siteBackgrounds")
            .replace(b"layout-v4.md", b"layout.md")
            .replace(b"layout v4", b"layout"))


def build(source):
    hashes, output, registry = {}, {}, []

    def read(name):
        path = source / name
        require(path.resolve() == path and path.is_file(), f"Invalid source {name}")
        data = path.read_bytes()
        hashes[name] = sha(data)
        return data

    report = (source / "round4/index.html").read_text(encoding="utf-8")
    raw = json.JSONDecoder().raw_decode(report.split("const DATA=", 1)[1])[0]
    fields = ("path", "slot", "name", "parts", "score", "memo", "chapters")
    works = {k: {field: row[field] for field in fields} for k, row in raw.items()}
    require(sha(json.dumps(works, sort_keys=True).encode()) == ROSTER, "Roster has changed")
    order = json.loads(read("round4/evidence/order.json"))
    slots = json.loads(read("lab/audio/extended/order.json"))
    require(order == json.loads(read("lab/audio/order.json")) and works.keys() == order.keys(),
            "Inconsistent order")
    scores = csv.DictReader(io.StringIO(read("round4/evidence/ratings.csv").decode("utf-8-sig")))
    ratings = {row["样稿"]: row for row in scores}
    bridge = read("lab/audio/preview.js")

    for label, item in works.items():
        key, slot = item["path"], item["slot"]
        require(key == order[label] == slots[slot], f"Inconsistent page path for {label}")
        record = json.loads(read(f"round4/evidence/{label}.json"))
        files, sizes = record["files"], record["sizes"]
        require(len(sizes) == 9 and all(not r["errors"] for r in sizes.values()), label)
        require(len(item["chapters"]) == len(sizes["1280"]["chapters"]), label)
        rating = ratings[label]
        require(rating["技能"] == item["name"] and rating["初评"] == item["memo"]
                and int(rating["总分"]) == sum(item["parts"]) == item["score"], label)
        # ID depends on the original content, never on blind letters or rankings.
        uid = sha(json.dumps(files, sort_keys=True).encode())[:12]
        dest = OUT / uid
        registry.append({"id": uid, "baseline": item["name"].startswith("无技能"),
                         **{k: item[k] for k in ("chapters", "name", "parts", "score", "memo")}})
        for filename, expected in files.items():
            require(not Path(filename).is_absolute() and ".." not in Path(filename).parts, filename)
            data = read(f"round4/pages/{key}/{filename}")
            require(sha(data) == expected, f"File mismatch in {label}: {filename}")
            if Path(filename).suffix in {".js", ".css", ".html"}:
                data = blind(data)
            if filename == "index.html":
                # Match the preview. Browsers block autofocus in a sandboxed
                # frame. Native dialogs already focus their first close button.
                data = data.replace(b" autofocus", b"")
            output[dest / filename] = data

        page = read(f"round4/preview/{key}.html")
        base = f'<base href="../pages/{key}/index.html">'.encode()
        require(page.count(base) == 1 and bridge in page, f"Preview mismatch in {label}")
        output[dest / "preview.html"] = blind(page.replace(base, b""))
        for prefix, suffix in [("d", ""), ("m", "-phone")]:
            stem = f"round4/shots/{slot}{suffix}"
            for n in range(len(item["chapters"])):
                output[dest / f"{prefix}{n}.jpg"] = read(stem + (f"-{n}" if n else "") + ".jpg")
            output[dest / f"{prefix}-full.jpg"] = read(stem + "-full.jpg")

    manifest = "".join(f"{hashes[name]}  {name}\n" for name in sorted(hashes))
    require(sha(manifest.encode()) == SNAPSHOT, "Archive has changed. Review before importing.")
    require(len({r["id"] for r in registry}) == 11 and sum(r["baseline"] for r in registry) == 1,
            "Unexpected roster or ID collision")
    banned = [*order.values(), *(r["name"].split()[0] for r in registry),
              "taste", "Codex", "OpenClaw", "初评", "无技能", "评分", "技能", "V2.5.1",
              "/Users/", "/private/", ".agents/", ".codex/", "round4/", "lab/audio/"]
    tokens = tuple(term.lower().encode() for term in banned)
    for path, data in output.items():
        name = path.relative_to(OUT).as_posix().lower().encode()
        body = data.lower()  # Scan embedded plain-text metadata in binary assets too.
        require(not any(term in name or term in body for term in tokens),
                f"Identity or local path in {path.name}")
    registry.sort(key=lambda row: row["id"])
    output[PRIVATE] = (json.dumps(registry, indent=2, ensure_ascii=False) + "\n").encode()
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=ROOT.parent, help="Directory with lab and round4")
    parser.add_argument("--check", action="store_true", help="Check for changes without writing")
    args = parser.parse_args()
    output = build(args.source.resolve())
    # Fail closed before creating anything. Never overwrite earlier manual edits,
    # follow a symlink, or silently include extra files in the public tree.
    for path in (OUT, *output):
        require(path.resolve() == path, f"Non-canonical output {path}")
    for path in OUT.rglob("*"):
        require(not path.is_symlink() and (path.is_dir() or path in output), f"Unexpected {path}")
    for path, data in output.items():
        if path.exists() or args.check:
            require(path.is_file() and path.read_bytes() == data, f"Missing or changed {path}")
    if not args.check:
        for path, data in output.items():
            if not path.exists():
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open("xb") as f:
                    f.write(data)
                if path == PRIVATE:
                    path.chmod(0o600)
                require(path.read_bytes() == data, f"Write failed {path}")
    print(f"Verified 11 works, {len(output) - 1} public files, 1 private registry.")


if __name__ == "__main__":
    main()
