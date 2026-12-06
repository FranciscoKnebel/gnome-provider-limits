import GLib from "gi://GLib";

import { credentialCrypto } from "../../dist/server/gjs-credentials.js";
import { publishPairingCode } from "../../dist/server/pairing.js";
import { assert, assertEqual } from "../helpers/assert.js";
import { remoteFixture } from "./remote-fixture.js";

const messages = [];
const decoder = new TextDecoder();
GLib.log_set_writer_func((_, fields) => {
  if (fields.MESSAGE) messages.push(decoder.decode(fields.MESSAGE));
  return GLib.LogWriterOutput.HANDLED;
});

const fixture = remoteFixture();
let code;
let token;
try {
  code = publishPairingCode(
    fixture.handoff,
    credentialCrypto,
    "http://192.0.2.5:47821",
    Date.now(),
  ).code;
  const paired = await fixture.http({
    method: "POST",
    path: "/api/v1/pair",
    body: JSON.stringify({
      code,
      deviceName: "Test phone",
      platform: "android",
      appVersion: "1.0",
    }),
  });
  assertEqual(paired.status, 200);
  token = paired.body.deviceToken;
  const authorized = await fixture.http({
    path: "/api/v1/info",
    headers: { Authorization: `Bearer ${token}`, Cookie: "test-cookie=value" },
  });
  assertEqual(authorized.status, 200);
  assertEqual(
    (await fixture.http({ path: `/api/v1/info?code=${code}&token=${token}` })).status,
    401,
  );
} finally {
  fixture.close();
}

assert(
  messages.some((message) => message.includes("Mobile request POST /api/v1/pair 200")) &&
    messages.some((message) => message.includes("Mobile request GET /api/v1/info 401")),
  "expected the access logs to be captured",
);
assert(
  messages.every(
    (message) =>
      !message.includes(code) &&
      !message.includes(token) &&
      !message.includes("test-cookie") &&
      !message.includes("Authorization"),
  ),
  "a Mobile request log contained credential or header data",
);
