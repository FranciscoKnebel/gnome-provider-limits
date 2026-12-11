# Coverage policy

`npm run test:coverage` runs Node and Jasmine against the same CommonJS test
build and combines their V8 coverage. The report maps coverage back to
TypeScript. The command prepares the translations needed by the Node tests.

The main report in `coverage/` gates constants, formatters, Reader parsers and
other modules with dedicated Node or Jasmine tests. Its minimum is 90% for
lines, statements, functions and branches. The Reader and helper directories
have 95% floors for lines, statements and branches, with functions at 90%.
c8 counts unexecuted modules in the configured scope as uncovered. The
directory check fails when its report or a required directory is missing.

The HTML report in `coverage/full/` includes the whole extension from the same
test run. It also shows partial Node coverage of GJS-facing modules, including
Readers, HTTP and gettext. The dedicated `npm run test:gjs` suite exercises
their real GJS paths and does not contribute V8 coverage.

Review the gate each quarter. Add unit-testable modules as their tests land and
raise a floor once the relevant report supports it. Explain any threshold
reduction in the PR.

The gate includes Mobile address selection, QR encoding, credentials,
attempt limiting, the Device Store, pairing, pairing URIs, snapshot
serialization and redaction. The GTK drawing area, GSettings persistence,
GJS cryptography, listener, request handling, ETags and controller are
exercised by the GJS suite. Knip resolves GJS imports from the built
`dist/` tree back to TypeScript sources. The two production entry points
are the extension and preferences. The standalone log probe runs in
a separate GJS process.
