"""Check generated ZIP/dist equality and copied source assets after pack.js."""

import hashlib
import json
from pathlib import Path
from zipfile import ZipFile


def verify(root):
    dist = root / "dist"
    expected = {
        path.relative_to(dist).as_posix(): path
        for path in dist.rglob("*")
        if path.is_file()
        and not any(part.startswith(".") for part in path.relative_to(dist).parts)
        and path.relative_to(dist).parts[0] != "_metadata"
    }
    with ZipFile(root / "powerfulpixivdownloader.zip") as archive:
        names = [entry.filename for entry in archive.infolist() if not entry.is_dir()]
        assert len(names) == len(set(names)), "duplicate ZIP member"
        assert set(names) == set(expected), "ZIP/dist membership differs"
        for name, path in expected.items():
            assert archive.read(name) == path.read_bytes(), f"ZIP/dist differs: {name}"

    sources = list((root / "src/static").rglob("*"))
    for source in sources:
        if source.is_file() and source.suffix != ".svg":
            target = dist / source.relative_to(root / "src/static")
            assert target.read_bytes() == source.read_bytes(), "static asset differs"
    for name in ("manifest.json", "declarative_net_request_rules.json"):
        assert (dist / name).read_bytes() == (root / "src" / name).read_bytes(), name
    for source in (root / "src/_locales").rglob("*"):
        if source.is_file():
            target = dist / source.relative_to(root / "src")
            assert target.read_bytes() == source.read_bytes(), "locale differs"

    bundles = (
        "js/content.js", "js/background.js", "js/injectScript.js",
        "lib/whammy.worker.js", "lib/ppd-webp.js", "lib/ppd-webp.worker.js",
    )
    print(json.dumps({
        "files": len(expected),
        "sha256": {name: hashlib.sha256((dist / name).read_bytes()).hexdigest()
                   for name in bundles},
        "package_parity": True,
        "source_asset_parity": True,
    }, indent=2))


if __name__ == "__main__":
    verify(Path(__file__).resolve().parents[1])
