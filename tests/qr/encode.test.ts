import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { encodeQr, type QrMatrix } from "../../src/qr/encode.js";

// SHA-256 of the original Nayuki matrices, serialized as rows of 0s and 1s.
// Reference: 9a217d443937f60cc56c1458c39a211d7f2d3af5, byte mode, level L, automatic mask.
const CAPACITY_CASES: ReadonlyArray<readonly [number, string]> = [
  [17, "714ce3d4a6c70750b8877fe7de584f0071b6eb80e6aac66073fe1fe7210f4703"],
  [32, "0e97d2f45436e985c9d64d46bb71aa2f3e07dd89694634ed7308848c5d76ba65"],
  [53, "ce57188f299543529831731b21e19ebba68dc5a414c57de17b410341c4915027"],
  [78, "d00514b551336660a6d2653ca53a05377697e407844600b3395b34ee5969f4d3"],
  [106, "28571cbdad17176449c375be5ff4484c96ab69a72384c1fbe30595e2a902a1f5"],
  [134, "2d6508dcee75d63ad79a183e1e34b51dc0c3fbf7bbd89111124d8b44cba7e114"],
  [154, "ee98d9283d183ecf5ba0417772ce24e628022733e2050c6b57929cf42a7432ea"],
  [192, "7d6a121d564aa3a249515d11e84c8dcb675c32ed454441bcd29a0e61d392792e"],
  [230, "d929204fc3c4bf6ddbfcd701df6b73c8a0e505fc2fd68b8d9c2d373c1357ff2d"],
  [271, "9d68a3af9f84e91d18d9847896b198e4f86cdb0bb4b76e167d2c25cd15677e28"],
];

function matrixDigest(matrix: QrMatrix): string {
  const bits = matrix.map((row) => row.map(Number).join("")).join("\n");
  return createHash("sha256").update(bits).digest("hex");
}

function pairingUri(): string {
  const fixture: unknown = JSON.parse(readFileSync("api/examples/pair-uri.json", "utf8"));
  if (
    !fixture ||
    typeof fixture !== "object" ||
    !("uri" in fixture) ||
    typeof fixture.uri !== "string"
  ) {
    throw new Error("Missing pairing URI fixture");
  }
  return fixture.uri;
}

describe("QR byte encoder", () => {
  for (const [index, [capacity, digest]] of CAPACITY_CASES.entries()) {
    it(`matches the version ${index + 1} level L reference matrix at capacity`, () => {
      const matrix = encodeQr("x".repeat(capacity));
      const size = 21 + index * 4;
      expect(matrix.length).toBe(size);
      expect(matrix.every((row) => row.length === size)).toBeTrue();
      expect(matrixDigest(matrix)).toBe(digest);
    });
  }

  it("matches the reference for a short address, the pairing URI and a long hostname", () => {
    const uri = pairingUri();
    const longUri = uri.replace("192.0.2.10", `${"a".repeat(57)}.example`);
    expect(matrixDigest(encodeQr("http://192.0.2.10"))).toBe(
      "425e345c8d3dd6589eefe72f27ec0fd50acff75282bbb23586909782c777141b",
    );
    expect(matrixDigest(encodeQr(uri))).toBe(
      "97d8ce05640fb955fcb029b8dc3fcd7c3b67dc8caa58908dceb2ddc105dbee51",
    );
    expect(matrixDigest(encodeQr(longUri))).toBe(
      "972919a6efec9281c9ee80136dacddc306abda3cc2d0f663b86a63888521e7ec",
    );
  });

  it("checks the version limit in UTF-8 bytes", () => {
    expect(encodeQr("é".repeat(135)).length).toBe(57);
    expect(() => encodeQr("é".repeat(136))).toThrowError(
      RangeError,
      "QR payload exceeds version 10 capacity",
    );
  });
});
