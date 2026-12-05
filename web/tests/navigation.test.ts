import { describe, expect, it } from "vitest";
import { adjacentSection, backFrom, enterScreen, pagerAcceptsSwipe, replaceSection, SECTIONS, type Section } from "../src/panel/navigation";

describe("menu navigation", () => {
  it.each([
    ["gen", "right", null],
    ["pattern", "left", "mutate"],
    ["about", "left", null],
  ] as const)("moves from %s to %s", (section, direction, expected) => {
    expect(adjacentSection(section, direction)).toBe(expected);
  });

  it.each(["file", "samples"] as const)("returns from import to its %s invoker", (section) => {
    const parent = enterScreen(section, enterScreen("root", null));
    const invoker = { id: "import-row", scrollTop: 608 };
    expect(backFrom(enterScreen("import", parent, invoker))).toEqual({ route: parent, focus: invoker });
  });

  it("keeps the root invoker when paging among ten sisters", () => {
    const root = enterScreen("root", null);
    const invoker = { id: "entry-gen", scrollTop: 43 };
    let route = enterScreen("gen", root, invoker);
    for (const section of ["pattern", "mutate", "groove", "fx", "file", "samples", "guides", "midi", "drafts"] satisfies Section[]) {
      route = replaceSection(route, section);
    }
    expect(backFrom(route)).toEqual({ route: root, focus: invoker });
  });

  it("returns from directly opened Archivo to the panel", () => {
    expect(backFrom(enterScreen("file", null))).toEqual({ route: null, focus: undefined });
  });

  it("closes the save form before the unsaved-changes decision", () => {
    const source = enterScreen("drafts", null);
    const pending = enterScreen("pending", source, { id: "draft", scrollTop: 180 });
    const save = enterScreen("save", pending);
    expect(backFrom(save).route).toBe(pending);
    expect(backFrom(pending).route).toBe(source);
  });
});

describe("section pager gesture", () => {
  it("is reserved for MUTATE views inside MUTATE", () => {
    expect(pagerAcceptsSwipe("mutate")).toBe(false);
  });

  it("pages every other section", () => {
    const others = SECTIONS.map(({ screen }) => screen).filter((screen) => screen !== "mutate");
    expect(others.every(pagerAcceptsSwipe)).toBe(true);
  });
});
