# Provider Limits Remote API v1

[OpenAPI 3.1](openapi.yaml) defines the six operations under `/api/v1`. GET
operations serve the extension's existing snapshot. The pairing exchange is the
only POST. The API offers no provider Refresh or configuration operations.

## Network setup

Open the **Mobile** tab in the extension preferences. Enable the Mobile server
and select **Local network** to pair a phone. The default **This computer only**
scope is for desktop access at `127.0.0.1`. Local network mode listens on the
desktop's IPv4 interfaces. Select an address the phone can reach, then generate
the QR and scan it in Provider Limits for Android.

![Mobile preferences with a selected pairing address and per-Monitor switches](../pages/assets/images/mobile-preferences.png)

The default port is TCP 47821. If the desktop firewall blocks access, allow
the chosen port only from the trusted LAN or VPN peers that need it. For
access outside a trusted LAN, join the desktop and phone to the same VPN
and select the desktop's VPN address before generating the QR.
[Firewalld source-based rules](https://firewalld.org/documentation/man-pages/firewalld.richlanguage.html)
[WireGuard setup](https://www.wireguard.com/quickstart/)
[Tailscale device addresses](https://tailscale.com/docs/how-to/connect-to-devices)

The server shares only usage for Monitors with **Show on mobile** enabled.
Provider credentials stay on the desktop. Revoke an individual device or use
**Revoke all** to remove access from every paired phone.

## QR pairing and authentication

The Mobile tab generates a QR with this URI shape:

`providerlimits://pair?v=1&url=<base-url>&code=<pairing-code>&server=<server-id>&name=<server-name>`

The `v` parameter versions the QR format independently of the HTTP API. The
URL and display name are percent-encoded query values. The base URL is the
desktop's HTTP origin, including its port. Pair on a trusted LAN or over a VPN.
The extension listener requires opt-in and defaults to loopback.

The QR contains a single-use pairing code generated from 32 random bytes in
unpadded base64url. The code expires after 120 seconds. The app sends the code,
device name, `android` platform, and app version to `POST /api/v1/pair` as JSON
with a nonzero `Content-Length` of at most 4096 bytes.
A device name can contain up to 80 characters and an app version up to 40.
The server trims surrounding whitespace and rejects empty values and control
characters.
A successful exchange consumes the code and returns the server and device
identities and a per-device token, also 32 random bytes in unpadded base64url.
The server returns that token once. It stores only its SHA-256 hash alongside
the device metadata, for at most eight devices. The listener clears the
transient pairing data after use, expiry, or when the listener is disabled.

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

Select `primary` from the first percent Field with a finite value and status
`ok` in the configured Status Bar order, then in the Panel order, then among
Limit Fields in result order. A used Field sets `usedPercent` to the value and
`remainingPercent` to 100 minus that value. A remaining Field sets
`remainingPercent` to the value and `usedPercent` to 100 minus it.
For example, 42.5 used yields 42.5 used and 57.5 remaining, and 25 remaining
yields 75 used and 25 remaining. If there is no qualifying percent, `primary`
is null. A missing paired reset timestamp yields `resetAt: null`.

Diagnostics are redacted before serialization. Responses exclude
`pathsTried`, provider credentials, cookies, raw provider payloads, account
identifiers, email addresses and filesystem paths.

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
