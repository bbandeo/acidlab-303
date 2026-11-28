import { expect, it } from "vitest";
import { getPanelTheme, PANEL_THEMES, resolvePanelTheme } from "../src/panel/themes";

it("maps each of the six handoff models to its exact finish and opening view", () => {
  expect(PANEL_THEMES.map(({ id, finish, unified, opensFile }) => [id, finish, unified, opensFile])).toEqual([
    ["1", "mate", false, false], ["2", "grafito", false, false], ["3", "negro", false, false],
    ["4", "mate", true, false], ["5", "mate", true, true], ["6", "grafito", true, false],
  ]);
});

it("honors direct preview links and remembers an existing material preference", () => {
  expect(resolvePanelTheme("6", "1")).toBe("6");
  expect(resolvePanelTheme("9", "3")).toBe("3");
  expect(resolvePanelTheme(null, "5")).toBe("5");
  expect(resolvePanelTheme(null, null)).toBe("4");
  expect(getPanelTheme("5").opensFile).toBe(true);
});

it("maps 0.1.0 ids from old links and saved preferences", () => {
  expect(resolvePanelTheme("2c", null)).toBe("6");
  expect(resolvePanelTheme(null, "2b")).toBe("5");
  expect(resolvePanelTheme(null, "1a")).toBe("1");
});
