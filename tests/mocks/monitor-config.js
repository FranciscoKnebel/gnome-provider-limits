import { defaultValuesFor } from "../../dist/readers/fields.js";

/** A plain monitor config for reader tests, with provider-specific overrides. */
export function monitorFor(provider, overrides = {}) {
  return {
    id: `test-${provider}`,
    ...defaultValuesFor(provider),
    ...overrides,
  };
}
