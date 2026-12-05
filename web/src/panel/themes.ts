import type { ThemeId } from "./gesture";

export const PANEL_THEMES = [
  { id: "negro", label: "Negro puro", finish: "negro", unified: false },
  { id: "mate", label: "Plástico mate", finish: "mate", unified: true },
  { id: "grafito", label: "Grafito anodizado", finish: "grafito", unified: true },
] as const satisfies readonly { id: string; label: string; finish: ThemeId; unified: boolean }[];

export type PanelTheme = (typeof PANEL_THEMES)[number]["id"];

export function getPanelTheme(id: PanelTheme) {
  return PANEL_THEMES.find((theme) => theme.id === id)!;
}

// Ids numerados de versiones anteriores (1…6 y 1a…2c): enlaces ?theme= y preferencias guardadas
// siguen funcionando; los modelos retirados caen en el que comparte su acabado.
const LEGACY_IDS = new Map<string, PanelTheme>([
  ["1", "mate"], ["2", "grafito"], ["3", "negro"], ["4", "mate"], ["5", "mate"], ["6", "grafito"],
  ["1a", "mate"], ["1b", "grafito"], ["1c", "negro"], ["2a", "mate"], ["2b", "mate"], ["2c", "grafito"],
]);

export function resolvePanelTheme(query: string | null, saved: string | null): PanelTheme {
  const find = (id: string | null) => PANEL_THEMES.find((theme) => theme.id === ((id && LEGACY_IDS.get(id)) || id))?.id;
  return find(query) ?? find(saved) ?? "mate";
}
