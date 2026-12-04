import { describe, expect, it, vi } from "vitest";
import { createValueDraft, resolveEdit } from "../src/panel/value-draft";

describe("resolveEdit", () => {
  it.each([
    ["A", "A", "A", "unchanged"],
    ["A", "C", "A", "apply"],
    ["A", "C", "B", "stale"],
  ] as const)("resolves (%s, %s, %s) as %s", (opened, candidate, live, result) => {
    expect(resolveEdit(opened, candidate, live)).toBe(result);
  });
});

describe("value draft", () => {
  it("discards multiple changes on cancel and never applies afterward", () => {
    const onApply = vi.fn();
    const draft = createValueDraft("A");
    draft.choose("B");
    draft.choose("C");
    draft.cancel();
    draft.apply("A", onApply);
    expect(onApply).not.toHaveBeenCalled();
  });

  it("applies a candidate at most once", () => {
    const onApply = vi.fn();
    const draft = createValueDraft("A");
    draft.choose("C");
    draft.apply("A", onApply);
    draft.apply("A", onApply);
    expect(onApply).toHaveBeenCalledExactlyOnceWith("C");
  });

  it("refreshes to the live value when it changes before confirmation", () => {
    const onApply = vi.fn();
    const draft = createValueDraft("A");
    draft.choose("C");
    expect(draft.apply("B", onApply)).toBe("stale");
    expect(draft.candidate).toBe("B");
    expect(onApply).not.toHaveBeenCalled();
    draft.choose("D");
    expect(draft.apply("B", onApply)).toBe("apply");
    expect(onApply).toHaveBeenCalledExactlyOnceWith("D");
  });
});
