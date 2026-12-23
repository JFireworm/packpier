"""Exercise offline export, signed independent updates, and the local review app."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import plistlib
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "build/Packpier.app"
IDS = ["p-sign", "prism", "custom-background"]
PREFIX = "https://github.com/JFireworm/packpier/releases/download/plugin-feed/"


def package_version(path):
    with ZipFile(path) as archive:
        assert "renderer.bundle.js" in archive.namelist()
        return json.loads(archive.read("package.json"))["version"]


def newer_archive(original, path, version):
    with ZipFile(original) as source, ZipFile(path, "w", compression=ZIP_DEFLATED) as target:
        for name in source.namelist():
            data = source.read(name)
            if name == "package.json":
                manifest = json.loads(data)
                manifest["version"] = version
                data = json.dumps(manifest).encode()
            target.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    return path


def entry(plugin, path, version, host="0.1.33"):
    return {
        "id": plugin, "version": version, "minHostVersion": host, "rendererAPI": 1,
        "url": PREFIX + path.name, "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "notes": {"zh-Hans": "本地试用更新，用于验证单插件下载和安装。", "en": "Local plugin-update fixture."},
    }


def make_feed(runtime, fixture):
    fixture.mkdir()
    feeds = {key: fixture / key for key in ("plugins.json", "wrong-digest.json")}
    def candidate(plugin):
        original = runtime / f"{plugin}.zip"
        series, patch = package_version(original).rsplit(".", 1)
        version = f"{series}.{int(patch) + 1}"
        return newer_archive(original, fixture / f"{plugin}-{version}.zip", version)

    prism = candidate("prism")
    background = candidate("custom-background")
    entries = [entry("prism", prism, package_version(prism)),
               entry("custom-background", background, package_version(background), "0.1.99")]
    feeds["plugins.json"].write_text(json.dumps({"schema": 1, "plugins": entries}))
    wrong = dict(entries[0], sha256="f" * 64)
    feeds["wrong-digest.json"].write_text(json.dumps({"schema": 1, "plugins": [wrong]}))
    command = ["xcrun", "swift", "-module-cache-path", ROOT / "build/ModuleCache",
               ROOT / "Tests/SignPluginFeed.swift", *feeds.values()]
    key = subprocess.check_output(command, text=True, timeout=60).strip()
    assert len(base64.b64decode(key, validate=True)) == 32
    for file in feeds.values():
        file.with_suffix(file.suffix + ".signed").replace(file)
    return key, prism, background


def install_fixture(app, fixture):
    contents = app / "Contents"
    runtime = contents / "Resources/Marketplace/Runtime"
    key, prism, background = make_feed(runtime, fixture)
    plist = contents / "Info.plist"
    config = plistlib.loads(plist.read_bytes())
    config["PackpierPluginPublicKey"] = key
    plist.write_bytes(plistlib.dumps(config))
    return runtime, prism, background


def library_session(contents, store, *operations):
    loader = contents / "Helpers/packpier-codex-loader"
    init = {"libraryDirectory": str(store), "skipWindowHost": True,
            "bundledPackagesDirectory": str(contents / "Resources/BundledPlugins")}
    requests = [("initialize", init), *operations]
    stream = "".join(json.dumps({"id": i, "method": method, "params": params}) + "\n"
                     for i, (method, params) in enumerate(requests))
    output = subprocess.run([loader], input=stream, text=True, capture_output=True, timeout=30, check=True)
    replies = [msg for line in output.stdout.splitlines() if "id" in (msg := json.loads(line))]
    assert [reply["id"] for reply in replies] == list(range(len(requests))), output.stderr
    assert "result" in replies[0], replies[0]
    return replies


def get_versions(reply):
    return {row["id"]: row["manifest"]["version"] for row in reply["result"]["packages"]}


def test(private):
    contents = private / "Packpier.app/Contents"
    contents.mkdir(parents=True)
    shutil.copytree(APP / "Contents/Resources", contents / "Resources")
    shutil.copytree(APP / "Contents/Helpers", contents / "Helpers")
    shutil.copy2(APP / "Contents/Info.plist", contents)
    fixture = private / "fixture"
    runtime, prism, background = install_fixture(contents.parent, fixture)
    store = private / "library"
    initial, *_ = library_session(contents, store, ("setPackageEnabled", {"packageID": "prism", "enabled": False}),
                                  ("setPackageOrder", {"packageIDs": ["custom-background", "prism", "p-sign"]}))
    assert all(row["availableActions"]["export"] for row in initial["result"]["packages"])
    order = ["custom-background", "prism", "p-sign"]
    files = [store / name for name in ("package-settings.json", "app-state.json")]
    for relative in ("node-data/fixture/preferences.json", "node-data/fixture/background-favorites.json"):
        file = store / relative
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text('{"preserve":true}')
        files.append(file)
    originals = {file: file.read_bytes() for file in files}

    def export(plugin, version):
        return ("exportPackage", {"packageID": plugin, "destinationPath": str(private / f"{plugin}-{version}.zip")})

    def update(plugin, archive, feed="plugins.json"):
        return ("updateBuiltInPackage", {
            "packageID": plugin, "sourcePath": str(archive),
            "signedFeed": base64.b64encode((fixture / feed).read_bytes()).decode(),
        })

    versions = get_versions(initial)
    _, *exports = library_session(contents, store, *(export(plugin, versions[plugin]) for plugin in IDS))
    assert all("result" in reply for reply in exports)
    for plugin in IDS:
        exported = private / f"{plugin}-{versions[plugin]}.zip"
        assert exported.read_bytes() == (runtime / (plugin + ".zip")).read_bytes()
        assert package_version(exported) == versions[plugin]
    forged = fixture / "forged.json"
    fake = json.loads((fixture / "plugins.json").read_bytes())
    fake["signature"] = base64.b64encode(bytes(64)).decode()
    forged.write_text(json.dumps(fake))
    _, invalid_signature, invalid_hash, incompatible, installed, older, exported = library_session(
        contents, store, update("prism", prism, forged.name), update("prism", prism, "wrong-digest.json"),
        update("custom-background", background), update("prism", prism), update("prism", prism), export("prism", package_version(prism)))
    assert all("error" in reply for reply in (invalid_signature, invalid_hash, incompatible, older))
    assert "result" in installed, installed.get("error")
    assert get_versions(installed) == {**versions, "prism": package_version(prism)}
    assert list(get_versions(installed)) == order
    assert installed["result"]["disabledPackageIDs"] == ["prism"]
    assert (private / prism.name).read_bytes() == prism.read_bytes()
    assert get_versions(exported) == get_versions(library_session(contents, store)[0])
    assert all(file.read_bytes() == original for file, original in originals.items())

    # A newer host shipping a different bootstrap must retain a pinned installed version.
    previous = (runtime / "p-sign.zip").read_bytes()
    copy = newer_archive(runtime / "p-sign.zip", private / "new-seed.zip", "1.3.99")
    shutil.copyfile(copy, runtime / "p-sign.zip")
    pins_path = runtime / "bootstrap-pins.json"
    pins = json.loads(pins_path.read_bytes())
    pins["p-sign"].append(hashlib.sha256(copy.read_bytes()).hexdigest())
    pins_path.write_text(json.dumps(pins))
    resumed, _ = library_session(contents, store, export("p-sign", versions["p-sign"]))
    assert get_versions(resumed) == get_versions(exported)
    assert (private / f"p-sign-{versions['p-sign']}.zip").read_bytes() == previous

    # Authenticated packages are re-verified when reopening the store.
    receipt = store / "BuiltInUpdates/prism.json"
    damaged = json.loads(receipt.read_bytes())
    damaged["current"]["archive"] = base64.b64encode(b"tampered").decode()
    receipt.write_text(json.dumps(damaged))
    assert get_versions(library_session(contents, store)[0]) == versions
    print("PASS all three offline ZIP exports, authenticated Prism-only update, rejection, persistence, app/plug-in separation")


def preview(destination):
    if destination.exists():
        raise SystemExit("Choose a new output path for the preview app")
    with TemporaryDirectory(dir=destination.parent) as work:
        app = Path(work) / destination.name
        subprocess.run(["ditto", APP, app], check=True)
        contents = app / "Contents"
        fixture = contents / "Resources/PluginUpdatePreview"
        install_fixture(app, fixture)
        plist = contents / "Info.plist"
        config = plistlib.loads(plist.read_bytes())
        config["PackpierPluginUpdatePreview"] = True
        config["CFBundleIdentifier"] = "local.packpier.plugin-update-preview"
        config["CFBundleName"] = config["CFBundleDisplayName"] = "Packpier Plugin Update Preview"
        config.pop("SUFeedURL", None)
        plist.write_bytes(plistlib.dumps(config))
        subprocess.run(["codesign", "--force", "--sign", "-", app], check=True)
        subprocess.run(["codesign", "--verify", "--deep", "--strict", app], check=True)
        app.rename(destination)
    print(destination)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--preview", type=Path)
    args = parser.parse_args()
    if args.preview:
        preview(args.preview.resolve())
    else:
        with TemporaryDirectory(prefix="packpier-plugin-updates-") as folder:
            test(Path(folder))
