import {
  createCredential,
  equalCredentialDigests,
  isCredential,
} from "../../src/server/credentials.js";
import {
  PAIRING_TTL_MS,
  PairingCode,
  createPairingHandoff,
  type PairingHandoff,
  type PairingSettings,
} from "../../src/server/pairing.js";
import { testCredentialCrypto } from "./credential-crypto.js";

const EMPTY: PairingHandoff = { code: "", expiresAt: 0, address: "" };
const ADDRESS = "http://192.0.2.10:47821";
const NOW = 1700000000000;

function setup() {
  let pending = EMPTY;
  const settings: PairingSettings = {
    read: () => pending,
    write: (handoff) => {
      pending = handoff;
      return true;
    },
    clear: () => settings.write(EMPTY),
  };
  const crypto = testCredentialCrypto();
  const pairing = new PairingCode(settings, crypto);
  const publish = (now = NOW) => {
    const handoff = createPairingHandoff(crypto, ADDRESS, now);
    if (!settings.write(handoff)) throw new Error("Unable to publish test code");
    return handoff.code;
  };
  return { crypto, settings, pairing, publish };
}

describe("Mobile credential primitives", () => {
  it("encodes exactly 32 bytes as canonical unpadded base64url", () => {
    const bytes = testCredentialCrypto().randomBytes(32);
    const encoded = createCredential({ ...testCredentialCrypto(), randomBytes: () => bytes });
    expect(isCredential(encoded)).toBeTrue();
    expect(Buffer.from(encoded, "base64url").equals(bytes)).toBeTrue();
    expect(isCredential(encoded + "\n")).toBeFalse();
    expect(isCredential(encoded + "=")).toBeFalse();
    expect(isCredential(encoded.slice(0, -1) + "B")).toBeFalse();
    expect(() =>
      createCredential({ ...testCredentialCrypto(), randomBytes: () => bytes.slice(1) }),
    ).toThrowError("Incomplete random data");
  });

  it("compares all positions of fixed-length hexadecimal digests", () => {
    const source = "a".repeat(64);
    expect(equalCredentialDigests(source, source)).toBeTrue();
    expect(equalCredentialDigests(source, "b" + source.slice(1))).toBeFalse();
    expect(equalCredentialDigests(source, source.slice(1) + "b")).toBeFalse();
    expect(equalCredentialDigests(source, source.slice(1))).toBeFalse();
  });
});

describe("Mobile Pairing Code handoff", () => {
  it("publishes the generated code with its address and exact expiry", () => {
    const { pairing, publish, settings } = setup();
    expect(pairing.reload(NOW)).toBeNull();
    const code = publish();
    const handoff = settings.read();
    expect(isCredential(handoff.code)).toBeTrue();
    expect(handoff.address).toBe(ADDRESS);
    expect(handoff.expiresAt).toBe(NOW + PAIRING_TTL_MS);
    expect(pairing.reload(NOW)).toBe(handoff.expiresAt);
    expect(pairing.validate(code, handoff.expiresAt - 1)).toBe("valid");
  });

  it("rejects malformed, unknown and consumed codes", () => {
    const { pairing, publish, crypto, settings } = setup();
    const code = publish();
    pairing.reload(NOW);
    expect(pairing.validate("invalid", NOW)).toBe("invalid_pairing_code");
    expect(pairing.consume(createCredential(crypto), NOW)).toBeFalse();
    expect(pairing.consume(code, NOW)).toBeTrue();
    expect(settings.read().code.length).toBe(0);
    expect(settings.read().expiresAt).toBe(0);
    expect(settings.read().address).toBe("");
    expect(pairing.consume(code, NOW)).toBeFalse();
  });

  it("clears expiry and retains a distinction between expired and invalid", () => {
    const { pairing, publish, settings, crypto } = setup();
    const code = publish();
    expect(pairing.reload(NOW + PAIRING_TTL_MS)).toBeNull();
    expect(settings.read().code.length).toBe(0);
    pairing.reload(NOW + PAIRING_TTL_MS);
    expect(pairing.validate(code, NOW + PAIRING_TTL_MS)).toBe("pairing_code_expired");
    expect(pairing.validate(createCredential(crypto), NOW + PAIRING_TTL_MS)).toBe(
      "invalid_pairing_code",
    );
    pairing.clear();
    expect(pairing.validate(code, NOW + PAIRING_TTL_MS)).toBe("invalid_pairing_code");
  });

  it("does not clear a replacement code when processing a stale handoff", () => {
    const { pairing, publish } = setup();
    const original = publish();
    pairing.reload(NOW);
    const replacement = publish(NOW + 1);
    expect(pairing.consume(original, NOW + 1)).toBeFalse();
    pairing.reload(NOW + 1);
    expect(pairing.validate(original, NOW + 1)).toBe("invalid_pairing_code");
    expect(pairing.validate(replacement, NOW + 1)).toBe("valid");
  });

  it("remembers expiry when preferences clear the code before the listener timer runs", () => {
    const { pairing, publish, settings } = setup();
    const code = publish();
    pairing.reload(NOW);
    settings.clear();
    expect(pairing.reload(NOW + PAIRING_TTL_MS)).toBeNull();
    expect(pairing.validate(code, NOW + PAIRING_TTL_MS)).toBe("pairing_code_expired");
  });

  it("rejects handoffs with an expiry outside the issued lifetime", () => {
    const { pairing, settings, publish } = setup();
    const code = publish();
    settings.write({ code, expiresAt: NOW + PAIRING_TTL_MS + 1, address: ADDRESS });
    expect(pairing.reload(NOW)).toBeNull();
    expect(settings.read().code.length).toBe(0);
  });

  it("does not accept a generated code until the handoff is stored", () => {
    const { settings, crypto, pairing } = setup();
    const handoff = createPairingHandoff(crypto, ADDRESS, NOW);
    expect(pairing.reload(NOW)).toBeNull();
    expect(pairing.validate(handoff.code, NOW)).toBe("invalid_pairing_code");
    settings.write(handoff);
    pairing.reload(NOW);
    expect(pairing.validate(handoff.code, NOW)).toBe("valid");
  });
});
