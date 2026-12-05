import { readFileSync } from "node:fs";

import { evaluateCoverage, metrics, percentage } from "./coverage-thresholds.mjs";

const summary = JSON.parse(readFileSync("coverage/coverage-summary.json", "utf8"));
const config = JSON.parse(readFileSync("coverage-thresholds.json", "utf8"));
const { groups, failures } = evaluateCoverage(summary, config);

console.log("Coverage by directory:");
for (const [name, totals] of groups) {
  const values = metrics
    .map((metric) => `${metric} ${percentage(totals, metric).toFixed(1)}%`)
    .join("  ");
  console.log(`  ${name.padEnd(18)} ${values}`);
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`ERROR: ${failure}`);
  process.exitCode = 1;
} else {
  console.log("All coverage thresholds satisfied.");
}
