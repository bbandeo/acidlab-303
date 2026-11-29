# Verificación A1 - Intelligent Pattern Mutation (v0.3.0 candidato)

- Rama: `feature/creative-lab-a1`. Fuente probada: `b7350a6` (código idéntico al commit de documentación que lo sigue; el commit de docs/versión no cambia código, solo `package.json`/lock, README, CHANGELOG y docs).
- Base: `b124dcf`. Archivos cambiados respecto de la base: solo `web/` (sin Python ni contrato), más `README.md`, `CHANGELOG.md` y estos documentos.
- Máquina: Intel Core Processor (Broadwell), 4 vCPU, Linux 5.15, Node v26.7.0, Google Chrome 158.0.8127.88 headless.
- Veredicto: **candidato pendiente**. AC12 BLOCKED (falta Android físico de referencia); verificación offline física BLOCKED (parcial en headless).

## Gate de calidad (desde `web/`)

| Comando | Exit | Resultado |
|---|---|---|
| `npm ci` | 0 | instalación reproducible |
| `npm run typecheck` | 0 | sin errores |
| `npm run lint` | 0 | sin avisos |
| `npm test` | 0 | 26 archivos, 566 passed, 2 skipped (568) |
| `npm run build` | 0 | PWA generada |

Los 2 skipped son preexistentes: `it.skipIf(!HAS_PY)` en `tests/codec.test.ts` y `tests/generator.test.ts` (no hay `.venv`). No se saltó ningún test para forzar el verde. Se corrió el gate antes y después del bump a 0.3.0 con el mismo resultado. `git diff --check` limpio. Los golden del generador y de `generateCandidates` no se modificaron. Python no se tocó, por lo que no se ejecutaron los gates Python. Logs crudos: `.superpowers/sdd/2026-11-28-a1-pattern-mutation-plan/task-8-gate1-*.log` y `task-8-gate2-*.log`.

## Rendimiento (A1-AC12) - PRELIMINAR, escritorio

Runner: `web/creative-benchmark.html` (dev, `vite` en puerto 5199), 20 warmups + 200 muestras, rango más cercano, serie de semillas 42..91, fuente `generate(C menor-natural, acid-techno, densidad 0.7, semilla 42)` patrón A, congelada.

| Caso | p50 ms | p95 ms | max ms | candidatos |
|---|---|---|---|---|
| Representativo (Strict, intensidad 50, mixto, sin bloqueos) | 1.10 | 1.60 | 3.50 | 4 en las 200 muestras |
| Restrictivo (Experimental, intensidad 100, mixto, 14 bloqueos de paso 0..13) | 2.40 | 2.90 | 4.40 | 4 en las 200 muestras |

Estos números son de escritorio en Chrome headless: **no** prueban AC12, que exige p95 <= 100 ms en el Android físico de referencia. Margen en escritorio ~60x, sin necesidad de optimizar. `tests/creative-benchmark.test.ts` solo comprueba la aritmética (p95 de 1..200 = 190, warmups excluidos, 200 muestras, entrada intacta), no tiempos.

## PWA y offline

- `creative-benchmark.html` y `benchmark*.ts` no están en `dist/` ni en el precache de `sw.js` (búsqueda por nombre y por símbolo en `dist/`: 0 resultados; 25 entradas de caché en `vite preview`, ninguna benchmark).
- Check offline parcial en Chrome headless (CDP, `vite preview`): SW activo, recarga con red desactivada renderiza la app, 0 peticiones fallidas y 0 a otros orígenes. No cubre generar/previsualizar/aplicar/exportar offline ni instalación PWA en dispositivo. Estado: **PARCIAL / BLOCKED para el check físico**.

## Verificación manual y regresión

Evidencia T7 (`.superpowers/sdd/2026-11-28-a1-pattern-mutation-plan/task-7-verification.md`, a `75c35b1`): 28 PASS, 0 FAIL, 3 PENDING (táctil real, Android de referencia, escucha por oído). La regresión ordinaria en navegador (reproducir/cadena/longitud, exportar MIDI/WAV/SEQ, guardar/abrir) no se repitió en T8; queda cubierta por los tests automáticos y la evidencia T7. DSP nativo vs worklet no se probó por separado. Sin validación de hardware: solo formato `.seq`/SysEx.

## Matriz de aceptación

| AC | Estado | Evidencia (archivos de test) |
|---|---|---|
| A1-AC01 | PASS (auto) | `creative-contracts`, `creative-mutation` (JSON golden), `creative-properties` |
| A1-AC02 | PASS (auto + T7) | `creative-mutation` (cero), `creative-session`, T7 |
| A1-AC03 | PASS (auto) | `creative-constraints`, `creative-mutation`, `creative-properties` |
| A1-AC04 | PASS (auto) | `creative-constraints`, `creative-mutation`, `creative-properties` |
| A1-AC05 | PASS (auto) | `creative-constraints`, `creative-mutation`, `creative-properties` |
| A1-AC06 | PASS (auto + T7) | `creative-mutation`, T7 |
| A1-AC07 | PASS (auto) | `creative-constraints`, `creative-mutation`, `creative-properties` |
| A1-AC08 | PASS (auto) | `creative-constraints`, `creative-mutation`, `creative-properties` |
| A1-AC09 | PASS (auto + T7), escucha por oído PENDING | `creative-session`, `creative-audition`, T7 |
| A1-AC10 | PASS (auto) | `creative-codec`, `generator` (fixtures legacy) |
| A1-AC11 | PASS (auto) | `creative-properties` |
| A1-AC12 | **BLOCKED** | Preliminar de escritorio arriba; falta p95 en Android físico y check offline físico |
| A1-AC13 | PASS (auto) | `creative-constraints`, `creative-mutation`, `creative-properties` |
| A1-AC14 | PASS (auto) | `creative-constraints`, `creative-properties` |
| A1-AC15 | PASS (auto) | `creative-constraints`, `creative-mutation`, `creative-properties` |
| A1-AC16 | PASS (auto + T7) | `creative-contracts`, `creative-session`, T7 |
| A1-AC17 | PASS (auto + T7) | `creative-constraints`, `creative-session`, T7 |

"PASS (auto)" refiere a la suite verde de este gate; la correspondencia fina test-por-criterio proviene de los informes T1..T7 y no se re-auditó caso por caso en T8.

## Bloqueos para cerrar

1. **A1-AC12 (dueño: operador con el Android de referencia).** Instalar la PWA de producción en el teléfono (Chrome), servir `web/` con `npm run dev -- --host 0.0.0.0` o vía túnel, abrir `/creative-benchmark.html`, copiar el JSON de consola (incluye `userAgent`), registrar modelo/Chrome/versión de build; exigir p95 <= 100 ms y 4 candidatos en el caso representativo. Anotar los números aquí.
2. **Offline físico (mismo dueño).** Con la PWA instalada y abierta una vez en línea, activar modo avión, recargar, y hacer MUTATE → Generar → A/B → Aplicar y exportar `.seq`; revisar en `chrome://inspect` que no haya peticiones de red nuevas.
3. **Pendientes T7:** táctil real y escucha por oído (mismo dueño).

## Publicación (instrucciones para el operador, no autorización)

Tag verificado ausente (`git tag -l v0.3.0` vacío; `git ls-remote --tags origin v0.3.0` vacío). Tras PR aprobado, merge y cierre de los bloqueos: `git tag -a v0.3.0 -m "AcidLab-303 v0.3.0 - Intelligent Pattern Mutation"` sobre el commit aprobado de main, push del tag, `gh release create v0.3.0 --verify-tag --draft --notes-file docs/releases/v0.3.0.md`, revisar artefactos y publicar.

## Addendum: fix-wave de la revisión final

Un commit posterior a `a9091fd` (`fix(release): disclose SEQ limits and harden MUTATE apply guard`) documenta los límites del `.seq` (README y notas v0.3.0), quita un fallback muerto de bloqueos en `mutationGenerate` y protege `prepareApply` con try/catch en `mutationApply`; no toca codec, generate(), DSP ni el motor. Gate desde `web/`: typecheck exit 0, lint exit 0, `npm test` exit 0 (26 archivos, 566 passed / 2 skipped), build exit 0. Los bloqueos AC12 y offline físico siguen abiertos.
