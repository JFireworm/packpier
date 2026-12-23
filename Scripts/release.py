"""Prepare Packpier software updates or sign an independent plugin manifest."""
import argparse
import os
from pathlib import Path
import plistlib
import shlex
import subprocess
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
SPARKLE = "{http://www.andymatuschak.org/xml-namespaces/sparkle}"
REPO = "https://github.com/JFireworm/packpier"
CHANNEL = "app-updates-v2"
ACCOUNT = "JMWFireworm.packpier"
SPARKLE_VERSION = (ROOT / "Scripts/sparkle.version").read_text().strip()
SPARKLE_BIN = ROOT / f"build/Dependencies/Sparkle-{SPARKLE_VERSION}/bin"


def check_signer():
    if os.environ.get("PACKPIER_SIGNING_ACCOUNT", ACCOUNT) != ACCOUNT:
        raise SystemExit(f"Packpier requires the signing account {ACCOUNT}.")
    login = Path.home() / "Library/Keychains/login.keychain-db"
    security = "/usr/bin/security"
    for command in ("default-keychain", "list-keychains"):
        output = subprocess.check_output([security, command, "-d", "user"], text=True)
        paths = shlex.split(output)
        if not paths or Path(paths[0]).resolve() != login.resolve():
            raise SystemExit("The current login keychain must be the default and first in the user search list.")
    # Query only the item's metadata. Sparkle reads the private key for signing.
    item = subprocess.run([security, "find-generic-password", "-s", "https://sparkle-project.org",
                           "-a", ACCOUNT, login], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
    if item.returncode:
        raise SystemExit(f"Signing account {ACCOUNT} unavailable in the current login keychain.")


def sign_plugin_payload(payload):
    with payload.open("rb") as stream:
        if stream.readline(64) != b"Packpier built-in plugin feed v1\n":
            raise SystemExit("Missing plugin manifest signing prefix.")
    public_key = plistlib.loads((ROOT / "Info.plist").read_bytes())["PackpierPluginPublicKey"]
    signature = subprocess.check_output([SPARKLE_BIN / "sign_update", "--account", ACCOUNT,
                                         "-p", payload], text=True).strip()
    subprocess.run(["xcrun", "swift", ROOT / "Scripts/verify-update.swift", public_key, signature, payload],
                   check=True, stdout=subprocess.DEVNULL)
    print(signature)


def build_release():
    app = ROOT / "build/Packpier.app"
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    version = info["CFBundleShortVersionString"]
    if info["SUFeedURL"] != f"{REPO}/releases/download/{CHANNEL}/appcast.xml":
        raise SystemExit("Unexpected release feed")
    subprocess.run(["/usr/bin/codesign", "--verify", "--deep", "--strict", app], check=True)
    subprocess.run([ROOT / "Scripts/build-dmg.sh"], check=True)
    prefix = f"{REPO}/releases/download/v{version}/"
    with TemporaryDirectory(dir=ROOT / "build") as tmp:
        archive = Path(tmp) / f"Packpier-{version}-macOS.zip"
        xml = Path(tmp) / "appcast.xml"
        subprocess.run(["/usr/bin/ditto", "-c", "-k", "--keepParent", app, archive], check=True)
        subprocess.run([SPARKLE_BIN / "generate_appcast", "--account", ACCOUNT,
                        "--download-url-prefix", prefix, "--maximum-deltas", "0", "-o", xml, tmp], check=True)
        item = ET.parse(xml).find("./channel/item")
        if item is None or item.findtext(SPARKLE + "version") != info["CFBundleVersion"]:
            raise SystemExit("Generated feed missing the current build")
        enclosure = item.find("enclosure")
        if enclosure is None or enclosure.get("url") != prefix + archive.name or int(enclosure.get("length", "0")) != archive.stat().st_size:
            raise SystemExit("Generated feed does not match the release archive")
        subprocess.run(["xcrun", "swift", ROOT / "Scripts/verify-update.swift", info["SUPublicEDKey"],
                        enclosure.attrib[SPARKLE + "edSignature"], archive], check=True)
        subprocess.run([SPARKLE_BIN / "sign_update", "--account", ACCOUNT, "--verify", xml], check=True)
        channel_dir = ROOT / "build" / CHANNEL
        channel_dir.mkdir(exist_ok=True)
        for artifact, directory in ((archive, ROOT / "build"), (xml, channel_dir)):
            artifact.replace(directory / artifact.name)
            print(directory / artifact.name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sign-plugin-payload", type=Path,
                        help="sign a prefixed plugin manifest and print the verified Base64 signature")
    args = parser.parse_args()
    check_signer()
    if args.sign_plugin_payload:
        sign_plugin_payload(args.sign_plugin_payload)
    else:
        build_release()


if __name__ == "__main__":
    main()
