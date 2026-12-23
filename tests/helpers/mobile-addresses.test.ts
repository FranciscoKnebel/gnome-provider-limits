import { localIpv4Addresses } from "../../src/helpers/mobile-addresses.js";

describe("Mobile address discovery", () => {
  it("lists local IPv4 hosts once and skips loopback, routes and broadcast addresses", () => {
    const main = [
      "Main:",
      "   |-- 192.0.2.4",
      "      /32 host LOCAL",
      "   |-- 192.0.2.255",
      "      /32 link BROADCAST",
      "   |-- 127.0.0.1",
      "      /32 host LOCAL",
      "   |-- 0.0.0.0",
      "      /0 universe UNICAST",
      "   |-- 100.64.0.2",
      "      /32 host LOCAL",
      "   |-- 192.0.2.0",
      "      /24 link UNICAST",
    ];
    const local = ["Local:", "   |-- 192.0.2.4", "      /32 host LOCAL"];
    expect(localIpv4Addresses([...main, ...local].join("\n"))).toEqual(["100.64.0.2", "192.0.2.4"]);
  });

  it("does not offer an address when only loopback is available", () => {
    expect(localIpv4Addresses("Main:\n    |-- 127.0.0.1\n      /32 host LOCAL")).toEqual([]);
    expect(localIpv4Addresses("")).toEqual([]);
  });
});
