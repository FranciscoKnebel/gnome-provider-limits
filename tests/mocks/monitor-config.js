import { defaultValuesFor } from "../../dist/helpers/monitor-identity.js";

/** A plain monitor config for reader tests, with provider-specific overrides. */
export function monitorFor(provider, overrides = {}) {
  return {
    id: `test-${provider}`,
    ...defaultValuesFor(provider),
    ...overrides,
  };
}
