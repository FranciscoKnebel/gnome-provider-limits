export type Env = Record<string, string | null | undefined>;

function envValue(env: Env, key: string): string | null {
  const value = env[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function resolveCodexHome(env: Env, home: string): string {
  return envValue(env, "CODEX_HOME") ?? `${home}/.codex`;
}

export function resolveOpenCodeDataDir(env: Env, home: string): string {
  const dataHome = envValue(env, "XDG_DATA_HOME") ?? `${home}/.local/share`;
  return `${dataHome}/opencode`;
}

export function expandHomePath(path: string, home: string): string {
  if (path === "~") return home;
  return path.startsWith("~/") ? `${home}/${path.slice(2)}` : path;
}
