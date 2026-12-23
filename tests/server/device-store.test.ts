import { createCredential, type CredentialCrypto } from "../../src/server/credentials.js";
import {
  DEVICE_LIMIT,
  DeviceStore,
  type DeviceIdentity,
  type DevicePersistence,
  type StoredDevice,
} from "../../src/server/device-store.js";
import { testCredentialCrypto } from "./credential-crypto.js";

const IDENTITY: DeviceIdentity = {
  deviceName: "Example handset",
  platform: "android",
  appVersion: "1.0.0",
};
const NOW = 1700000000000;

function setup() {
  const records = new Map<string, StoredDevice>();
  const persistence: DevicePersistence = {
    ids: () => [...records.keys()],
    read: (id) => records.get(id) ?? null,
    insert: (record) => {
      records.set(record.id, record);
      return true;
    },
    updateLastSeen: (id, now) => {
      const record = records.get(id);
      if (record) records.set(id, { ...record, lastSeenAt: now });
    },
    remove: (ids) => {
      for (const id of ids) records.delete(id);
      return true;
    },
  };
  const crypto = testCredentialCrypto();
  let nextId = 0;
  const makeId = () => String(++nextId);
  const store = new DeviceStore(persistence, crypto, makeId);
  const register = () => {
    const result = store.register(IDENTITY, NOW);
    if (typeof result === "string") throw new Error("Test registration failed");
    return result;
  };
  return { crypto, store, register, records, persistence };
}

describe("Mobile Device Store", () => {
  it("issues distinct credentials and persists only their SHA-256 hashes", () => {
    const { crypto, store, register, records } = setup();
    const first = register();
    const second = register();
    expect(first.token !== second.token).toBeTrue();
    expect(records.get(first.id)?.tokenHash === crypto.sha256(first.token)).toBeTrue();
    expect(Object.keys(store.list()[0])).not.toContain("tokenHash");
    expect(store.authenticate(first.token, NOW)).toBe(first.id);
    expect(store.authenticate(second.token, NOW)).toBe(second.id);
    expect(store.authenticate(createCredential(crypto), NOW)).toBeNull();
    expect(store.authenticate("malformed", NOW)).toBeNull();
  });

  it("limits last-seen writes to once per minute per device", () => {
    const { persistence, store, register } = setup();
    const first = register();
    const second = register();
    const writes = spyOn(persistence, "updateLastSeen").and.callThrough();
    store.authenticate(first.token, NOW);
    store.authenticate(first.token, NOW + 59_999);
    store.authenticate(second.token, NOW + 59_999);
    store.authenticate(first.token, NOW + 60_000);
    expect(writes.calls.allArgs()).toEqual([
      [first.id, NOW],
      [second.id, NOW + 59_999],
      [first.id, NOW + 60_000],
    ]);
  });

  it("caps pairings at eight and revokes immediately across store instances", () => {
    const { crypto, store, register, persistence } = setup();
    const devices = Array.from({ length: DEVICE_LIMIT }, () => register());
    expect(store.register(IDENTITY, NOW) === "too_many_devices").toBeTrue();
    const secondStore = new DeviceStore(persistence, crypto, () => "new-id");
    expect(secondStore.revoke(devices[0].id)).toBeTrue();
    expect(store.authenticate(devices[0].token, NOW)).toBeNull();
    expect(store.authenticate(devices[1].token, NOW)).toBe(devices[1].id);
    expect(typeof secondStore.register(IDENTITY, NOW)).toBe("object");
    expect(store.authenticate(devices[0].token, NOW)).toBeNull();
    expect(secondStore.revokeAll()).toBeTrue();
    expect(store.list()).toEqual([]);
    expect(store.authenticate(devices[1].token, NOW)).toBeNull();
  });

  it("does not issue a token if storage fails or an ID collides", () => {
    const { crypto, store, persistence, register } = setup();
    const { id } = register();
    const sameId = new DeviceStore(persistence, crypto, () => id);
    expect(sameId.register(IDENTITY, NOW) === "internal_error").toBeTrue();
    persistence.insert = () => false;
    expect(store.register(IDENTITY, NOW) === "internal_error").toBeTrue();
  });

  it("ignores missing records and hashes the presented token once", () => {
    const { crypto, records, register, persistence } = setup();
    const { token, id } = register();
    const digest = jasmine
      .createSpy<CredentialCrypto["sha256"]>()
      .and.callFake((value) => crypto.sha256(value));
    persistence.ids = () => ["missing", ...records.keys()];
    const store = new DeviceStore(persistence, { ...crypto, sha256: digest }, () => "unused");
    expect(store.list().map((device) => device.id)).toEqual([id]);
    expect(store.authenticate(token, NOW)).toBe(id);
    expect(digest.calls.count()).toBe(1);
  });
});
