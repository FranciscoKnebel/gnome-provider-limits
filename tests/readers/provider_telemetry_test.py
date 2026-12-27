"""Offline tests for the user-run collector. No Provider access."""

import base64
import importlib.util
import io
import json
import os
import stat
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "tests/fixtures/telemetry"
spec = importlib.util.spec_from_file_location("collector", ROOT / "src/provider-telemetry.py")
collector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(collector)


class CollectorTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.state = self.home / "gnome-provider-limits"
        env = patch.dict(
            os.environ,
            {
                "PATH": os.environ["PATH"],
                "XDG_RUNTIME_DIR": str(self.home),
            },
            clear=True,
        )
        env.start()
        self.addCleanup(env.stop)
        stdin = patch.object(collector.select, "select", return_value=([], [], []))
        self.stdin = stdin.start()
        self.addCleanup(stdin.stop)
        http = patch.object(collector.http.client, "HTTPSConnection")
        self.https = http.start()
        self.addCleanup(http.stop)
        self.client = self.https.return_value
        self.response = self.client.getresponse.return_value
        self.response.status = 200
        self.response.read.return_value = (FIXTURES / "team.json").read_bytes()

    def invoke(self, *args):
        with patch("sys.argv", ["collector", *map(str, args)]):
            collector.main()

    def reading(self, provider, mode):
        path = self.state / f"{provider}-{mode}.json"
        self.assertEqual(stat.S_IMODE(self.state.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        raw = path.read_text()
        for marker in ("private", "@example.invalid", "synthetic"):
            self.assertNotIn(marker, raw)
        data = json.loads(raw)
        self.assertEqual(data.pop("provider"), provider)
        self.assertEqual(data.pop("source"), mode)
        self.assertGreater(data.pop("recordedAt"), 0)
        return data

    def test_sdk_reads_only_selected_agent_through_user_project(self):
        sdk = self.home / "node_modules/@cursor/sdk"
        sdk.mkdir(parents=True)
        (sdk / "package.json").write_text('{"type":"module","exports":"./index.js"}')
        (sdk / "index.js").write_text(
            """
            export class Agent {
              static async getUsage(id, opts) {
                if (id !== 'private' || opts.apiKey !== 'synthetic' ||
                    process.env.PROVIDER_LIMITS_ADMIN_KEY) throw Error("wrong parameters");
                return """
            + (FIXTURES / "agent.json").read_text()
            + """
              }
            }
        """
        )
        os.environ.update(
            PROVIDER_LIMITS_AGENT_ID="private",
            PROVIDER_LIMITS_SDK_KEY="synthetic",
            PROVIDER_LIMITS_ADMIN_KEY="unused",
        )
        for provider in ("grok", "cursor"):
            self.invoke(provider, "sdk", "--project", self.home)
            self.assertEqual(
                self.reading(provider, "sdk"), {"totalTokens": 8301, "reportedCost": 0.125}
            )
        self.https.assert_not_called()
        os.environ["PROVIDER_LIMITS_AGENT_ID"] = "denied"
        with self.assertRaisesRegex(collector.Unavailable, "SDK usage unavailable"):
            self.invoke("grok", "sdk", "--project", self.home)
        self.assertFalse((self.state / "grok-sdk.json").exists())

    def test_disabling_during_startup_prevents_access(self):
        self.stdin.return_value = ([0], [], [])
        self.invoke("--managed", "grok", "enterprise")
        self.https.assert_not_called()

    def test_managed_enterprise_reads_the_supplied_profile_each_time_and_uses_only_the_pipe(self):
        os.environ.update(CREDENTIALS_DIRECTORY=str(self.home), PROVIDER_LIMITS_ADMIN_KEY="unused")
        config = self.home / "member.cred"
        config.write_text(
            json.dumps(
                {
                    "provider": "cursor",
                    "source": "enterprise",
                    "PROVIDER_LIMITS_ADMIN_KEY": "synthetic",
                    "PROVIDER_LIMITS_MEMBER_EMAIL": "member@example.invalid",
                }
            )
        )
        output = io.StringIO()
        with (
            patch.object(collector.threading, "Thread"),
            patch.object(collector.time, "sleep", side_effect=lambda _: config.unlink()),
            redirect_stdout(output),
            self.assertRaises(FileNotFoundError),
        ):
            self.invoke("--managed", "--credential", config.name, "cursor", "enterprise")
        raw = output.getvalue()
        reading = json.loads(raw)
        self.assertEqual(reading["provider"], "cursor")
        self.assertEqual(reading["source"], "enterprise")
        self.assertEqual(reading["includedPercentUsed"], 62.5)
        self.assertFalse(self.state.exists())
        self.assertNotIn("member", raw)
        self.assertNotIn("synthetic", raw)
        self.client.request.assert_called_once()
        self.assertEqual(
            self.client.request.call_args.args[3]["Authorization"],
            "Basic " + base64.b64encode(b"synthetic:").decode(),
        )

    def test_managed_rejections_emit_only_fixed_status_codes(self):
        os.environ["CREDENTIALS_DIRECTORY"] = str(self.home)
        config = self.home / "member.cred"
        config.write_text(
            json.dumps(
                {
                    "provider": "cursor",
                    "source": "enterprise",
                    "PROVIDER_LIMITS_ADMIN_KEY": "synthetic",
                    "PROVIDER_LIMITS_MEMBER_EMAIL": "member@example.invalid",
                }
            )
        )
        for code in (401, 403, 429, 500):
            self.response.status = code
            self.client.request.reset_mock()
            output = io.StringIO()
            with (
                patch.object(collector.threading, "Thread"),
                redirect_stdout(output),
                self.assertRaises(collector.Unavailable),
            ):
                self.invoke("--managed", "--credential", config.name, "cursor", "enterprise")
            self.assertEqual(output.getvalue(), "" if code == 500 else f"{code}\n")
            self.client.request.assert_called_once()
        self.response.read.assert_not_called()

    def test_managed_collection_never_uses_the_cli_environment_or_another_profile(self):
        os.environ.update(
            CREDENTIALS_DIRECTORY=str(self.home),
            PROVIDER_LIMITS_ADMIN_KEY="unused",
            PROVIDER_LIMITS_MEMBER_EMAIL="member@example.invalid",
        )
        config = self.home / "wrong.cred"
        with patch.object(collector.threading, "Thread"):
            for provider, source in [
                ("cursor", "sdk"),
                ("grok", "enterprise"),
                ("cursor", "enterprise"),
            ]:
                config.write_text(json.dumps({"provider": provider, "source": source}))
                with self.assertRaises((ValueError, collector.Unavailable)):
                    self.invoke("--managed", "--credential", config.name, "cursor", "enterprise")
            with self.assertRaises(ValueError):
                self.invoke("--managed", "--credential", "../wrong.cred", "cursor", "enterprise")
        self.https.assert_not_called()
        self.assertFalse(self.state.exists())

    def test_managed_export_waits_for_replacement_and_clears_deleted_data(self):
        path = self.home / "file.csv"

        def replace(interval):
            self.assertEqual(interval, 10)
            if path.exists():
                path.unlink()
            else:
                path.write_text("Total Tokens,Cost\n100,0.32")

        output = io.StringIO()
        with (
            patch.object(collector.threading, "Thread"),
            patch.object(collector.time, "sleep") as sleep,
            redirect_stdout(output),
            self.assertRaises(KeyboardInterrupt),
        ):
            calls = 0

            def change(interval):
                nonlocal calls
                calls += 1
                if calls == 4:
                    raise KeyboardInterrupt
                if calls != 2:
                    replace(interval)

            sleep.side_effect = change
            self.invoke("--managed", "grok", "export", path)
        readings = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(len(readings), 3)
        self.assertIsNone(readings[0])
        self.assertEqual(readings[1]["totalTokens"], 100)
        self.assertIsNone(readings[2])
        self.assertFalse(self.state.exists())
        self.https.assert_not_called()

    def test_current_cycle_is_scoped_and_only_selected_numbers_leave_the_collector(self):
        os.environ.update(
            PROVIDER_LIMITS_ADMIN_KEY="synthetic",
            PROVIDER_LIMITS_MEMBER_EMAIL="member@example.invalid",
        )
        for provider in ("grok", "cursor"):
            self.invoke(provider, "enterprise")
            self.assertEqual(
                self.reading(provider, "enterprise"),
                {
                    "includedSpend": 8,
                    "onDemandSpend": 1.355,
                    "includedPercentUsed": 62.5,
                    "autoPercentUsed": 38,
                    "apiPercentUsed": 74,
                },
            )
        self.https.assert_called_with("api.cursor.com", timeout=20)
        method, path, body, headers = self.client.request.call_args.args
        self.assertEqual((method, path), ("POST", "/teams/spend"))
        self.assertEqual(
            json.loads(body), {"searchTerm": "member@example.invalid", "page": 1, "pageSize": 2}
        )
        self.assertEqual(
            headers["Authorization"], "Basic " + base64.b64encode(b"synthetic:").decode()
        )
        self.assertEqual(self.client.close.call_count, 2)

    def test_missing_keys_redirects_rejections_and_throttling_never_retry(self):
        with self.assertRaises(collector.Unavailable):
            self.invoke("grok", "enterprise")
        self.https.assert_not_called()
        os.environ.update(
            PROVIDER_LIMITS_ADMIN_KEY="synthetic",
            PROVIDER_LIMITS_MEMBER_EMAIL="member@example.invalid",
        )
        for code in [301, 307, 401, 403, 429, 500]:
            self.response.status = code
            self.client.request.reset_mock()
            with self.assertRaises(collector.Unavailable):
                self.invoke("--watch", "cursor", "enterprise")
            self.client.request.assert_called_once()
        self.response.read.assert_not_called()

    def test_no_guessing_member_limits_or_balances(self):
        row = {"email": "test@example.invalid", "overallSpendCents": 250, "totalPercentUsed": 70}
        email = row["email"]
        for payload in [
            {"teamMemberSpend": []},
            {"teamMemberSpend": [row, row]},
            {"teamMemberSpend": [row], "totalPages": 2},
            {"teamMemberSpend": [row], "totalMembers": 4},
            {"teamMemberSpend": [dict(row, email="other@example.invalid")]},
            {"teamMemberSpend": [{"email": email, "totalPercentUsed": 70}]},
        ]:
            with self.assertRaises(collector.Unavailable):
                collector.member_usage(payload, email)
        self.assertEqual(
            collector.member_usage({"teamMemberSpend": [row]}, email), {"overallSpend": 2.5}
        )

    def test_import_aggregates_and_preserves_original_time(self):
        for provider in ("grok", "cursor"):
            for filename, expected in [
                ("usage.csv", {"totalTokens": 3000, "reportedCost": 0.35}),
                ("agent.json", {"totalTokens": 8301, "reportedCost": 0.125}),
            ]:
                path = self.home / filename
                path.write_bytes((FIXTURES / filename).read_bytes())
                stamp = int(collector.time.time()) - 900
                os.utime(path, (stamp, stamp))
                self.invoke(provider, "export", path)
                self.assertEqual(self.reading(provider, "export"), expected)
                raw = json.loads((self.state / f"{provider}-export.json").read_text())
                self.assertEqual(raw["recordedAt"], stamp * 1000)
        self.https.assert_not_called()

    def test_watch_waits_for_a_file_replaces_instead_of_accumulating_and_forgets_deleted_files(
        self,
    ):
        path = self.home / "export.csv"
        output = self.state / "grok-export.json"
        iterations = []

        def tick(interval):
            self.assertEqual(interval, 10)
            iterations.append(
                json.loads(output.read_text())["totalTokens"] if output.exists() else None
            )
            if len(iterations) == 1:
                path.write_text("Total Tokens\n10\n")
            elif len(iterations) == 3:
                path.write_text("Total Tokens\n400\n")
            elif len(iterations) == 4:
                path.unlink()
            elif len(iterations) == 5:
                raise KeyboardInterrupt()

        with (
            patch.object(collector.time, "sleep", side_effect=tick),
            self.assertRaises(KeyboardInterrupt),
        ):
            self.invoke("--watch", "grok", "export", path)
        self.assertEqual(iterations, [None, 10, 10, 400, None])
        self.https.assert_not_called()

    def test_invalid_exports_and_unknown_costs(self):
        self.assertEqual(
            collector.csv_usage("Total Tokens,Cost\n8,Included\n9,$1.50\n"), {"totalTokens": 17}
        )
        self.assertEqual(
            collector.agent_usage({"usage": {"total_tokens": 0}, "cost": None}), {"totalTokens": 0}
        )
        for bad in [
            "Kind,Cost\nfoo,12",
            "Total Tokens\n",
            "Total Tokens\n-2",
            "Total Tokens,Cost\n1,NaN",
            "Total Tokens,Cost\n10",
            "Total Tokens,Total Tokens\n1,2",
        ]:
            with self.assertRaises(ValueError):
                collector.csv_usage(bad)
        for invalid in [-1, True, 1.5, 2**53]:
            with self.assertRaises(ValueError):
                collector.agent_usage({"usage": {"totalTokens": invalid}})
        path = self.home / "agent.json"
        path.symlink_to(FIXTURES / "agent.json")
        with self.assertRaises(ValueError):
            self.invoke("cursor", "export", path)
        path.unlink()
        path.write_bytes((FIXTURES / "agent.json").read_bytes())
        os.utime(path, (10, 10))
        with self.assertRaises(ValueError):
            self.invoke("cursor", "export", path)
        with path.open("wb") as file:
            file.truncate(collector.MAX_EXPORT_BYTES + 1)
        with self.assertRaises(ValueError):
            self.invoke("cursor", "export", path)

    def test_output_collision_does_not_remove_an_unrelated_export(self):
        self.state.mkdir()
        original = self.state / "grok-export.json"
        original.write_text('{"usage":42}')
        with self.assertRaises(collector.Unavailable):
            self.invoke("grok", "export", self.home / "absent.csv")
        self.assertEqual(original.read_text(), '{"usage":42}')

    def test_watch_uses_a_five_minute_interval(self):
        with (
            patch.object(collector, "sdk_usage", return_value={"totalTokens": 42}) as sdk,
            patch.object(collector.time, "sleep", side_effect=KeyboardInterrupt) as sleep,
            self.assertRaises(KeyboardInterrupt),
        ):
            self.invoke("--watch", "cursor", "sdk", "--project", self.home)
        sleep.assert_called_once_with(300)
        sdk.assert_called_once()
        self.assertEqual(self.reading("cursor", "sdk"), {"totalTokens": 42})


if __name__ == "__main__":
    unittest.main()
