import Gio from "gi://Gio";
import GLib from "gi://GLib";

import type { CredentialCrypto } from "./credentials.js";

export function sha256(value: string): string {
  const digest = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, value, -1);
  if (!digest) throw new Error("Failed to compute a SHA-256 digest");
  return digest;
}

export const credentialCrypto: CredentialCrypto = {
  randomBytes(length) {
    const stream = Gio.File.new_for_path("/dev/urandom").read(null);
    try {
      const bytes = stream.read_bytes(length, null).get_data();
      if (!bytes) throw new Error("Failed to read random data");
      return bytes;
    } finally {
      stream.close(null);
    }
  },
  sha256,
};
