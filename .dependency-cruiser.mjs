// Module boundaries for the extension. See ARCHITECTURE.md for the ratchet policy.
//
// Intended layering:
// 1. src/readers/ must not import src/ui/.
// 2. src/helpers/ must not import src/ui/.
// 3. src/ui/ may import types from src/readers/ (allowed, so no forbidden rule).
const boundaries = [
  {
    name: "readers-no-ui",
    comment: "Readers describe provider data and must not depend on presentation code.",
    from: "^src/readers",
    to: "^src/ui",
  },
  {
    name: "helpers-no-ui",
    comment: "Helpers wrap IO and must not depend on presentation code.",
    from: "^src/helpers",
    to: "^src/ui",
  },
];

export function layerViolations(edges) {
  return boundaries.flatMap((rule) => {
    const from = new RegExp(rule.from);
    const to = new RegExp(rule.to);
    return edges
      .filter((edge) => from.test(edge.from) && to.test(edge.to))
      .map((edge) => `${rule.name}: ${edge.from} -> ${edge.to}`);
  });
}

export default {
  forbidden: boundaries.map(({ name, comment, from, to }) => ({
    name,
    comment,
    severity: "error",
    from: { path: from },
    to: { path: to },
  })),
  options: {
    doNotFollow: { path: "node_modules" },
    tsConfig: { fileName: "tsconfig.json" },
    tsPreCompilationDeps: true,
  },
};
