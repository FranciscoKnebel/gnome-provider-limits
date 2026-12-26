# Architecture checks

This repository keeps two automated guards next to their configuration files:
`knip.json` for dead code and `.dependency-cruiser.mjs` for module boundaries.
The rules and the ratchet policy are documented here so the configuration does
not become an unexplained list of exceptions.

## Module boundaries

Dependency-cruiser rejects two dependency directions:

- Readers importing UI modules (`readers-no-ui`).
- Helpers importing UI modules (`helpers-no-ui`).

UI modules can import Reader types and currently use some Reader values.
The gate has a fixture test that runs dependency-cruiser against both prohibited
imports and an allowed UI import.

## Dead code

`knip` reports unused files, unused exported symbols (values and types), unused
dependencies, and unused binaries. Entry points are the GNOME Shell extension
(`src/extension.ts`, `src/prefs.ts`), every test suite, and every script in
`scripts/`.

## Initial allowlist

The allowlist is intentionally small. It covers imports that only exist in the
GJS runtime and cannot be resolved by Node tooling:

- `ignoreDependencies`: `gi`, `gettext`, `system`, `resource`, and `semver`
  (used only from a shell script).
- `ignoreBinaries`: `glib-compile-schemas`, `gnome-extensions`, `msgfmt`, and
  `gjs`.
- `ignoreIssues` for `src/globals.d.ts`: the GJS ambient type references are
  unlisted by design.
- `rules.duplicates` is off because `src/constants.ts` exports
  `PROVIDER_NAMES` under the alias `DEFAULT_PROVIDERS_ORDER`.
- `rules.unresolved` is off because Knip cannot resolve GJS specifiers.

## Ratchet policy

Never grow the allowlist without a written justification in the pull request.
Once per quarter, remove one entry by fixing the underlying issue, then re-run
`npm run check:dead-code` and `npm run check:architecture`. New dead code and
new layer violations must fail CI immediately; they are not added to the
allowlist.

## Running the checks locally

```bash
npm run check:dead-code
npm run check:architecture
```

Both are part of `npm run check:static` and of the `static` job in
`.github/workflows/checks.yml`, so the same result is reproducible in CI.
