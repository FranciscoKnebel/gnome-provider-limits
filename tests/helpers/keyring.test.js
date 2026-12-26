import { assertEqual, collectResults } from "./assert.js";

export async function run() {
  const { parseSecretToolSearch } = await import("../../dist/helpers/keyring.js");
  const { results, test } = collectResults();
  await test("parseSecretToolSearch reads only unlocked secret values", () => {
    assertEqual(
      parseSecretToolSearch(
        '[26]\nlabel = Cursor CLI credentials (cursor)\nsecret = {"accessToken":"tok"}\r\ncreated = 2026-11-25 14:58:15\n',
      ),
      '{"accessToken":"tok"}',
    );
    assertEqual(
      parseSecretToolSearch("label = no secret here\nschema = org.freedesktop.Secret.Generic\n"),
      null,
    );
    assertEqual(parseSecretToolSearch("secret = \n"), null);
    assertEqual(parseSecretToolSearch(""), null);
  });

  return results;
}
