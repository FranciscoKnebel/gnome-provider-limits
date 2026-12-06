import type { PairRequest } from "./api-contract.js";
import {
  createCredential,
  equalCredentialDigests,
  isCredential,
  type CredentialCrypto,
} from "./credentials.js";

export const DEVICE_LIMIT = 8;
const LAST_SEEN_INTERVAL_MS = 60_000;

export type DeviceIdentity = Omit<PairRequest, "code">;

export interface PairedDevice extends DeviceIdentity {
  readonly id: string;
  readonly createdAt: number;
  readonly lastSeenAt: number;
}

export interface StoredDevice extends PairedDevice {
  readonly tokenHash: string;
}

export interface DevicePersistence {
  ids(): readonly string[];
  read(id: string): StoredDevice | null;
  insert(device: StoredDevice): boolean;
  updateLastSeen(id: string, now: number): void;
  remove(ids: readonly string[]): boolean;
}

export type DeviceRegistration =
  | { readonly id: string; readonly token: string }
  | "too_many_devices"
  | "internal_error";

export class DeviceStore {
  constructor(
    private readonly _persistence: DevicePersistence,
    private readonly _crypto: CredentialCrypto,
    private readonly _makeId: () => string,
  ) {}

  list(): PairedDevice[] {
    const devices: PairedDevice[] = [];
    for (const id of this._persistence.ids()) {
      const device = this._persistence.read(id);
      if (!device) continue;
      const { tokenHash: _tokenHash, ...metadata } = device;
      devices.push(metadata);
    }
    return devices;
  }

  register(identity: DeviceIdentity, now: number): DeviceRegistration {
    const ids = this._persistence.ids();
    if (ids.length >= DEVICE_LIMIT) return "too_many_devices";
    const id = this._makeId();
    if (ids.includes(id)) return "internal_error";
    const token = createCredential(this._crypto);
    const stored = this._persistence.insert({
      id,
      deviceName: identity.deviceName,
      platform: identity.platform,
      appVersion: identity.appVersion,
      tokenHash: this._crypto.sha256(token),
      createdAt: now,
      lastSeenAt: 0,
    });
    return stored ? { id, token } : "internal_error";
  }

  authenticate(token: string, now: number): string | null {
    if (!isCredential(token)) return null;
    const hash = this._crypto.sha256(token);
    let matched: StoredDevice | null = null;
    for (const id of this._persistence.ids()) {
      const device = this._persistence.read(id);
      if (device && equalCredentialDigests(hash, device.tokenHash)) matched = device;
    }
    if (!matched) return null;
    if (!matched.lastSeenAt || now - matched.lastSeenAt >= LAST_SEEN_INTERVAL_MS) {
      this._persistence.updateLastSeen(matched.id, now);
    }
    return matched.id;
  }

  revoke(id: string): boolean {
    return this._persistence.remove([id]);
  }

  revokeAll(): boolean {
    return this._persistence.remove(this._persistence.ids());
  }
}
