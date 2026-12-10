export function localIpv4Addresses(routes: string): string[] {
  const addresses = new Set<string>();
  let leaf: string | undefined;
  for (const line of routes.split("\n")) {
    const address = /\|-- (\d{1,3}(?:\.\d{1,3}){3})\s*$/.exec(line)?.[1];
    if (address) {
      leaf = address;
      continue;
    }
    if (
      leaf &&
      /^\s*\/32 host LOCAL\s*$/.test(line) &&
      !leaf.startsWith("127.") &&
      leaf !== "0.0.0.0"
    ) {
      addresses.add(leaf);
    }
    leaf = undefined;
  }
  return [...addresses].toSorted();
}
