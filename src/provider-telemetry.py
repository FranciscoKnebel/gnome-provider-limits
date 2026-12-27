"""Collect one local Grok Build or Cursor reading outside GNOME Shell."""

import argparse
import base64
import csv
import http.client
import io
import json
import math
import os
import select
import stat
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

MAX_EXPORT_BYTES = 16 * 1024 * 1024
MAX_RESPONSE_BYTES = 256 * 1024
MAX_TOKENS = 2**53 - 1
REMOTE_INTERVAL = 300
FILE_INTERVAL = 10

SDK_READ = """
import { Agent } from "@cursor/sdk";
import { readFileSync } from "node:fs";
const { agent, apiKey } = JSON.parse(readFileSync(0, "utf8"));
const result = await Agent.getUsage(agent, { apiKey });
process.stdout.write(JSON.stringify({
  usage: { totalTokens: result.usage.totalTokens },
  cost: result.cost ? { chargedCents: result.cost.chargedCents } : null
}));
"""


class Unavailable(Exception):
    """Only fixed diagnostics may reach the terminal."""


class AdminRejection(Unavailable):
    def __init__(self, status):
        self.status = status
        super().__init__(
            "Admin API rate limit reached. Stop until the provider permits retry."
            if status == 429
            else "Admin API request rejected. Check Enterprise access."
        )


def required(name, config=None):
    value = (os.environ if config is None else config).get(name, "").strip()
    if not value or any(c.isspace() for c in value):
        raise Unavailable(f"Set {name} in the collector environment.")
    return value


def amount(value):
    if type(value) not in (int, float) or not math.isfinite(value) or value < 0:
        raise ValueError()
    return value


def tokens(value):
    if type(value) is not int or not 0 <= value <= MAX_TOKENS:
        raise ValueError()
    return value


def agent_usage(record):
    usage = record["usage"]
    total = tokens(usage.get("totalTokens", usage.get("total_tokens")))
    result = {"totalTokens": total}
    cost = record.get("cost")
    if cost is not None:
        cents = cost.get("chargedCents", cost.get("charged_cents"))
        result["reportedCost"] = amount(cents) / 100
    return result


def sdk_usage(project, config=None):
    if not (project / "node_modules/@cursor/sdk/package.json").is_file():
        raise Unavailable("Select a trusted project with the official @cursor/sdk installed.")
    node = "node" if config is None else config["node"]
    access = {
        "agent": required("PROVIDER_LIMITS_AGENT_ID", config),
        "apiKey": required("PROVIDER_LIMITS_SDK_KEY", config),
    }
    process = subprocess.run(
        [node, "--input-type=module", "--eval", SDK_READ],
        cwd=project,
        env={"PATH": os.environ.get("PATH", os.defpath)},
        input=json.dumps(access).encode(),
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=30,
        check=False,
    )
    if process.returncode or len(process.stdout) > MAX_RESPONSE_BYTES:
        raise Unavailable("SDK usage unavailable. Check the SDK, agent ID and access.")
    return agent_usage(json.loads(process.stdout))


def member_usage(payload, email):
    rows = payload["teamMemberSpend"]
    if (
        not isinstance(rows, list)
        or len(rows) != 1
        or payload.get("totalPages", 1) != 1
        or payload.get("totalMembers", 1) != 1
        or rows[0]["email"].casefold() != email.casefold()
    ):
        raise Unavailable("Expected exactly one matching team member.")
    member = rows[0]
    result = {}
    for key, name in (
        ("spendCents", "onDemandSpend"),
        ("includedSpendCents", "includedSpend"),
        ("overallSpendCents", "overallSpend"),
    ):
        if member.get(key) is not None:
            result[name] = amount(member[key]) / 100
    for key in ("includedPercentUsed", "autoPercentUsed", "apiPercentUsed"):
        if member.get(key) is not None:
            percent = amount(member[key])
            if percent <= 100:
                result[key] = percent
    if not result:
        raise Unavailable("No supported current-cycle fields.")
    return result


def enterprise_usage(config=None):
    email = required("PROVIDER_LIMITS_MEMBER_EMAIL", config)
    key = required("PROVIDER_LIMITS_ADMIN_KEY", config)
    if "@" not in email or ":" in key:
        raise Unavailable("Check the member email and Admin API key.")
    auth = base64.b64encode((key + ":").encode()).decode("ascii")
    connection = http.client.HTTPSConnection("api.cursor.com", timeout=20)
    try:
        connection.request(
            "POST",
            "/teams/spend",
            json.dumps({"searchTerm": email, "page": 1, "pageSize": 2}),
            {"Authorization": "Basic " + auth, "Content-Type": "application/json"},
        )
        response = connection.getresponse()
        if response.status in (401, 403, 429):
            raise AdminRejection(response.status)
        if response.status != 200:
            raise Unavailable("Admin API request rejected. Check Enterprise access.")
        data = response.read(MAX_RESPONSE_BYTES + 1)
        if len(data) > MAX_RESPONSE_BYTES:
            raise ValueError()
        return member_usage(json.loads(data), email)
    finally:
        connection.close()


def csv_usage(text):
    rows = csv.DictReader(io.StringIO(text, newline=""), strict=True)
    headers = rows.fieldnames or []
    if "Total Tokens" not in headers or len(headers) != len(set(headers)):
        raise ValueError()
    count, total, cost = 0, 0, 0.0
    cost_complete = "Cost" in headers
    for row in rows:
        if None in row or None in row.values():
            raise ValueError()
        count += 1
        raw = row["Total Tokens"].strip()
        if not raw.isascii() or not raw.isdecimal():
            raise ValueError()
        total = tokens(total + int(raw))
        price = row.get("Cost", "").strip()
        if price.lower() in ("", "included", "n/a", "-"):
            cost_complete = False
        else:
            cost = amount(cost + amount(float(price.removeprefix("$"))))
    if count == 0:
        raise ValueError()
    result = {"totalTokens": total}
    if cost_complete:
        result["reportedCost"] = cost
    return result


def version(info):
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns)


def export_usage(path, previous):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_EXPORT_BYTES:
        raise ValueError()
    if version(info) == previous:
        return None
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        if version(os.fstat(fd)) != version(info):
            raise ValueError()
        data = stream.read(MAX_EXPORT_BYTES + 1)
        if len(data) != info.st_size or version(os.fstat(fd)) != version(info):
            raise ValueError()
    text = data.decode("utf-8-sig")
    if path.suffix.lower() == ".csv":
        reading = csv_usage(text)
    else:
        reading = agent_usage(json.loads(text))
    return reading, version(info)


def publish(target, provider, source, reading, recorded_at):
    record = dict(reading, provider=provider, source=source, recordedAt=recorded_at)
    if target is None:
        print(json.dumps(record, allow_nan=False), flush=True)
        return
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=target.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(record, stream, allow_nan=False)
        os.replace(name, target)
    finally:
        Path(name).unlink(missing_ok=True)


def check_target(target, provider, mode):
    try:
        info = target.lstat()
    except FileNotFoundError:
        return
    if stat.S_ISREG(info.st_mode) and info.st_size <= 8192:
        with open(target, "rb") as stream:
            record = json.loads(stream.read(8193))
        if (
            isinstance(record, dict)
            and record.get("provider") == provider
            and record.get("source") == mode
        ):
            return
    raise Unavailable("Choose a separate directory for collector output.")


def managed_reading(args):
    directory = Path(os.environ["CREDENTIALS_DIRECTORY"])
    if (
        not directory.is_absolute()
        or not args.credential
        or Path(args.credential).name != args.credential
    ):
        raise ValueError()
    with (directory / args.credential).open("rb") as stream:
        config = json.loads(stream.read(16384))
    if config["provider"] != args.provider or config["source"] != args.mode:
        raise ValueError()
    if args.mode == "sdk":
        project = Path(config["project"])
        if not project.is_absolute() or not Path(config["node"]).is_absolute():
            raise ValueError()
        return sdk_usage(project, config)
    return enterprise_usage(config)


def stop_on_disconnect():
    # Only the owning Reader holds the write end. Exit even during a blocked request.
    try:
        os.read(0, 1)
    finally:
        os._exit(0)


def collect(args, target):
    previous = None
    waiting = False
    while True:
        if target is not None:
            check_target(target, args.provider, args.mode)
        try:
            if args.mode == "export":
                result = export_usage(args.file, previous)
                if result is not None:
                    reading, current = result
                    stamp = current[3] // 1_000_000
                    if not 0 <= time.time_ns() // 1_000_000 - stamp < 86_400_000:
                        raise ValueError()
                    publish(target, args.provider, args.mode, reading, stamp)
                    previous = current
                    waiting = False
            else:
                if target is None:
                    reading = managed_reading(args)
                else:
                    reading = sdk_usage(args.project) if args.mode == "sdk" else enterprise_usage()
                publish(target, args.provider, args.mode, reading, time.time_ns() // 1_000_000)
        except Exception as error:
            if target is None and isinstance(error, AdminRejection):
                print(error.status, flush=True)
            if target is not None:
                target.unlink(missing_ok=True)
            if args.mode != "export" or not args.watch:
                raise
            if not waiting:
                if target is None:
                    print("null", flush=True)
                else:
                    print("Waiting for a valid export.", file=sys.stderr)
                waiting = True
            previous = None
        if not args.watch:
            return
        time.sleep(FILE_INTERVAL if args.mode == "export" else REMOTE_INTERVAL)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--managed", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--credential", help=argparse.SUPPRESS)
    parser.add_argument("--directory", type=Path, help="Private Monitor state directory")
    parser.add_argument("--watch", action="store_true", help="Keep collecting until interrupted")
    parser.add_argument("provider", choices=("grok", "cursor"))
    modes = parser.add_subparsers(dest="mode", required=True)
    sdk = modes.add_parser("sdk", help="Read an existing agent through the official SDK")
    sdk.add_argument("--project", type=Path, help="Trusted Node project with @cursor/sdk")
    modes.add_parser("enterprise", help="Read one member via the Enterprise Admin API")
    export = modes.add_parser("export", help="Read a user-exported CSV or SDK JSON file")
    export.add_argument("file", type=Path)
    args = parser.parse_args()
    if args.managed:
        if args.directory or (
            args.mode == "export" and args.file.suffix.lower() not in (".csv", ".json")
        ):
            raise ValueError()
        if select.select([0], [], [], 0)[0]:
            return
        args.watch = True
        threading.Thread(target=stop_on_disconnect, daemon=True).start()
        collect(args, None)
        return
    if args.mode == "sdk" and not args.project:
        parser.error("SDK mode requires --project.")
    directory = args.directory
    if directory is None:
        runtime = os.environ.get("XDG_RUNTIME_DIR")
        if not runtime:
            parser.error("Set XDG_RUNTIME_DIR or specify --directory.")
        directory = Path(runtime) / "gnome-provider-limits"
    if not directory.is_absolute():
        parser.error("Use an absolute directory.")
    target = directory / f"{args.provider}-{args.mode}.json"
    if args.mode == "export" and (
        args.file.suffix.lower() not in (".csv", ".json") or args.file.resolve() == target.resolve()
    ):
        parser.error("Choose a separate CSV or JSON export.")
    collect(args, target)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Unavailable as error:
        sys.exit(str(error))
    except Exception:  # noqa: BLE001 - keep SDK, API and file details out of diagnostics
        sys.exit("Usage unavailable. Check the selected source and private directory.")
