import { expect, it } from "vitest";
import { draftKey, MAX_DRAFTS, parseSeen, splitDrafts, unseenDrafts } from "../src/panel/draft-inbox";

const draft = (id: string, session: string, updated: number) => ({ project: { id }, session, updated });

it("muestra como máximo cinco borradores de otras sesiones, los más nuevos primero", () => {
  const drafts = [1, 7, 3, 6, 2, 5, 4].map((n) => draft(`p${n}`, `s${n}`, n));
  const { shown, excess } = splitDrafts([...drafts, draft("propio", "yo", 99)], "yo");
  expect(MAX_DRAFTS).toBe(5);
  expect(shown.map((d) => d.updated)).toEqual([7, 6, 5, 4, 3]);
  expect(excess.map((d) => d.updated)).toEqual([2, 1]);
});

it("nunca descarta ni cuenta el borrador de la sesión actual", () => {
  const { shown, excess } = splitDrafts([draft("p", "yo", 1)], "yo");
  expect(shown).toEqual([]);
  expect(excess).toEqual([]);
});

it("cuenta como no vistos los borradores nuevos y los que cambiaron después de verlos", () => {
  const a = draft("a", "s1", 10);
  const b = draft("b", "s2", 20);
  const seen = new Set([draftKey(a), draftKey(draft("b", "s2", 15))]);
  expect(unseenDrafts([a, b], seen)).toBe(1);
  expect(unseenDrafts([a, b], new Set([draftKey(a), draftKey(b)]))).toBe(0);
});

it("tolera una preferencia vacía o dañada", () => {
  expect(parseSeen(null).size).toBe(0);
  expect(parseSeen("{roto").size).toBe(0);
  expect([...parseSeen('["a/s/1", 3]')]).toEqual(["a/s/1"]);
});
