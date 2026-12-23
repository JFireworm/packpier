"""Check shipped resources, supported actions, and update configuration before packaging."""
import base64
import json
from pathlib import Path
import plistlib
import re
from urllib.parse import unquote

root = Path(__file__).resolve().parents[1]
repo = "https://github.com/JFireworm/packpier"
catalog = json.loads((root / "Resources/Marketplace/catalog.json").read_text())
assert len({entry["id"] for entry in catalog}) == len(catalog)
assert {e["id"] for e in catalog} == {"prism", "p-sign", "custom-background"}
assert all(e["app"] == "codex" for e in catalog)
for entry in catalog:
    link = entry["source"]
    assert link.startswith(repo + "/tree/main/"), link
    source = root / unquote(link.split("/tree/main/", 1)[1])
    assert source.is_dir(), source
    if entry["app"] == "codex":
        manifest = json.loads((source / "package.json").read_text())
        assert (manifest["name"], manifest["version"], manifest["homepage"]) == (
            entry["id"], entry["version"], link
        )
    assert set(entry["name"]) == set(entry["summary"]) == {"en", "ja", "ko", "zh-Hans"}
skill = (root / "Resources/Skills/packpier-plugin-author/SKILL.md").read_text()
assert "tweaks" not in skill.lower() and repo in skill
assert all(url.rstrip(").") == repo or url.startswith(repo + "/")
           for url in re.findall(r"https://github.com/[^\s)]+", skill))
info = plistlib.loads((root / "Info.plist").read_bytes())
assert info["SUFeedURL"] == repo + "/releases/download/app-updates-v2/appcast.xml"
assert info["PackpierPluginFeedURL"] == repo + "/releases/download/plugin-feed/plugins.json"
assert len(base64.b64decode(info["SUPublicEDKey"], validate=True)) == 32
assert info["PackpierPluginPublicKey"] == info["SUPublicEDKey"]
assert info["SURequireSignedFeed"] and info["SUVerifyUpdateBeforeExtraction"]
assert info["SUAllowsPackageUpdates"] is False  # Packpier distributes application ZIPs only.
# UI commands gated on individual package capabilities are never advertised by this runtime.
loader = (root / "Loader/main.swift").read_text()
cases = set(re.findall(r'"(\w+)"', "\n".join(re.findall(r'^    case (.*?):', loader, re.M))))
manager = "\n".join(p.read_text() for p in (root / "Sources").glob("*.swift"))
calls = set(re.findall(r'(?:send|rpc)\("(\w+)"', manager))
assert not calls - cases - {"buildPackage"}, calls - cases
print("PASS project links, Skill, signed update feed, marketplace metadata and loader command contract")

sources = {
    "renderer": ("Loader/Renderer/host.js", r'const VERSION = "([^"]+)"'),
    "native host": ("Loader/WindowHost.swift", r'let bundleVersion = "([^"]+)"'),
}
versions = {}
for name, (source, pattern) in sources.items():
    match = re.search(pattern, (root / source).read_text())
    assert match, f"Missing protocol version in {source}"
    versions[name] = match[1]
assert len(set(versions.values())) == 1, f"Host and renderer protocol versions differ: {versions}"
