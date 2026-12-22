import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const events = ["tick", "attempt", "read", "no_read", "retry", "single", "list"];
const trialRecord = /^(?:(.*?)\s)?PLWidgetTrial\s*:(.*)$/;
const otherTag = /^\s*\S+\s+\d+\s+\d+\s+\S\s+[^:]+:/;
const trialHeader = /^\s*(\d+\.\d+)\s+\d+\s+\d+\s+[DI]\s*$/;
const day = 86400;

function intervals(timestamps) {
  const gaps = timestamps
    .slice(1)
    .map((value, i) => value - timestamps[i])
    .toSorted((a, b) => a - b);
  if (!gaps.length) return { medianSeconds: null, maximumSeconds: null };
  const middle = Math.floor(gaps.length / 2);
  const median = gaps.length % 2 ? gaps[middle] : (gaps[middle - 1] + gaps[middle]) / 2;
  return { medianSeconds: median / 1000, maximumSeconds: gaps.at(-1) / 1000 };
}

export function widgetTrial(log, startSeconds, mode = "widgets") {
  if (mode !== "widgets" && mode !== "control") throw new Error("Expected widgets or control.");
  if (!Number.isSafeInteger(startSeconds) || startSeconds <= 0)
    throw new Error("Expected the disconnect time in Unix seconds.");
  const start = startSeconds * 1000;
  const end = start + day * 1000;
  let begin = null;
  let finish = null;
  let previous = null;
  let outstanding = false;
  let ambiguous = false;
  const records = new Map(events.map((name) => [name, []]));
  for (const line of log.split(/\r?\n/)) {
    const match = trialRecord.exec(line);
    if (!match) continue;
    const [, header = "", message] = match;
    if (otherTag.test(header)) continue;
    const timestamp = trialHeader.exec(header)?.[1];
    const at = Math.round(Number(timestamp) * 1000);
    if (!Number.isSafeInteger(at)) {
      if (begin !== null && finish === null) throw new Error("Unrecognized widget trial event.");
      continue;
    }
    const name = message.trim();
    if (name === "begin" && at <= start) {
      if (begin !== null && (finish === null || finish > at))
        throw new Error("Clock reversal or overlapping trial markers.");
      begin = at;
      finish = null;
      previous = at;
      continue;
    }
    if (begin === null || finish !== null) continue;
    if (at < previous || name === "begin")
      throw new Error("Clock reversal or overlapping trial markers.");
    previous = at;
    if (name === "end") {
      finish = at;
      continue;
    }
    if (at < start || at >= end) continue;
    if (!records.has(name)) throw new Error("Unrecognized widget trial event.");
    records.get(name).push(at - start);
    if (name === "attempt") {
      if (outstanding) ambiguous = true;
      outstanding = true;
    } else if (["read", "no_read", "retry"].includes(name)) {
      if (!outstanding) ambiguous = true;
      outstanding = false;
    }
  }
  if (begin === null || finish === null || finish < end)
    throw new Error(
      "Missing start or end marker around the full 24-hour window. Check log retention.",
    );
  const warnings = [];
  if (mode === "control") {
    if (events.some((event) => records.get(event).length > 0))
      warnings.push("Unexpected widget activity in the no-widget control.");
  } else {
    if (!records.get("tick").length)
      warnings.push("No periodic tick observed. Check the trial configuration and log retention.");
    else if (records.get("tick").length === 1)
      warnings.push("Only one periodic tick observed. Cannot estimate the interval between ticks.");
    for (const kind of ["single", "list"]) {
      if (records.get(kind).length < 2)
        warnings.push("Too few " + kind + " widget submissions to estimate cadence.");
    }
    if (records.get("read").length < 2)
      warnings.push("Too few validated reads to estimate cadence.");
  }
  if (outstanding || ambiguous)
    warnings.push(
      "Unmatched worker attempts or outcomes. Check window boundaries and interruptions.",
    );
  return {
    mode,
    windowSeconds: day,
    events: Object.fromEntries(
      [...records].map(([name, times]) => [
        name,
        {
          count: times.length,
          ...intervals(times),
          offsetsSeconds: times.map((ms) => ms / 1000),
        },
      ]),
    ),
    warnings,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const report = widgetTrial(readFileSync(0, "utf8"), Number(process.argv[2]), process.argv[3]);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
