export function documentedCommands(markdown) {
  const found = new Set();
  for (const match of markdown.matchAll(/npm run ([A-Za-z0-9:_.-]+)/g)) {
    found.add(match[1]);
  }
  if (/npm test\b/.test(markdown)) found.add("test");
  return [...found].toSorted((left, right) => left.localeCompare(right));
}

export function unknownCommands(markdown, scripts) {
  return documentedCommands(markdown).filter((name) => !Object.hasOwn(scripts, name));
}
