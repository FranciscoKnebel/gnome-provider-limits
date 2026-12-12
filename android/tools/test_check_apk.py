import hashlib
import os
import secrets
import subprocess
import sys
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import check_apk as check


RELEASE = check.Apk("0.1.0", 1000, 26, "a" * 64)


class VerificationTest(unittest.TestCase):
    def test_release_tag_requires_matching_name_and_bounded_code(self):
        check.check_tag(RELEASE, "android-v0.1.0")
        check.check_tag(
            replace(RELEASE, version="2100.0.0", code=2_100_000_000), "android-v2100.0.0"
        )
        for tag in ["v0.1.0", "android-v0.01.0", "android-v0.1.0-beta", "android-v1.1000.0"]:
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                check.check_tag(RELEASE, tag)
        for version, code in [("0.0.0", 0), ("2100.0.1", 2_100_000_001), ("0.1.0", 1)]:
            with self.subTest(version=version), self.assertRaises(ValueError):
                check.check_tag(replace(RELEASE, version=version, code=code), "android-v" + version)
        with self.assertRaises(ValueError):
            check.check_tag(replace(RELEASE, version="0.1.1"), "android-v0.1.0")

    def test_checksum_cannot_select_another_file_or_include_an_extra_record(self):
        with TemporaryDirectory() as folder:
            apk = Path(folder) / "candidate.apk"
            apk.write_bytes(b"example")
            record = hashlib.sha256(b"example").hexdigest() + "  candidate.apk"
            checksum = Path(str(apk) + ".sha256")
            checksum.write_text(record + "\n")
            check.check_checksum(apk)
            for bad in [record + "\n" + record, record.replace("candidate", "other"), "", "0" * 64]:
                checksum.write_text(bad)
                with self.assertRaises(ValueError):
                    check.check_checksum(apk)
            checksum.write_text(record)
            apk.write_bytes(b"changed")
            with self.assertRaises(ValueError):
                check.check_checksum(apk)

    def test_reject_unexpected_package_debug_mode_and_ambiguous_signers(self):
        signer = f"Signer #1 certificate SHA-256 digest: {RELEASE.signer}\n"
        package = f"package: name='{check.PACKAGE}' versionCode='1000' versionName='0.1.0'\nminSdkVersion:'26'\n"
        for certs, manifest in [
            (signer, package.replace(check.PACKAGE, "other")),
            (signer, package + "application-debuggable\n"),
            (signer, ""),
            ("", package),
            (signer * 2, package),
        ]:
            with (
                patch.object(check, "run", side_effect=[certs, manifest]),
                self.assertRaises(ValueError),
            ):
                check.read_apk(Path("."), Path("fixture.apk"), candidate=True)

    def test_upgrade_checks_signer_code_and_platform_independently(self):
        check.check_upgrade(RELEASE, RELEASE, 26)
        check.check_upgrade(RELEASE, replace(RELEASE, code=1001), 36)
        for candidate in [
            replace(RELEASE, code=1),
            replace(RELEASE, signer="b" * 64),
            replace(RELEASE, min_sdk=32),
        ]:
            with self.assertRaises(ValueError):
                check.check_upgrade(RELEASE, candidate, 31)
        with self.assertRaisesRegex(ValueError, "certificates differ.*lower than installed"):
            check.check_upgrade(RELEASE, replace(RELEASE, signer="b" * 64, code=1), 31)

    def test_usb_only_reads_platform_package_and_a_temporary_apk(self):
        with patch.object(
            check, "run", side_effect=["31", "package:/data/app/test/base.apk\n", ""]
        ) as run:
            with patch.object(check, "read_apk", return_value=RELEASE):
                check.check_usb(Path("."), RELEASE)
            calls = [call.args[1:] for call in run.call_args_list]
            self.assertEqual(calls[0], ("-d", "shell", "getprop", "ro.build.version.sdk"))
            self.assertEqual(calls[1], ("-d", "shell", "pm", "path", check.PACKAGE))
            self.assertEqual(calls[2][:-1], ("-d", "pull", "/data/app/test/base.apk"))
            self.assertFalse(calls[2][-1].parent.exists())
            self.assertEqual(len(calls), 3)
        for paths in [
            "",
            "package:/data/app/a/base.apk\npackage:/data/app/a/split.apk",
            "/tmp/base.apk",
            "package:/data/app/../base.apk",
            "/data/app/a/base.apk",
        ]:
            with (
                patch.object(check, "run", side_effect=["31", paths]),
                self.assertRaises(ValueError),
            ):
                check.check_usb(Path("."), RELEASE)

    def test_sdk_failures_do_not_echo_device_output(self):
        failure = subprocess.CalledProcessError(1, ["adb"], stderr="private device data")
        with patch("subprocess.run", side_effect=failure), self.assertRaises(ValueError) as result:
            check.run(Path("adb"), "-d")
        self.assertNotIn("private", str(result.exception))


@unittest.skipUnless(os.environ.get("TEST_RELEASE_APK"), "Requires the Android CI release fixture")
class PackagedReleaseTest(unittest.TestCase):
    def test_signed_artifact_with_disposable_keys(self):
        sdk = Path(os.environ["ANDROID_HOME"])
        original = Path(os.environ["TEST_RELEASE_APK"]).resolve()
        with TemporaryDirectory() as folder:
            signed = Path(folder) / "candidate.apk"
            key = Path(folder) / "test.p12"
            env = dict(os.environ, TRIAL_PASSWORD=secrets.token_hex(24))
            candidates = []
            for alias in ["first", "second"]:
                subprocess.run(
                    [
                        "keytool",
                        "-genkeypair",
                        "-keystore",
                        key,
                        "-alias",
                        alias,
                        "-keyalg",
                        "RSA",
                        "-storepass:env",
                        "TRIAL_PASSWORD",
                        "-keypass:env",
                        "TRIAL_PASSWORD",
                        "-validity",
                        "2",
                        "-dname",
                        "CN=Local test",
                    ],
                    check=True,
                    env=env,
                )
                subprocess.run(
                    [
                        sdk / "build-tools/36.0.0/apksigner",
                        "sign",
                        "--ks",
                        key,
                        "--ks-key-alias",
                        alias,
                        "--ks-pass",
                        "env:TRIAL_PASSWORD",
                        "--out",
                        signed,
                        original,
                    ],
                    check=True,
                    env=env,
                )
                with signed.open("rb") as stream:
                    digest = hashlib.file_digest(stream, "sha256").hexdigest()
                Path(str(signed) + ".sha256").write_text(f"{digest}  {signed.name}\n")
                check.check_checksum(signed)
                apk = check.read_apk(sdk, signed, candidate=True)
                check.check_tag(apk, "android-v0.1.0")
                command = [sys.executable, "-B", check.__file__, signed, "--tag"]
                subprocess.run([*command, "android-v0.1.0"], check=True, capture_output=True)
                wrong_tag = subprocess.run(
                    [*command, "android-v0.1.1"], capture_output=True, text=True
                )
                self.assertEqual(wrong_tag.returncode, 1)
                self.assertIn("does not match", wrong_tag.stderr)
                candidates.append(apk)
            with self.assertRaisesRegex(ValueError, "certificates differ"):
                check.check_upgrade(candidates[0], candidates[1], 31)
            with self.assertRaisesRegex(ValueError, "apksigner"):
                check.read_apk(sdk, original, candidate=True)


if __name__ == "__main__":
    unittest.main()
