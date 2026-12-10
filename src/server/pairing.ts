import {
  createCredential,
  equalCredentialDigests,
  isCredential,
  type CredentialCrypto,
} from "./credentials.js";

export const PAIRING_TTL_MS = 120_000;

export interface PairingHandoff {
  readonly code: string;
  readonly expiresAt: number;
  readonly address: string;
}

export interface PairingSettings {
  read(): PairingHandoff;
  write(handoff: PairingHandoff): boolean;
  clear(): boolean;
}

interface PairingDigest {
  readonly hash: string;
  readonly expiresAt: number;
}

export type PairingCodeStatus = "valid" | "invalid_pairing_code" | "pairing_code_expired";

export function createPairingHandoff(
  crypto: CredentialCrypto,
  address: string,
  now: number,
): PairingHandoff {
  return { code: createCredential(crypto), address, expiresAt: now + PAIRING_TTL_MS };
}

export function publishPairingCode(
  settings: PairingSettings,
  crypto: CredentialCrypto,
  address: string,
  now: number,
): PairingHandoff | null {
  const handoff = createPairingHandoff(crypto, address, now);
  return settings.write(handoff) ? handoff : null;
}

export class PairingCode {
  private _current: PairingDigest | null = null;
  private _expired: PairingDigest | null = null;

  constructor(
    private readonly _settings: PairingSettings,
    private readonly _crypto: CredentialCrypto,
  ) {}

  reload(now: number): number | null {
    const { code, expiresAt, address } = this._settings.read();
    const previous = this._current;
    this._current = null;
    if (!code && !expiresAt && !address) {
      if (previous && now >= previous.expiresAt) this._expired = previous;
      return null;
    }

    this._expired = null;
    if (
      !isCredential(code) ||
      !Number.isSafeInteger(expiresAt) ||
      expiresAt > now + PAIRING_TTL_MS
    ) {
      this._settings.clear();
      return null;
    }
    this._current = { hash: this._crypto.sha256(code), expiresAt };
    this.expire(now);
    return this._current?.expiresAt ?? null;
  }

  expire(now: number): void {
    const current = this._current;
    if (!current || now < current.expiresAt) return;
    this._expired = current;
    this._current = null;
    this._clearCurrent(current);
  }

  validate(code: string, now: number): PairingCodeStatus {
    this.expire(now);
    if (!isCredential(code)) return "invalid_pairing_code";
    const hash = this._crypto.sha256(code);
    if (this._current && equalCredentialDigests(hash, this._current.hash)) return "valid";
    if (this._expired && equalCredentialDigests(hash, this._expired.hash)) {
      return "pairing_code_expired";
    }
    return "invalid_pairing_code";
  }

  consume(code: string, now: number): boolean {
    if (this.validate(code, now) !== "valid" || !this._current) return false;
    const current = this._current;
    this._current = null;
    return this._clearCurrent(current);
  }

  clear(): void {
    this._current = null;
    this._expired = null;
    this._settings.clear();
  }

  private _clearCurrent(candidate: PairingDigest): boolean {
    const { code, expiresAt } = this._settings.read();
    return (
      expiresAt === candidate.expiresAt &&
      isCredential(code) &&
      equalCredentialDigests(this._crypto.sha256(code), candidate.hash) &&
      this._settings.clear()
    );
  }
}
