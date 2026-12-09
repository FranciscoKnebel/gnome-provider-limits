# Antigravity CLI quota fixture provenance

`google-agy-usage.json` is based on a published recording from
`agy usage --json` 1.5.22 in the
[T3 Code CLI migration](https://github.com/pingdotgg/t3code/pull/47750).
Active reset dates were shifted and the untouched bucket retains the Unix epoch.
This repository has not verified authenticated account behavior through the new
Reader. Additional test buckets are synthetic variants of the recorded contract.
Antigravity CLI 1.5.27 can omit the reset for an idle window. The omitted-reset
test follows the [verified CLI behavior in bb](https://github.com/get-bb/bb/pull/8425).
