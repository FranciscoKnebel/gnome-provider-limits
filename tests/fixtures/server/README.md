# Snapshot serializer fixtures

The serializer tests use existing provider fixtures through their pure payload
parsers. Google uses the sanitized Antigravity CLI usage capture. The Codex sample
contains test identity values and has no recorded capture provenance. Claude,
Grok and Cursor reuse the contract-derived examples and source notes in the
parent directory.

`opencode-usage.json` is a synthetic, contract-derived example of the rolling
window shape already used in the OpenCode Go parser tests. Live account behavior
remains unverified for that fixture. The API examples in `api/examples/` use
separate synthetic Monitor states to pin the wire format.
