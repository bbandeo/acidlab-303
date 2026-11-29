// Ruta de audición A/B: qué copia suena y qué entra en el próximo límite de patrón. Pura, sin audio.

import { clonePattern, PATTERN_KEYS, type Pattern } from "../domain";

/** Candidato a escuchar: `id` único por generación y candidato, y una copia que nadie modifica. */
export type AuditionTarget = { id: string; pattern: Pattern };
export type RouteChoice = { kind: "normal"; pi: number } | { kind: "audition"; target: AuditionTarget };
export interface AuditionRoute { active: AuditionTarget | null; pending: RouteChoice | null }

/** Casillero de vuelta válido (0–3 = A–D); cualquier otro valor cae en A. */
export const returnSlot = (index: number) => Number.isInteger(index) && index >= 0 && index < PATTERN_KEYS.length ? index : 0;

/**
 * Deja pedido para el próximo límite el candidato `target` o, con `null`, la vuelta al patrón `returnIndex`
 * (0–3). El último pedido gana. Sin nada sonando ni pedido, cancelar no hace nada.
 */
export function requestAudition(route: AuditionRoute, target: AuditionTarget | null, returnIndex: number): AuditionRoute {
  if (target) {
    const copy = { id: target.id, pattern: clonePattern(target.pattern) };
    return { active: route.active, pending: { kind: "audition", target: copy } };
  }
  if (!route.active && !route.pending) return route;
  return { active: route.active, pending: { kind: "normal", pi: returnSlot(returnIndex) } };
}

/** Resuelve un límite de patrón: lo pedido, si no la audición en curso, si no `normalNext`. */
export function atPatternBoundary(route: AuditionRoute, normalNext: number): { route: AuditionRoute; choice: RouteChoice } {
  const choice: RouteChoice = route.pending ??
    (route.active ? { kind: "audition", target: route.active } : { kind: "normal", pi: normalNext });
  return { route: { active: choice.kind === "audition" ? choice.target : null, pending: null }, choice };
}
