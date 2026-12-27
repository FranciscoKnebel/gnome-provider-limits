"""Publish selected Claude status line values or a manual subscription reading."""

import argparse
import json
import math
import os
from pathlib import Path
import sys
import tempfile
import time


def percentage(value):
    if type(value) in (float, int) and 0 <= value <= 100:
        return value
    return None


def amount(text):
    number = float(text)
    if not math.isfinite(number) or number < 0:
        raise argparse.ArgumentTypeError("Enter a nonnegative number.")
    return number


def percent(text):
    number = amount(text)
    if number > 100:
        raise argparse.ArgumentTypeError("Enter a percentage from 0 to 100.")
    return number


def claude_windows():
    try:
        raw = json.load(sys.stdin)
    except (ValueError, UnicodeError):
        return {}
    limits = raw.get("rate_limits") if isinstance(raw, dict) else None
    windows = {}
    for key in ("five_hour", "seven_day"):
        item = limits.get(key) if isinstance(limits, dict) else None
        if not isinstance(item, dict):
            continue
        used = percentage(item.get("used_percentage"))
        reset = item.get("resets_at")
        if used is None:
            continue
        if reset is not None and (type(reset) is not int or reset <= time.time()):
            continue
        windows[key] = {"used_percentage": used, "resets_at": reset}
    return windows


def publish(directory, provider, data):
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(dict(data, provider=provider, recordedAt=time.time_ns() // 1000000),
                      stream, allow_nan=False)
        os.replace(name, directory / (provider + "-usage.json"))
    finally:
        Path(name).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path)
    commands = parser.add_subparsers(dest="provider", required=True)
    commands.add_parser("claude")
    for provider in ("grok", "cursor"):
        manual = commands.add_parser(provider)
        manual.add_argument("usedPercent", metavar="used_percent", type=percent)
        manual.add_argument("--plan", help="Public plan name only")
        if provider == "grok":
            manual.add_argument("--prepaid-balance", dest="prepaidBalance", type=amount)
            manual.add_argument("--unified-billing", dest="unifiedBilling", choices=("yes", "no"))
        else:
            manual.add_argument("--auto-percent", dest="usedPercentAuto", type=percent)
            manual.add_argument("--api-percent", dest="usedPercentApi", type=percent)
            manual.add_argument("--remaining-credits", dest="remainingCredits", type=amount)
            manual.add_argument("--spend-limit-used", dest="spendLimitUsed", type=amount)
            manual.add_argument("--limit-reached", dest="limitReached", choices=("yes", "no"))
        manual.add_argument("--reset", type=int, help="Reset time in Unix seconds")
    args = parser.parse_args()
    directory = args.directory
    if directory is None:
        runtime = os.environ.get("XDG_RUNTIME_DIR")
        if not runtime:
            parser.error("Set XDG_RUNTIME_DIR or specify --directory.")
        directory = Path(runtime) / "gnome-provider-limits"
    if not directory.is_absolute():
        parser.error("Use an absolute directory.")
    if args.provider == "claude":
        windows = claude_windows()
        publish(directory, "claude", {"rate_limits": windows})
        labels = {"five_hour": "5h", "seven_day": "7d"}
        print(" | ".join(f"{labels[key]} {item['used_percentage']}%" for key, item in windows.items()))
    else:
        data = {}
        for key in ("usedPercent", "prepaidBalance", "usedPercentAuto", "usedPercentApi",
                    "remainingCredits", "spendLimitUsed", "plan"):
            value = getattr(args, key, None)
            if value is not None:
                data[key] = value
        if args.plan is not None and (len(args.plan) > 64 or not args.plan.isprintable()):
            parser.error("Enter a short plan name.")
        for key in ("unifiedBilling", "limitReached"):
            value = getattr(args, key, None)
            if value is not None:
                data[key] = value == "yes"
        if args.reset is not None:
            if not time.time() < args.reset < 10000000000:
                parser.error("Enter a future reset time in Unix seconds.")
            data["resetAt"] = args.reset * 1000
        publish(directory, args.provider, data)


if __name__ == "__main__":
    main()
