import type { SwipeDirection } from "./swipe";

export const SECTIONS = [
  { screen: "gen", label: "GENERADOR" },
  { screen: "pattern", label: "PATRÓN" },
  { screen: "mutate", label: "MUTATE" },
  { screen: "groove", label: "TEMPO Y SWING" },
  { screen: "fx", label: "EFECTOS" },
  { screen: "file", label: "ARCHIVO" },
  { screen: "samples", label: "EJEMPLOS" },
  { screen: "guides", label: "GUÍAS" },
  { screen: "midi", label: "MIDI" },
  { screen: "drafts", label: "BORRADORES" },
  { screen: "themes", label: "MATERIAL" },
  { screen: "about", label: "ACERCA DE" },
] as const;

export type Section = typeof SECTIONS[number]["screen"];
export type Screen = "root" | Section | "import" | "pending" | "save";

export interface MenuFocus {
  id?: string | undefined;
  scrollTop: number;
}

export interface Route {
  screen: Screen;
  parent: Route | null;
  invoker?: MenuFocus | undefined;
}

export type Navigation = { route: Route | null; focus?: MenuFocus | undefined };

export function adjacentSection(section: Section, direction: SwipeDirection): Section | null {
  const index = SECTIONS.findIndex(({ screen }) => screen === section);
  return SECTIONS[index + (direction === "left" ? 1 : -1)]?.screen ?? null;
}

/** En MUTATE el deslizamiento cambia de vista; las secciones se cambian con las flechas. */
export function pagerAcceptsSwipe(section: Section): boolean {
  return section !== "mutate";
}

export function enterScreen(screen: Screen, parent: Route | null, invoker?: MenuFocus): Route {
  return { screen, parent, invoker };
}

export function replaceSection(route: Route, screen: Section): Route {
  return { ...route, screen };
}

export function backFrom(route: Route): Navigation {
  return { route: route.parent, focus: route.invoker };
}

export function needsMutationExitConfirmation(session: { generation: number } | null): boolean {
  return !!session && session.generation > 0;
}

export function consumeMutationExit(pending: { current: Navigation | null }, confirmed: boolean, navigate: (destination: Navigation) => void) {
  const destination = pending.current;
  pending.current = null;
  if (confirmed && destination) navigate(destination);
}
