import { readFileSync } from "node:fs";
import { join } from "node:path";

export function fixture(name: string): string {
  return readFileSync(join(__dirname, "../../../tests/fixtures", name), "utf8");
}

export function providerFixture(name: string): unknown {
  return JSON.parse(fixture(`${name}.json`));
}
