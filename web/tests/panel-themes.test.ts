import { expect, it } from "vitest";
import { PANEL_THEMES, resolvePanelTheme } from "../src/panel/themes";

it("keeps three named models, each with its own finish and layout", () => {
  expect(PANEL_THEMES.map(({ id, label, finish, unified }) => [id, label, finish, unified])).toEqual([
    ["negro", "Negro puro", "negro", false],
    ["mate", "Plástico mate", "mate", true],
    ["grafito", "Grafito anodizado", "grafito", true],
  ]);
});

it("honors direct preview links and remembers an existing material preference", () => {
  expect(resolvePanelTheme("grafito", "negro")).toBe("grafito");
  expect(resolvePanelTheme("otro", "negro")).toBe("negro");
  expect(resolvePanelTheme(null, "grafito")).toBe("grafito");
  expect(resolvePanelTheme(null, null)).toBe("mate");
});

it("maps numbered ids from old links and saved preferences, including retired models", () => {
  expect(resolvePanelTheme("3", null)).toBe("negro");
  expect(resolvePanelTheme("4", null)).toBe("mate");
  expect(resolvePanelTheme(null, "6")).toBe("grafito");
  expect(resolvePanelTheme(null, "1")).toBe("mate");
  expect(resolvePanelTheme(null, "2")).toBe("grafito");
  expect(resolvePanelTheme(null, "5")).toBe("mate");
  expect(resolvePanelTheme("2c", null)).toBe("grafito");
  expect(resolvePanelTheme(null, "1c")).toBe("negro");
});
