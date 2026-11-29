import { presetPolicy, type MutationRequest } from "../src/creative/types";
import type { Pattern } from "../src/domain";

export function requestOf(source: Pattern, overrides: Partial<MutationRequest> = {}): MutationRequest {
  return {
    source,
    seed: 42,
    intensity: 25,
    mode: "mixed",
    locks: [],
    policy: presetPolicy("strict", "C", "menor-natural"),
    ...overrides,
  };
}
