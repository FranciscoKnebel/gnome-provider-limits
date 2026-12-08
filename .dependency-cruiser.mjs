export default {
  forbidden: [
    {
      name: "readers-no-ui",
      severity: "error",
      from: { path: "^src/readers/" },
      to: { path: "^src/ui/" },
    },
    {
      name: "helpers-no-ui",
      severity: "error",
      from: { path: "^src/helpers/" },
      to: { path: "^src/ui/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsConfig: { fileName: "tsconfig.json" },
    tsPreCompilationDeps: true,
  },
};
