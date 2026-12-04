function normalizeCandidate(value: string | null | undefined): string {
  const base = value?.trim().split(/[.@]/)[0]?.trim() ?? "";
  if (!base) return "";
  if (/^(?:c|posix)$/i.test(base)) return "en";
  return base.replace(/_/g, "-");
}

export function resolveLocale(
  settingsLang: string,
  envLcMessages: string | null,
  envLang: string | null,
): string {
  return (
    normalizeCandidate(settingsLang) ||
    normalizeCandidate(envLcMessages) ||
    normalizeCandidate(envLang) ||
    "en"
  );
}
