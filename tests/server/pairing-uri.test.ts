import { readFileSync } from "node:fs";

import { pairingUri } from "../../src/server/pairing-uri.js";

const CODE = "A".repeat(43);
const SERVER = "00000000-0000-4000-8000-000000000001";

describe("Mobile pairing URI", () => {
  it("matches the shared QR fixture including the separately versioned query", () => {
    const fixture: unknown = JSON.parse(readFileSync("api/examples/pair-uri.json", "utf8"));
    expect<unknown>({
      uri: pairingUri("http://192.0.2.10:47821/", CODE, SERVER, "Example desktop"),
    }).toEqual(fixture);
  });

  it("round-trips just the v1 parameters with a selected address and escaped desktop name", () => {
    const address = "http://100.64.0.2:49152";
    const name = "Laptop & café";
    const uri = new URL(pairingUri(address, CODE, SERVER, name));
    expect([uri.protocol, uri.hostname, uri.pathname]).toEqual(["providerlimits:", "pair", ""]);
    expect([...uri.searchParams.keys()]).toEqual(["v", "url", "code", "server", "name"]);
    expect(uri.searchParams.get("url")).toBe(address);
    expect(uri.searchParams.get("name")).toBe(name);
    expect(uri.searchParams.get("code") === CODE).toBeTrue();
  });

  it("rejects a malformed origin, code or missing server ID before the QR is rendered", () => {
    const address = "http://192.0.2.10:47821";
    expect(() =>
      pairingUri("https://192.0.2.10:47821/path", CODE, SERVER, "Example desktop"),
    ).toThrowError("Invalid pairing QR parameters");
    expect(() => pairingUri(address, "invalid", SERVER, "Example desktop")).toThrowError(
      "Invalid pairing QR parameters",
    );
    expect(() =>
      pairingUri("http://192.0.2.10:99999", CODE, SERVER, "Example desktop"),
    ).toThrowError("Invalid pairing QR parameters");
    expect(() => pairingUri(address, CODE, "", "Example desktop")).toThrowError(
      "Invalid pairing QR parameters",
    );
  });
});
