import { isCredential } from "./credentials.js";

export function pairingUri(address: string, code: string, serverId: string, name: string): string {
  const origin = address.replace(/\/$/, "");
  const port = Number(/^http:\/\/[a-z0-9.-]+:(\d{1,5})$/i.exec(origin)?.[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !isCredential(code) || !serverId) {
    throw new Error("Invalid pairing QR parameters");
  }
  return `providerlimits://pair?v=1&url=${encodeURIComponent(origin)}&code=${code}&server=${encodeURIComponent(serverId)}&name=${encodeURIComponent(name)}`;
}
