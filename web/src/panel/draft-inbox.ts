import type { DraftRevision } from "../project-storage";

/** Borradores recuperables que se conservan; los más viejos se descartan. */
export const MAX_DRAFTS = 5;

type Revision = DraftRevision & { project: { id: string } };

/** Identifica una versión concreta: si el borrador cambia después de verlo, vuelve a contar como nuevo. */
export const draftKey = ({ project, session, updated }: Revision) => `${project.id}/${session}/${updated}`;

/** Separa los borradores de otras sesiones (más nuevos primero) en los que se muestran y los que sobran. */
export function splitDrafts<T extends Revision>(drafts: readonly T[], session: string): { shown: T[]; excess: T[] } {
  const others = drafts.filter((draft) => draft.session !== session).sort((a, b) => b.updated - a.updated);
  return { shown: others.slice(0, MAX_DRAFTS), excess: others.slice(MAX_DRAFTS) };
}

export function unseenDrafts(shown: readonly Revision[], seen: ReadonlySet<string>): number {
  return shown.filter((draft) => !seen.has(draftKey(draft))).length;
}

export function parseSeen(text: string | null): Set<string> {
  try {
    const value: unknown = JSON.parse(text ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}
