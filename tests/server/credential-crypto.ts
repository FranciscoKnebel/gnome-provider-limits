import { createHash } from "node:crypto";

import type { CredentialCrypto } from "../../src/server/credentials.js";

export function testCredentialCrypto(): CredentialCrypto {
  let seed = 0;
  return {
    randomBytes: (length) => {
      const offset = seed++;
      return Uint8Array.from({ length }, (_, index) => (index + offset) % 256);
    },
    sha256: (value) => createHash("sha256").update(value).digest("hex"),
  };
}
