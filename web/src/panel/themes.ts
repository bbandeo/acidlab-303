import { isTheme, type ThemeId } from "./gesture";

export const PANEL_THEMES = [
  { id: "1", label: "Plástico mate", finish: "mate", unified: false, opensFile: false },
  { id: "2", label: "Grafito anodizado", finish: "grafito", unified: false, opensFile: false },
  { id: "3", label: "Negro puro", finish: "negro", unified: false, opensFile: false },
  { id: "4", label: "Mate unificado", finish: "mate", unified: true, opensFile: false },
  { id: "5", label: "Mate · Archivo", finish: "mate", unified: true, opensFile: true },
  { id: "6", label: "Grafito compacto", finish: "grafito", unified: true, opensFile: false },
] as const satisfies readonly {
  id: string; label: string; finish: ThemeId; unified: boolean; opensFile: boolean;
}[];

export type PanelTheme = (typeof PANEL_THEMES)[number]["id"];

export function getPanelTheme(id: PanelTheme) {
  return PANEL_THEMES.find((theme) => theme.id === id)!;
}

// Ids de la versión 0.1.0 (1a…2c): enlaces ?theme= y preferencias guardadas siguen funcionando.
const LEGACY_IDS = new Map<string, PanelTheme>([
  ["1a", "1"], ["1b", "2"], ["1c", "3"], ["2a", "4"], ["2b", "5"], ["2c", "6"],
]);

export function resolvePanelTheme(query: string | null, saved: string | null): PanelTheme {
  const alias = (id: string | null) => (id && LEGACY_IDS.get(id)) || id;
  const direct = PANEL_THEMES.find((theme) => theme.id === alias(query))?.id;
  const preference = PANEL_THEMES.find((theme) => theme.id === alias(saved))?.id;
  const legacy = isTheme(saved) ? PANEL_THEMES.find((theme) => !theme.unified && theme.finish === saved)?.id : undefined;
  return direct ?? preference ?? legacy ?? "4";
}
