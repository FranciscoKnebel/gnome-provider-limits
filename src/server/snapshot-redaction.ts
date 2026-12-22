import { maskSecrets } from "../helpers/log.js";

const PRIVATE_TEXT = [
  /(?:^|[^a-z0-9])(?:authorization|(?:set[-_ ])?cookies?|pathsTried)(?![a-z0-9])/i,
  /(?:^|[^a-z0-9])(?:[\w-]*token|account(?:[_ -]?id)?|user[_ -]?id|project[_ -]?id|api[_ -]?key|client[_ -]?secret|password|credentials?|path)\s*["']?\s*[:=]/i,
  /[^\s@]+@[^\s@]+/u,
  /(?:^|[^a-z0-9])[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![a-z0-9])/i,
  /(?:^|[^a-z0-9])(?:acct|account|user|org|proj)[_-][a-z0-9_-]+/i,
  /(?:^|[^a-z0-9])(?:sk-|xai-|ghp_|github_pat_|ya29\.)[a-z0-9._-]+/i,
  /\{[^}]*:[^}]*\}/u,
  /(?:^|[^a-z0-9])(?:[a-z]:[\\/]|(?:~|\.{1,2})?[\\/])\S/iu,
  /[\p{L}\p{N}_.-]+[\\/][\p{L}\p{N}_.-]+/u,
];

export function redactSnapshotText(value: string | null | undefined): string | null {
  if (!value) return null;
  if (maskSecrets(value) !== value || PRIVATE_TEXT.some((pattern) => pattern.test(value))) {
    return "<redacted>";
  }
  return value;
}
