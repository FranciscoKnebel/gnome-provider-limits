const CREDENTIAL_BYTES = 32;
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const CREDENTIAL_PATTERN = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const DIGEST_PATTERN = /^[0-9a-f]{64}$/;

export interface CredentialCrypto {
  randomBytes(length: number): Uint8Array;
  sha256(value: string): string;
}

export function createCredential(crypto: CredentialCrypto): string {
  const bytes = crypto.randomBytes(CREDENTIAL_BYTES);
  if (bytes.length !== CREDENTIAL_BYTES) throw new Error("Incomplete random data");
  let bits = 0;
  let buffer = 0;
  let encoded = "";
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      encoded += BASE64URL.charAt((buffer >>> bits) & 63);
    }
  }
  return encoded + BASE64URL.charAt((buffer << (6 - bits)) & 63);
}

export function isCredential(value: string): boolean {
  return value.length === 43 && CREDENTIAL_PATTERN.test(value);
}

export function isCredentialDigest(value: string): boolean {
  return value.length === 64 && DIGEST_PATTERN.test(value);
}

export function equalCredentialDigests(left: string, right: string): boolean {
  if (!isCredentialDigest(left) || !isCredentialDigest(right)) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}
