// Small Markdown rule set: headings, code fences and trailing spaces.
// See CONTRIBUTING.md for how to run it locally.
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
  globs: ["*.md", ".github/**/*.md", "pages/**/*.md"],
  ignores: [
    "node_modules/**",
    "dist/**",
    "dist-test/**",
    "coverage/**",
    ".node-harness/**",
    ".worktrees/**",
    "pages/_site/**",
    "pages/.jekyll-cache/**",
    "pages/vendor/**",
    "tests/fixtures/**",
  ],
};
