"""Build or check the source ZIPs used by the marketplace and application bundle."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
PLUGINS = {"prism": "Plugins/Prism", "custom-background": "Plugins/CustomBackground",
           "p-sign": "Resources/BundledPlugins/p-sign"}
EFFECTS = {"prism": "prismEffect", "custom-background": "customBackground", "p-sign": "pSign"}


def entries(plugin, directory):
    for path in sorted(directory.rglob("*")):
        relative = path.relative_to(directory)
        if any(part in {".git", "node_modules", ".DS_Store", "__pycache__"} for part in relative.parts):
            continue
        if path.is_file():
            name = str(relative) if plugin != "custom-background" else f"{plugin}/{relative}"
            yield name, path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--runtime-archives", type=Path)
    parser.add_argument("--esbuild", type=Path)
    args = parser.parse_args()
    if args.runtime_archives:
        if not args.esbuild:
            parser.error("--runtime-archives requires --esbuild")
        build_runtime_archives(args.runtime_archives, args.esbuild.resolve())
        return
    for plugin, directory in PLUGINS.items():
        files = dict(entries(plugin, ROOT / directory))
        dest = ROOT / "Resources/Marketplace" / f"{plugin}.zip"
        if args.check:
            with ZipFile(dest) as archive:
                if sorted(archive.namelist()) != sorted(files) or any(
                    archive.read(name) != path.read_bytes() for name, path in files.items()
                ):
                    raise SystemExit(f"{plugin}: source and ZIP differ")
        else:
            with TemporaryDirectory(dir=dest.parent) as tmp:
                staged = Path(tmp) / dest.name
                with ZipFile(staged, "w") as archive:
                    for name, path in files.items():
                        info = ZipInfo(name)
                        info.external_attr = 0o100644 << 16
                        archive.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED)
                staged.replace(dest)


def build_runtime_archives(directory, esbuild):
    directory.mkdir(parents=True, exist_ok=True)
    history = ROOT / "Resources/PluginBootstrapPins.json"
    pins = json.loads(history.read_text()) if history.exists() else {}
    for plugin, effect in EFFECTS.items():
        entry = (f'import {{ {effect} }} from "./built-in-entry.js";\n'
                 f'globalThis.__PACKPIER__.setRenderer("{plugin}", {effect});\n')
        renderer = subprocess.run([esbuild, "--bundle", "--format=iife", "--loader:.css=text",
                                   "--sourcefile=plugin.js", "--minify-whitespace", "--legal-comments=none"],
                                  cwd=ROOT / "Loader/Renderer", input=entry.encode(),
                                  stdout=subprocess.PIPE, check=True).stdout
        archive = directory / (plugin + ".zip")
        # Keep a root manifest across all runtime archives, including the background plugin.
        with ZipFile(archive, "w", compression=ZIP_DEFLATED) as dest:
            with ZipFile(ROOT / "Resources/Marketplace" / archive.name) as source:
                for name in source.namelist():
                    relative = name.removeprefix("custom-background/") if plugin == "custom-background" else name
                    dest.writestr(ZipInfo(relative), source.read(name), compress_type=ZIP_DEFLATED)
            dest.writestr(ZipInfo("renderer.bundle.js"), renderer, compress_type=ZIP_DEFLATED)
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        pins[plugin] = sorted(set(pins.get(plugin, []) + [digest]))
    (directory / "bootstrap-pins.json").write_text(json.dumps(pins, sort_keys=True, indent=2) + "\n")


if __name__ == "__main__":
    main()
