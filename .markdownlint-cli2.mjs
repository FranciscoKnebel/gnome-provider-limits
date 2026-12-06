import { markdownFiles } from "./scripts/markdown-files.mjs";

// Small Markdown rule set: headings, code fences and trailing spaces.
// The file list comes from scripts/markdown-files.mjs, the same source used by
// check-links and check-doc-commands. The private docs submodule is excluded
// from linting, matching oxlint and oxfmt, but is still link-checked.
export default {
  config: {
    default: false,
    "heading-increment": true,
    "heading-style": { style: "atx" },
    "blanks-around-headings": true,
    "blanks-around-fences": true,
    "fenced-code-language": true,
    "no-trailing-spaces": { br_spaces: 2 },
    "single-trailing-newline": true,
  },
  globs: markdownFiles(),
  ignores: ["**/docs/**"],
};
