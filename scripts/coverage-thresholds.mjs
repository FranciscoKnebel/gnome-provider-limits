import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

export const metrics = ["lines", "statements", "branches", "functions"];

function emptyTotals() {
  return Object.fromEntries(metrics.map((metric) => [metric, { covered: 0, total: 0 }]));
}

export function groupCoverage(summary) {
  const groups = new Map();
  const add = (name, entry) => {
    const totals = groups.get(name) ?? emptyTotals();
    for (const metric of metrics) {
      const value = entry[metric];
      if (!value) continue;
      totals[metric].covered += value.covered ?? 0;
      totals[metric].total += value.total ?? 0;
    }
    groups.set(name, totals);
  };
  for (const [file, entry] of Object.entries(summary)) {
    if (file === "total") continue;
    const relative = path.relative(root, file).split(path.sep).join("/");
    if (!relative.startsWith("src/") || !relative.endsWith(".ts")) continue;
    const directory = relative.slice(0, relative.lastIndexOf("/"));
    add("global", entry);
    add(directory, entry);
  }
  return groups;
}

export function percentage(totals, metric) {
  const { covered, total } = totals[metric];
  return total === 0 ? 100 : (100 * covered) / total;
}

export function evaluateCoverage(summary, config) {
  const groups = groupCoverage(summary);
  const failures = [];
  const check = (label, thresholds) => {
    const totals = groups.get(label);
    if (!totals || totals.lines.total === 0) {
      failures.push(`${label}: no coverage data`);
      return;
    }
    for (const metric of metrics) {
      const floor = thresholds?.[metric];
      if (floor === undefined) continue;
      const pct = percentage(totals, metric);
      if (pct + 1e-9 < floor) {
        failures.push(`${label}: ${metric} ${pct.toFixed(2)}% is below ${floor}%`);
      }
    }
  };
  check("global", config.global);
  for (const [directory, thresholds] of Object.entries(config.directories ?? {})) {
    check(directory, thresholds);
  }
  return { groups, failures };
}
