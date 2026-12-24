import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { widgetTrial } from "../../scripts/widget-trial.mjs";

const start = 1797029477;
const line = (offset, event) =>
  "  " + (start + offset).toFixed(3) + "  123  456 D PLWidgetTrial: " + event;
const log = (...lines) => [line(-10, "begin"), ...lines, line(86410, "end")].join("\n");

test("widget cadence counts reads separately from ticks and view submissions", () => {
  const trace = log(
    line(-1, "attempt"),
    line(0, "tick"),
    line(1, "attempt"),
    line(2, "read"),
    line(3, "single"),
    line(3, "list"),
    line(10, "attempt"),
    line(11, "retry"),
    line(900, "tick"),
    line(901, "attempt"),
    line(902.5, "read"),
    line(903, "single"),
    line(904, "list"),
    line(2000, "attempt"),
    line(2001, "no_read"),
    line(2100, "attempt"),
    line(2102, "read"),
    line(86400, "tick"),
    "ignored data",
  );
  const report = widgetTrial(trace, start);
  assert.deepEqual(report.warnings, []);
  assert.equal(report.events.tick.count, 2);
  assert.equal(report.events.attempt.count, 5);
  assert.equal(report.events.single.count, 2);
  assert.equal(report.events.list.count, 2);
  assert.deepEqual(report.events.read, {
    count: 3,
    medianSeconds: 1050,
    maximumSeconds: 1199.5,
    offsetsSeconds: [2, 902.5, 2102],
  });
  assert.equal(JSON.stringify(report).includes("ignored data"), false);
});

test("truncated trials and ambiguous worker outcomes cannot pass silently", () => {
  assert.throws(() => widgetTrial(line(86410, "end"), start), /marker/);
  assert.throws(
    () => widgetTrial([line(-1, "begin"), line(20, "end")].join("\n"), start),
    /marker/,
  );
  assert.throws(() => widgetTrial(log(line(1, "read"), line(0, "tick")), start), /Clock/);
  assert.throws(() => widgetTrial(log(line(1, "begin")), start), /overlapping/);
  assert.throws(() => widgetTrial(log(line(1, "unexpected")), start), /Unrecognized/);
  assert.throws(() => widgetTrial(log(line(10, "read"), line(-2, "begin")), start), /Clock/);
  assert.throws(() => widgetTrial(log(line(-2, "begin")), start), /overlapping/);
  const earlier = [line(-90000, "begin"), line(-100, "end"), log(line(5, "tick"))].join("\n");
  assert.deepEqual(widgetTrial(earlier, start).events.tick.offsetsSeconds, [5]);
  const report = widgetTrial(log(line(1, "attempt")), start);
  assert.equal(report.warnings.length, 5);
  assert.equal(report.events.read.medianSeconds, null);
});

test("the control must be quiet and a widget run needs submissions from both kinds", () => {
  assert.throws(() => widgetTrial(log(), start, "other"), /control/);
  assert.deepEqual(widgetTrial(log(), start, "control").warnings, []);
  const trace = log(
    line(0, "tick"),
    line(1, "attempt"),
    line(2, "read"),
    line(950, "tick"),
    line(951, "attempt"),
    line(952, "read"),
  );
  assert.match(widgetTrial(trace, start, "control").warnings[0], /Unexpected/);
  const report = widgetTrial(trace, start);
  assert.equal(report.warnings.length, 2);
  assert.match(report.warnings[0], /single/);
  assert.match(report.warnings[1], /list/);
});

test("the Android trial vocabulary matches the analyzer", () => {
  const file = new URL(
    "../../android/app/src/main/java/com/franciscoknebel/providerlimits/widgets/WidgetTrial.kt",
    import.meta.url,
  );
  const source = readFileSync(file, "utf8");
  const names = [...source.matchAll(/\w+\("(\w+)"\)/g)].map((match) => match[1]);
  assert.deepEqual(names, Object.keys(widgetTrial(log(), start).events));
});

test("a malformed trial record cannot pass as a quiet control or disclose log data", () => {
  for (const record of [
    line(1, "tick private-value"),
    line(1, "list-row"),
    line(1, "tick").replace(" 456 D ", " D "),
    line(1, "tick").replace(" 456 D ", " 456 789 D "),
    line(1, ""),
    line(1, "attempt").replace(" D ", " W "),
    line(1, "read").replace(/^\s*\S+/, "invalid-time"),
    line(1, "tick").replace(/^\s*\S+/, "12:34:56.000"),
    line(1, "tick").replace(" 456 D ", " bad:thread D "),
  ]) {
    for (const mode of ["control", "widgets"]) {
      assert.throws(() => widgetTrial(log(record), start, mode), {
        message: "Unrecognized widget trial event.",
      });
    }
  }
  const unrelated = line(1, "PLWidgetTrial: tick").replace("D PLWidgetTrial:", "D Other:");
  assert.deepEqual(widgetTrial(log(unrelated), start, "control").warnings, []);
});

test("one periodic tick cannot establish cadence even with multiple successful manual reads", () => {
  const trace = log(
    line(0, "tick"),
    line(1, "attempt"),
    line(2, "read"),
    line(3, "single"),
    line(4, "list"),
    line(100, "attempt"),
    line(101, "read"),
    line(102, "single"),
    line(103, "list"),
  );
  const report = widgetTrial(trace, start);
  assert.equal(report.events.tick.medianSeconds, null);
  assert.equal(report.warnings.length, 1);
  assert.match(report.warnings[0], /tick/);
});
