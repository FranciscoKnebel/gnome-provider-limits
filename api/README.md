# Provider Limits Remote API v1

[OpenAPI 3.1](openapi.yaml) defines the six operations under `/api/v1`. GET
operations serve the extension's existing snapshot. The pairing exchange is the
only POST. The API offers no provider Refresh or configuration operations.

## Network setup

Use the [Mobile setup guide](remote-monitoring.md) to choose which Monitors
to share before enabling the listener, then select an address and pair a phone.

## QR pairing and authentication

The Mobile tab generates a QR with this URI shape:

`providerlimits://pair?v=1&url=<base-url>&code=<pairing-code>&server=<server-id>&name=<server-name>`

The `v` parameter versions the QR format independently of the HTTP API. The
URL and display name are percent-encoded query values. The base URL is the
desktop's HTTP origin, including its port. Pair on a trusted LAN or over a VPN.
The extension listener requires opt-in and defaults to loopback.

The QR contains a single-use pairing code generated from 32 random bytes in
unpadded base64url. Both the Pairing Code and the Mobile Device Token are
exactly 43 characters long, with no whitespace or padding. The code expires
after 120 seconds. The app sends the code, device name, `android` platform,
and app version to `POST /api/v1/pair` as JSON with a nonzero
`Content-Length` of at most 4096 bytes.
A device name can contain up to 80 characters and an app version up to 40.
The server counts Unicode code points before trimming surrounding ECMAScript
whitespace. It accepts " Phone " as "Phone" and rejects whitespace alone,
embedded controls such as a newline in a name, and unpaired surrogates.
The Monitor detail path allows 1 to 1007 ASCII letters, digits, underscores
or hyphens in the ID (1024 characters including the prefix). Both list and
usage omit any Monitor whose ID cannot fit the detail route. This leaves the
desktop configuration and the order of all other Monitors intact.
A successful exchange consumes the code and returns the server and device
identities and a per-device token, also 32 random bytes in unpadded base64url.
The server returns that token once. It stores only its SHA-256 hash alongside
the device metadata, for at most eight devices. The listener clears the
transient pairing data after use, expiry, or when the listener is disabled.

The Android Client reads at most 1 MiB of decoded JSON for a successful
response and 16 KiB of error details. It preserves the HTTP status and
Retry-After even if it discards the error body. Invalid ETags are ignored
before storage and before a conditional GET. A 304 can only revalidate a conditional
request. If the response includes an ETag, it must match the requested
validator under weak comparison. Invalid snapshot bodies and failed
revalidation leave previous readings visibly stale. A 401 clears the
matching pairing and cached readings.

Clients send `Authorization: Bearer <device-token>` on every data request.
Revocation in the Mobile tab invalidates the next request from that device.
Missing, malformed, unknown, and revoked tokens share the same 401 response.
Per remote address, the server allows five pairing attempts or ten failed
device authentications per 60 seconds before throttling the corresponding
operation. A successful device authentication clears its failure counter.
The server discards both counters on restart. An expired code returns 410,
and a consumed or invalid code returns 400.
The server rejects requests with an `Origin` header and uses neither CORS nor
cookies. Credentials are accepted only through the pairing JSON or Bearer
header as appropriate.

The Mobile settings store the enable flag, bind scope, port and stable server
ID. The code, expiry and QR address are transient GSettings values shared
between preferences and GNOME Shell. A device record keeps its name, platform,
app version, creation time, last seen time and token digest. The listener
records last seen at most once per minute per device.

## Monitor snapshots

The API returns Monitors. A Provider is the type of a Monitor, such as Codex or
Claude. Multiple Monitors can have the same Provider. Use each Monitor's `id`
when requesting its detail.

All timestamps are Unix epoch milliseconds in UTC. Authenticated GET bodies
include `serverTime` for clock skew correction and `lastRefreshAt`, which is
`null` until the first completed Refresh. A Monitor's `lastUpdated` is when
its data was read. Cached results keep their original timestamp.

The Mobile tab owns `mobile-visible`, which defaults to true. List and usage
include only mobile-visible Monitors, in Monitor order. A hidden Monitor and
an unknown Monitor ID both receive the same 404 on the detail route.
`visibility` reports the desktop's Status Bar and Panel visibility.

A mobile-visible disabled Monitor appears with `enabled: false` and
`status: "disabled"`. An enabled Monitor awaiting its first read has
`status: "pending"`. Both states have null health, last updated and primary
values, and an empty detail `fields` array. Health for other Monitors follows
the panel's severity, display status and state. Field metadata follows the
Field Catalog. `displayValue` is formatted in the extension locale. The raw
value is a number, boolean, string or null, depending on the Field. Where a
value is absent, both the raw and display values are null.

Select `primary` from the first percent Field with a finite value from 0 to
100 inclusive and status `ok`. Check Status Bar order, then Panel order, then
Limit Fields in result order. A used Field sets `usedPercent` to the value and
`remainingPercent` to 100 minus that value. A remaining Field sets
`remainingPercent` to the value and `usedPercent` to 100 minus it.
For example, 42.5 used yields 42.5 used and 57.5 remaining, and 25 remaining
yields 75 used and 25 remaining. If there is no qualifying percent, `primary`
is null. A missing paired reset timestamp yields `resetAt: null`.

The Remote API allows only fixed plan names (for example `Plus`), known
usage sources (including `Agent SDK`, `Enterprise API` and `CSV / JSON`)
and two generic diagnostics (`Some fields are unavailable.`
and `Usage is unavailable.`). Other Provider text, including unrecognized
plans and extra usage reasons, becomes `<redacted>` in both the value and
its display text. Health, Field Status and catalog labels remain available.
Responses exclude
`pathsTried`, provider credentials, cookies, raw provider payloads, account
identifiers, email addresses and filesystem paths.

## Curl examples

These developer examples use Bash, curl and jq. Run them on the desktop with
the Mobile server enabled in loopback mode, and adjust the port if needed.

```bash
base_url='http://127.0.0.1:47821'
curl --noproxy '*' --silent --show-error --include "$base_url/api/v1/health"
```

Generate a fresh loopback QR in the **Mobile** tab and use a local decoder
to read the `code` query value. Paste only that value at the hidden input
prompt below. The exchange consumes the code and issues a device token once.
The code and token serve different purposes. The Android pairing UI accepts
the QR through its scanner.

```bash
read -r -s -p 'Pairing Code: ' pairing_code
printf '\n'
device_token=$(
  printf '%s' "$pairing_code" |
    jq -Rs '{code: ., deviceName: "API test", platform: "android", appVersion: "1.0.0"}' |
    curl --noproxy '*' --fail-with-body --silent --show-error \
      --header 'Content-Type: application/json' --data-binary @- "$base_url/api/v1/pair" |
    jq -er '.deviceToken'
)
unset pairing_code
```

Use the device token in the Bearer header for each data request. In this
example `legacy-codex` is a Monitor ID. Set `monitor_id` to an ID from your
list before running the detail request.

```bash
api_get() {
  printf 'Authorization: Bearer %s\n' "$device_token" |
    curl --noproxy '*' --silent --show-error --include --header @- "$@"
}

api_get "$base_url/api/v1/info"
api_get "$base_url/api/v1/monitors"
monitor_id='legacy-codex'
api_get "$base_url/api/v1/monitors/$monitor_id"
api_get "$base_url/api/v1/usage"
```

To revalidate, copy the `ETag` header value from the usage response, including
the `W/` prefix and quotes, and paste it at the prompt. An unchanged snapshot
returns 304 with no response body.

```bash
read -r -p 'ETag: ' etag
api_get --header "If-None-Match: $etag" "$base_url/api/v1/usage"
unset device_token
```

After testing, revoke the **API test** device in the desktop's **Mobile** tab.

## HTTP responses

JSON responses use `application/json; charset=utf-8`, `Cache-Control: no-store`
and `X-Content-Type-Options: nosniff`. Successful GET responses include an
opaque, weak ETag derived from the response excluding the top-level
`serverTime`. A change to Monitor visibility, usage values or any other
response field changes the validator. Send the ETag back verbatim in
`If-None-Match`. Protected routes authenticate before evaluating that
condition. A match returns 304 with the ETag and cache policy and an empty
body. The client retains its previous snapshot and clock offset.
[HTTP conditional request semantics](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.2)

Success response bodies declare `apiVersion: 1`. Errors use only
`{"error":{"code":"...","message":"..."}}`. Clients branch on `code` rather
than parsing `message`.

| Operation                   | Success    | Operation-specific errors                         |
| --------------------------- | ---------- | ------------------------------------------------- |
| `GET /api/v1/health`        | 200 or 304 |                                                   |
| `POST /api/v1/pair`         | 200        | 400, 403 (`pairing_disabled`), 409, 410, 413, 429 |
| `GET /api/v1/info`          | 200 or 304 | 401, 429                                          |
| `GET /api/v1/monitors`      | 200 or 304 | 401, 429                                          |
| `GET /api/v1/monitors/{id}` | 200 or 304 | 401, 404, 429                                     |
| `GET /api/v1/usage`         | 200 or 304 | 401, 429                                          |

All routes return 403 for a request carrying an `Origin` header, 405 for an
unsupported method and 500 for an internal handler error.

| Status   | Code                                   |
| -------- | -------------------------------------- |
| 400, 413 | `invalid_pairing_code`                 |
| 401      | `unauthorized`                         |
| 403      | `forbidden_origin`, `pairing_disabled` |
| 404      | `not_found`                            |
| 405      | `method_not_allowed`                   |
| 409      | `too_many_devices`                     |
| 410      | `pairing_code_expired`                 |
| 429      | `pairing_rate_limited`, `rate_limited` |
| 500      | `internal_error`                       |

401 carries `WWW-Authenticate: Bearer`. 405 carries `Allow` with the route's
method. 429 carries `Retry-After` in seconds.

## Shared examples

The JSON files in [examples](examples/) are synthetic, contract-derived
fixtures for both extension and Android tests. They use a documentation-only
network address and fabricated pairing credentials. The `not_found` example
applies to hidden Monitors. The list and usage examples omit hidden Monitors.

Create a Python virtual environment and activate it before validating locally:

```sh
python -m pip install -r tests/server/api-contract-requirements.txt
npm run test:api-contract
```

## Device Store ownership

GNOME Shell serializes pairing and owns the ordered index. Preferences
revoke only the selected device records. Removing a digest invalidates
access even when the listener is off. Shell compacts the index when the
listener starts and when a digest disappears. Invalid records never count
toward the eight-device limit. The session D-Bus follow-up (#172) should
preserve this ownership boundary.
