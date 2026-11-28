import { describe, expect, it } from "vitest";
import { DRAFT_DEBOUNCE_MS, DRAFT_MAX_WAIT_MS, draftDelay } from "../src/use-project";

describe("espera del borrador local", () => {
  /** Momentos en que se escribe el borrador si los cambios llegan en `changes` (ms). */
  function writes(changes: number[]): number[] {
    const result: number[] = [];
    let since: number | null = null;
    changes.forEach((now, i) => {
      since ??= now;
      const due = now + draftDelay(since, now);
      // El cambio siguiente cancela el temporizador si llega antes de que venza.
      if (due < (changes[i + 1] ?? Infinity)) {
        result.push(due);
        since = null;
      }
    });
    return result;
  }

  it("espera una pausa después del último cambio", () => {
    expect(writes([0, 100, 200])).toEqual([200 + DRAFT_DEBOUNCE_MS]);
  });

  it("con un flujo sin pausas escribe igual, a intervalos que no pasan el tope", () => {
    const stream = Array.from({ length: 101 }, (_, i) => i * 100 + 50);
    const times = [stream[0]!, ...writes(stream)];
    expect(times.length).toBeGreaterThan(4);
    for (let i = 1; i < times.length; i++) {
      // Como mucho, el tope más el hueco hasta el primer cambio que queda sin escribir.
      expect(times[i]! - times[i - 1]!).toBeLessThanOrEqual(DRAFT_MAX_WAIT_MS + 100);
    }
  });

  it("nunca pide una espera negativa", () => {
    expect(draftDelay(0, DRAFT_MAX_WAIT_MS + 500)).toBe(0);
  });
});
