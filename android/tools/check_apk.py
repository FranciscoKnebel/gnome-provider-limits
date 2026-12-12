"""Verify a release download and optionally compare it with one USB installation."""

import argparse
import hashlib
import os
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

PACKAGE = "com.franciscoknebel.providerlimits"


@dataclass(frozen=True)
class Apk:
    version: str
    code: int
    min_sdk: int
    signer: str


def run(tool, *args):
    try:
        return subprocess.run(
            [tool, *args], check=True, capture_output=True, text=True, timeout=60
        ).stdout
    except (OSError, UnicodeError, subprocess.SubprocessError) as error:
        message = "Check the SDK tools and APK."
        if tool.name == "adb":
            message = "Connect one authorized USB device with Provider Limits installed."
        raise ValueError(f"{tool.name} failed. {message}") from error


def check_checksum(path):
    with path.with_name(path.name + ".sha256").open("rb") as stream:
        record = stream.read(1025)
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    expected = f"{digest}  {path.name}".encode()
    if record not in (expected, expected + b"\n", expected + b"\r\n"):
        raise ValueError("Expected one matching SHA-256 checksum for this APK filename.")


def read_apk(sdk, path, *, candidate):
    tools = sdk / "build-tools/36.0.0"
    report = run(tools / "apksigner", "verify", "--print-certs", path)
    signers = re.findall(
        r"^Signer #\d+ certificate SHA-256 digest: ([\da-fA-F]{64})$", report, re.M
    )
    if len(signers) != 1:
        raise ValueError("Expected one identifiable APK signer.")
    manifest = run(tools / "aapt2", "dump", "badging", path)
    package = re.search(
        r"^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'", manifest, re.M
    )
    minimum = re.search(r"^(?:minSdkVersion|sdkVersion):'([0-9]+)'", manifest, re.M)
    if not package or package[1] != PACKAGE or not minimum:
        raise ValueError("Expected a Provider Limits APK with a declared minimum Android version.")
    if candidate and "application-debuggable" in manifest.splitlines():
        raise ValueError("The candidate APK is debuggable.")
    return Apk(package[3], int(package[2]), int(minimum[1]), signers[0].lower())


def check_tag(apk, tag):
    match = re.fullmatch(
        r"android-v(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})", tag
    )
    if not match:
        raise ValueError("Expected an android-vMAJOR.MINOR.PATCH tag.")
    major, minor, patch = map(int, match.groups())
    expected = major * 1_000_000 + minor * 1000 + patch
    if (
        not 1 <= expected <= 2_100_000_000
        or apk.code != expected
        or apk.version != tag.removeprefix("android-v")
    ):
        raise ValueError(
            "The packaged version name or version code does not match the release tag."
        )


def check_upgrade(current, candidate, api):
    blockers = []
    if current.signer != candidate.signer:
        blockers.append("The signing certificates differ.")
    if current.code > candidate.code:
        blockers.append(
            f"Version code {candidate.code} is lower than installed code {current.code}."
        )
    if candidate.min_sdk > api:
        blockers.append(f"The APK requires API {candidate.min_sdk}, the device has API {api}.")
    if blockers:
        raise ValueError(" ".join(blockers) + " Keep the existing installation intact.")


def check_usb(sdk, candidate):
    adb = sdk / "platform-tools/adb"
    api = run(adb, "-d", "shell", "getprop", "ro.build.version.sdk").strip()
    locations = run(adb, "-d", "shell", "pm", "path", PACKAGE).splitlines()
    if (
        not re.fullmatch(r"[0-9]{1,3}", api)
        or len(locations) != 1
        or not locations[0].startswith("package:")
    ):
        raise ValueError("Expected one installed standalone APK and a known Android API level.")
    location = locations[0].removeprefix("package:")
    if (
        not re.fullmatch(r"/data/app/(?:[A-Za-z0-9_~=+.-]+/)+base\.apk", location)
        or ".." in Path(location).parts
    ):
        raise ValueError("Unexpected installed APK path.")
    with TemporaryDirectory() as directory:
        installed = Path(directory) / "base.apk"
        run(adb, "-d", "pull", location, installed)
        current = read_apk(sdk, installed, candidate=False)
    check_upgrade(current, candidate, int(api))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path, help="APK with a matching .apk.sha256 file")
    parser.add_argument("--tag", help="expected android-vMAJOR.MINOR.PATCH tag")
    parser.add_argument("--usb", action="store_true", help="compare with one authorized USB device")
    args = parser.parse_args()
    if not os.environ.get("ANDROID_HOME"):
        parser.error("Set ANDROID_HOME to the Android SDK directory.")
    sdk = Path(os.environ["ANDROID_HOME"])
    try:
        path = args.apk.resolve()
        check_checksum(path)
        candidate = read_apk(sdk, path, candidate=True)
        if args.tag is not None:
            check_tag(candidate, args.tag)
        if args.usb:
            check_usb(sdk, candidate)
    except OSError:
        parser.exit(1, "Cannot read the APK or its matching .sha256 file.\n")
    except ValueError as error:
        parser.exit(1, f"{error}\n")
    print(f"Checksum, signature and package verified for version code {candidate.code}.")
    if args.usb:
        print("The signer, version code and minimum SDK checks passed. No installation performed.")


if __name__ == "__main__":
    main()
