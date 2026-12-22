import { maskSecrets } from "../helpers/log.js";

const PRIVATE_TEXT = [
  /\b(?:authorization|(?:set[-_ ])?cookies?|pathsTried)\b/i,
  /\b(?:[\w-]*token|account(?:[_ -]?id)?|user[_ -]?id|project[_ -]?id|api[_ -]?key|client[_ -]?secret|password|credentials?|path)\s*["']?\s*[:=]/i,
  /[^\s@]+@[^\s@]+/u,
  /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i,
  /\b(?:acct|account|user|org|proj)[_-][a-z0-9_-]+\b/i,
  /\b(?:sk-|xai-|ghp_|github_pat_|ya29\.)[a-z0-9._-]+/i,
  /\{[^}]*:[^}]*\}/u,
  /(?:^|[\s"'(=:])(?:[a-z]:[\\/]|(?:~|\.{1,2})?[\\/])\S/iu,
  /[\p{L}\p{N}_.-]+[\\/][\p{L}\p{N}_.-]+/u,
];

export function redactSnapshotText(value: string | null | undefined): string | null {
  if (!value) return null;
  const masked = maskSecrets(value);
  return PRIVATE_TEXT.some((pattern) => pattern.test(value)) ? "<redacted>" : masked;
}
