# Intelligent Pattern Mutation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** publicar AcidLab-303 v0.3.0 con mutación reproducible, configurable y no destructiva de patrones existentes, audición A/B y aplicación explícita con undo/redo.

**Architecture:** dominio creativo puro y aislado que reutiliza Pattern/Step y el PRNG Mulberry32, con validación posterior a toda reparación. Una sesión de exploración temporal conserva snapshots y recetas, y un adaptador del transporte existente permite escuchar sin escribir el proyecto. Solo Aplicar utiliza el historial y persistencia vigentes.

**Tech Stack:** TypeScript, Preact 11, Vite 8, Vitest 5, Web Audio/AudioWorklet, IndexedDB existente. Sin nuevas dependencias de producción.

**Spec:** `docs/superpowers/specs/2026-11-28-creative-lab-design-v1.1.md` (adjuntar la revisión aprobada, no la v1.0). Secciones 3, 4, 7 y 8. La aprobación del artista ocurrió después de la redacción del archivo; su encabezado histórico dice pendiente, pero este plan registra la aprobación explícita del 28/11/2026.

**Base auditada:** [`b124dcf1f365c166213e20d07625b5207a9f1e0b`](https://github.com/bbandeo/acidlab-303/commit/b124dcf1f365c166213e20d07625b5207a9f1e0b), rama `v0-2-0`. No asumir que `main` ya contiene esa base. Plan para revisión; no es autorización para publicar ni modificar ramas remotas.

## Global Constraints

- Bank v1: exactamente cuatro slots A–D, 16 pasos almacenados por patrón, length 1..16, triplet booleano, octave -1/0/1, gate on/off/tie. Project v1 permanece intacto. No modificar codec SEQ/SysEx ni el consumo de aleatoriedad de generate().
- Intensidad 0–100: floor(intensity * length / 100), incluido todo efecto de reparación canónica. Cero es identidad exacta incluso en patrones no canónicos; length, triplet y cola inactiva intactos.
- Locks de paso completo o grupos pitch (note+octave), gate, accent, slide; también pitch audible de tie protegido. Nunca relajar formato, locks ni presupuesto.
- Armonía strict/bounded/free; bounded admite 0..16 nuevos ataques fuera de escala. Densidad exact/bounded/free; bounded delta absoluto <=0..16 pasos, contando on/tie en length. Ambas políticas independientes. Comparar siempre contra origen.
- Default Strict (strict/exact); Experimental (bounded/bounded, 2 ataques y ±1 paso); Free (free/free). No ampliar permisos automáticamente. No notas fuera de escala nuevas en strict, sin corregir las preexistentes no alteradas.
- Hasta cuatro candidatos distintos; 32 intentos por candidato; menos si no es viable; cero devuelve identidad para comparación, no una edición. Algoritmo `mutation-v1`; uint32 seed; receta incluye snapshot fuente, locks y política efectiva.
- Modos rhythm/melody/expression/mixed. A/B mismo BPM, swing, gate y timbre; conmutar al límite de patrón durante playback. Cancelar no cambia historial ni borrador; abrir proyecto detiene preview.
- Aplicar es la única acción de mutación persistente, un commit de historial; confirmar sobrescritura de otro slot. Exportar solo patrón confirmado mediante codec existente.
- Local-first, offline, determinismo sin IA externa; español rioplatense, teclado y touch, no solo color. Mantener apariencia física existente. No biblioteca global, DAG, crossover, arrangement, MIDI clock, cambios DSP ni Project v2 en A1.
- Probar >=1.000 semillas/casos de borde. p95 <=100 ms para cuatro candidatos de 16 pasos en referencia móvil. `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` desde web/.

## Review Focus

1. Un ataque modificado cambia el pitch audible de un tie bloqueado aunque no cambie su gate: T2 prueba `locked circular tie rejects upstream pitch change`.
2. Un import no canónico o una cola fuera de length no puede ser corregido masivamente por normalize: T3 prueba `zero preserves noncanonical source and inactive tail` y T2 `repair does not rewrite untouched invalid legacy steps`.
3. Cambiar una política, editar el slot, hacer undo o abrir otro proyecto vuelve obsoleto un candidato: T5 prueba `stale candidate never applies after external edit or reopen`.
4. Audio lookahead ya tiene agendado el siguiente ataque; regenerar/cancelar o parar no puede mezclar una secuencia a mitad de loop ni dejar un preview colgando: T6 prueba `queued boundary and cancellation keep immutable route`.
5. Una confirmación de sobrescritura queda obsoleta si cambia el destino mientras está abierta: T5 prueba `overwrite requires current target snapshot`; T7 verificación manual de confirmación/escape.

## Decisiones de implementación fijadas por este plan

Estas precisiones son propuestas técnicas para revisión, no requisitos nuevos atribuidos al artista. Mantienen el alcance de la spec:

- `intensity` entero 0..100; `seed` entero uint32. Semillas hijas derivadas con el PRNG existente; la secuencia y el orden de operadores quedan congelados con `mutation-v1`. No reloj ni Math.random en dominio. Las semillas pueden elegirse manualmente o con un botón de nueva semilla en UI; no se ejecuta mutación implícita.
- Los índices internos son 0..15; UI muestra 1..16. Locks duplicados se fusionan y ordenan; locks en cola inactiva se conservan como selección pero no dan permiso de edición. `pitch` protege conjuntamente note/octave. `step` equivale a los cuatro grupos. Para un tie protegido por pitch/step se conserva también el pitch audible circular (o silencio). No se cambia el campo protegido de un off aunque no suene.
- Un ataque es gate=on; densidad es cantidad literal on/tie dentro de length. Un tie audible hereda del último on alcanzable hacia atrás sin cruzar off, incluyendo wrap; si no existe, silencio. No confundir tie con ataque. `outsideScaleSteps` cuenta ataques finales nuevos o con note/octave diferente y fuera de escala; orden ascendente. `densityDelta` firmado. Estricta/exacta son límites cero. Defaults bounded 2/1. Para permitir verdaderamente exploración cromática, el generador bounded/free considera las 12 notas además de las de escala, con preferencia de escala no garantizada; el validador decide la elegibilidad.
- El modo rhythm puede cambiar gate y campos dependientes del gate (activación y reparación de off/tie), pero no pitch/expresión de ataques que siguen on; melody cambia pitch de ataques y metadata de ties dependientes sin cambiar gate/accent/slide; expression solo accent/slide de ataques; mixed unión. Un cambio de gate que produzca tie huérfano se rechaza o repara dentro de la misma transacción si gate estaba permitido y no viola ningún lock. Ties preexistentes que no se afectan no se normalizan. No llamar normalize global en el motor. Mantener semántica circular; para no prometer roundtrip crudo, la comparación de SEQ es canónica según codec existente.
- Identidad de candidatos A1: serialización de la estructura completa de Pattern (16 pasos en orden fijo, length/triplet; claves note, octave, accent, slide, gate), no hash musical A2. Rechazar duplicados estructurales y candidatos que solo cambien datos inaudibles no asociados a una reparación permitida. No se implementa fingerprint A2.
- Preview temporal: snapshots de fuente, configuración y candidatos; cambiar cualquiera de ellos invalida la generación y selecciona original. Cambiar BPM/timbre no invalida candidatos, ambos usan los parámetros actuales compartidos. Cambiar fuente o sesión, edición del patrón fuente, undo/redo que cambie fuente, cambio de opciones, o cambio de destino durante confirmación invalida lo que corresponda. No persistir preferencias MUTATE ni candidatos; al recargar, solo queda el patrón aplicado. Receta copiable opcional se incluye como texto JSON (sin agregar campos a Project).
- A/B compara fuente original A y candidato B1..B4 (no confundir A/B de audición con slots de banco). En preview se escucha solo un loop, sin cadena; al salir se restaura preferencia chain y slot previo o destino aplicado. El cambio se efectúa en el próximo límite de patrón todavía no agendado; una frontera ya comprometida por lookahead no se reescribe. El cursor debe indicar el patrón que suena, no solo el solicitado. No reiniciar DSP para cambiar candidato durante playback.
- Referencia de rendimiento: teléfono Android físico de uso habitual del artista, navegador Chrome estable en primer plano, PWA o pestaña HTTPS, sin throttling artificial; registrar modelo, RAM, Android, versión Chrome y build exactos antes de ejecutar T1. Si no está disponible, ejecutar benchmark de escritorio como evidencia parcial, sin certificar AC12 hasta medir en el móvil. Medir solo generación síncrona (no audio/render DOM) con 20 warmups y 200 muestras independientes; p95 nearest-rank; incluir fixture representativo y otro restrictivo. Requisitos de cuatro candidatos se verifican en fixture con espacio suficiente, no en todos bloqueados.

## Preflight y protocolo de agentes

- [x] Orquestador: leer spec y plan; invocar `superpowers:using-git-worktrees` antes de implementar. Inspeccionar `git status --short`, `git fetch --all --tags`, `git log -1`, `git branch -a`, `git tag -l 'v0.3*'`. Seleccionar base revisada. Si existe release v0.2.0 y main contiene el SHA, partir de main revisando diferencias; si no, worktree desde SHA auditado para `feature/creative-lab-a1`. No mergear main ni publicar tags automáticamente.
- [x] Adjuntar ambos Markdown al repo en rutas de handoff; preservar contenido de spec, sin modificar su alcance. Registrar la aprobación en PR/plan. Verificar `web/package.json`, `web/package-lock.json`, Node/npm y scripts de CI; usar versión de Node admitida por Vite/ESLint presentes en lock, no instalar versiones arbitrarias. Si baseline no instala/compila, reportar y resolver en cambio separado revisado antes de T1. No ocultar regresiones previas.
- [x] Baseline: `cd web && npm ci && npm run typecheck && npm run lint && npm test && npm run build`. Guardar logs y SHA en reporte. Capturar fixtures del generador con semillas fijas ANTES de tocar algoritmos (T1); `git status --short` limpio salvo documentación autorizada.
- [x] Protocolo por tarea: el agente recibe spec+plan+base+commits de dependencias. Leer archivos objetivo, invocar TDD, ejecutar RED real (fallo por conducta o símbolo aún ausente), GREEN, revisar diff, ejecutar tests afectados + typecheck/lint, commit local pequeño. Fresh reviewer en modo subagent-driven: verificar spec y calidad; arreglar hallazgos antes de desbloquear dependientes. No declarar aprobación de pruebas que no corrieron. No tocar áreas fuera de scope ni mezclar cambios sin revisión.
- [x] Si un contrato no coincide con HEAD o un caso exige una decisión musical no cubierta, detener la tarea y escalar al líder; no alterar spec silenciosamente. Registrar desviaciones con justificación y actualizar plan tras aprobación.

### Grafo de dependencias y ownership

```mermaid
graph TD
  P[Preflight + baseline] --> T1[1. Contratos y receta]
  T1 --> T2[2. Restricciones y ties]
  T2 --> T3[3. Mutación y candidatos]
  T3 --> T4[4. Propiedades y codec]
  T3 --> T5[5. Sesión y commit]
  T5 --> T6[6. Transporte A/B]
  T6 --> T7[7. UI e integración]
  T4 --> T8[8. Gate y release]
  T7 --> T8
```

T4 y T5 pueden correr en paralelo después de T3 solo con worktrees aislados y merge revisado; T6/T7 secuenciales por integración audio/UI. T1–T3 no tienen dependencias de browser. T8 integra todo. Recomendación: subagentes independientes con revisión entre tareas, no ocho implementadores simultáneos editando el mismo app.tsx.

### Mapa de archivos

| Ruta | Estado / responsabilidad | Owner |
|---|---|---|
| `web/src/creative/types.ts` | Nuevo: contratos y preset policy | T1 |
| `web/src/creative/random.ts` | Nuevo: versión, semillas hijas, receta/canonical key | T1 |
| `web/src/creative/constraints.ts` | Nuevo: locks, diff, semántica audible y validación | T2 |
| `web/src/creative/operators.ts` | Nuevo: propuestas y reparación local | T3 |
| `web/src/creative/mutation.ts` | Nuevo: motor de búsqueda y lotes | T3 |
| `web/src/creative-ui/session.ts` | Nuevo: estado y commands puros | T5 |
| `web/src/creative-ui/audition-route.ts` | Nuevo: selección y cola de preview | T6 |
| `web/src/synth.ts` | Modificar: ruta a límite sin cambiar DSP | T6 |
| `web/src/creative-ui/mutation-panel.tsx` | Nuevo: controles accesibles | T7 |
| `web/src/creative-ui/mutation-panel.css` | Nuevo: estilos compatibles con panel | T7 |
| `web/src/app.tsx` | Modificar: integración de sesión, rutas y commit | T7 |
| `web/tests/creative-*.test.ts` | Nuevos: pruebas por tarea | T1–T7 |
| `web/tests/generator.test.ts` | Agregar regresión golden | T1 |
| `web/package.json`, `web/package-lock.json`, README.md | Release 0.3.0 y documentación | T8 |
| `docs/superpowers/plans/2026-11-28-a1-pattern-mutation-plan.md` | Este plan | Líder |
| `docs/superpowers/specs/2026-11-28-creative-lab-design-v1.1.md` | Spec aprobada | Líder |

Rutas comprobadas en el SHA: app.tsx, synth.ts, project.ts, use-project.ts, domain.ts, generator.ts, codec.ts, tests/chain.test.ts, tests/codec.test.ts, tests/project.test.ts, tests/draft.test.ts, tests/generator.test.ts. Las nuevas rutas son decisiones del plan. No introducir un segundo store global de proyecto.

---

## Task 1: Contratos creativos, políticas y receta reproducible

**Files:** Create `web/src/creative/types.ts`, `web/src/creative/random.ts`; Test `web/tests/creative-contracts.test.ts`; Modify `web/tests/generator.test.ts` (golden).  
**Interfaces:** Consume `Pattern`, `Note`, `clonePattern`, `parsePattern` de domain; `ScaleId`, `rng` de generator. Produce:

```ts
export type MutationMode = "rhythm" | "melody" | "expression" | "mixed";
export type LockField = "step" | "pitch" | "gate" | "accent" | "slide";
export type FieldLock = { index: number; field: LockField };
export type CreativePolicy = {
  harmony: { mode: "strict" | "bounded" | "free"; tonic: Note; scale: ScaleId; maxNewOutsideScale: number };
  density: { mode: "exact" | "bounded" | "free"; maxDelta: number };
};
export interface MutationRequest { source: Pattern; seed: number; intensity: number; mode: MutationMode; locks: FieldLock[]; policy: CreativePolicy }
export interface MutationResult {
  pattern: Pattern; changedSteps: number[];
  exceptions: { outsideScaleSteps: number[]; densityDelta: number };
  warnings: string[]; algorithmVersion: "mutation-v1"; seed: number;
}
export type MutationRecipe = MutationRequest & { algorithmVersion: "mutation-v1" };
export interface MutationBatch { candidates: MutationResult[]; warnings: string[]; recipe: MutationRecipe }
export function presetPolicy(preset: "strict" | "experimental" | "free", tonic: Note, scale: ScaleId): CreativePolicy;
export function validateRequest(input: unknown): MutationRequest;
export function canonicalPatternKey(pattern: Pattern): string;
export function makeRecipe(request: MutationRequest): MutationRecipe;
export function deriveSeed(seed: number, candidateIndex: number, attemptIndex: number): number;
```

`validateRequest` returns deep snapshot normalized only in representation (not musical fields); accepts the optional recipe field `algorithmVersion` only when it equals `mutation-v1` and strips it from the returned request; rejects malformed input with descriptive Error, including invalid finite/integer/range, unknown modes, locks invalid, source length invalid. `parsePattern` fills defaults; reject missing required fields on MutationRequest, source valid via existing parser (preserve all explicit values). Policy limits required even if mode ignores; presets strict/free limits zero, experimental 2/1. `deriveSeed` returns uint32 using `rng(seed)` stream in fixed sequence index `candidateIndex * 32 + attemptIndex` (zero-based, advance inclusive); `candidateIndex` 0..3, attempt 0..31. No extra RNG in generate(). `canonicalPatternKey` explicitly serializes fields in fixed order. Warnings stable Spanish strings or codes with UI translation; choose codes `NO_VIABLE_CANDIDATE`, `INSUFFICIENT_VARIANTS`, `ALL_LOCKED` (no randomness/timestamps in warning order).

- [x] **RED tests:** baseline golden before implementation: record `bankToJson(generate(opts))` for 3 fixed seeds (0, 42, 0xffffffff) across acid-techno, rominimal, minimal using current code; save exact snapshot strings or Vitest inline snapshots from unmodified baseline. Then add `creative-contracts.test.ts` with assertions:

```ts
expect(presetPolicy("strict", "C", "menor-natural")).toEqual({ harmony:{ mode:"strict", tonic:"C", scale:"menor-natural", maxNewOutsideScale:0 }, density:{mode:"exact",maxDelta:0} });
expect(presetPolicy("experimental", "C", "menor-natural").density.maxDelta).toBe(1);
expect(presetPolicy("experimental", "C", "menor-natural").harmony.maxNewOutsideScale).toBe(2);
expect(presetPolicy("free", "C", "menor-natural").harmony.mode).toBe("free");
// request fixture: source=emptyPattern(), seed=42, intensity=25, mixed, locks=[], strict C minor
expect(() => validateRequest({...request,seed:-1})).toThrow();
expect(() => validateRequest({...request,intensity:NaN})).toThrow();
expect(() => validateRequest({...request,intensity:101})).toThrow();
expect(() => validateRequest({...request,locks:[{index:16,field:"pitch"}]})).toThrow();
expect(() => validateRequest({...request,policy:{...request.policy,density:{mode:"bounded",maxDelta:17}}})).toThrow();
expect(makeRecipe(request).algorithmVersion).toBe("mutation-v1");
expect(makeRecipe(request).source).not.toBe(request.source);
expect(deriveSeed(42,0,0)).toBe(deriveSeed(42,0,0));
expect(new Set(Array.from({length:32},(_,i)=>deriveSeed(42,0,i))).size).toBe(32);
expect(canonicalPatternKey(source)).toBe(canonicalPatternKey(clonePattern(source)));
```

Also assert deep equality on reordered field keys/locks, frozen input, invalid mode, invalid scale, negative/fractional limit, malformed step/length, 0xffffffff valid and 0x100000000 invalid. Add fixed derived-seed golden computed via existing rng independent of implementation. Use local fixture factory `requestOf(source, overrides?: Partial<MutationRequest>)` in `web/tests/creative-fixtures.ts`, defaults above; export for later tests. Include fixture path in commit.
- [x] **Run RED:** `cd web && npm test -- tests/creative-contracts.test.ts`; expect failure for new symbols/behavior. Golden baseline test must already pass.
- [x] **GREEN:** implement interfaces exactly above. No project persistence, no UI imports, no changes to generator.ts/domain.ts. Derive seed by `Math.floor(rngOutput * 0x100000000) >>> 0`; lock normalization stable; clone arrays and policy. Ensure keys independent of incoming property insertion order.
- [x] **Verify:** `npm test -- tests/creative-contracts.test.ts tests/generator.test.ts && npm run typecheck && npm run lint`.
- [x] **Commit:** `git add web/src/creative/types.ts web/src/creative/random.ts web/tests/creative-contracts.test.ts web/tests/creative-fixtures.ts web/tests/generator.test.ts && git commit -m "feat(creative): define versioned mutation contracts and policies"`.

## Task 2: Restricciones, diff y semántica circular

**Files:** Create `web/src/creative/constraints.ts`; Test `web/tests/creative-constraints.test.ts`.  
**Interfaces:** Consume T1 contracts; `scaleNotes`, `clonePattern`/`parsePattern`. Produce:

```ts
export type AudiblePitch = { note: Note; octave: Octave } | null;
export type Violation = "FORMAT" | "STRUCTURE" | "INACTIVE_TAIL" | "LOCK" | "TIE_LOCK" | "BUDGET" | "MODE" | "HARMONY" | "DENSITY" | "TIE_SEMANTICS";
export function audiblePitch(pattern: Pattern, index: number): AudiblePitch;
export function diffSteps(source: Pattern, candidate: Pattern): number[];
export function activeCountInLength(pattern: Pattern): number;
export function mutationBudget(request: MutationRequest): number;
export function assessCandidate(request: MutationRequest, candidate: Pattern): { valid: boolean; violations: Violation[]; changedSteps: number[]; exceptions: MutationResult["exceptions"] };
```

`assessCandidate` is pure and total on well-typed candidate; catches invalid runtime Pattern (`FORMAT`, no unhandled parse errors); compare actual original fields rather than normalized values. Include all changed positions (including repairs) and then reject inactive tail; compute exceptions only on active length. Canonical repairs on touched gate transitions: off -> C/0 and accent/slide false; new tie -> audible upstream pitch, accent/slide false; existing ties whose upstream changes update note/octave only if required for affected audible semantics and not protected. If no audible on after mutation for a previously audible tie, reject or convert to off only when rhythm/mixed permits and budget/locks/density pass. Legacy untouched off/tie metadata may remain noncanonical. `assessCandidate` must not repair anything. Check mode constraints against final output; for rhythm allow only changes to gate-dependent fields when gate changes or affected tie pitch changes; surviving on pitch/accent/slide unchanged. For melody allow on pitch and affected tie metadata only, no gates/expression. Expression only on accent/slide. `TIE_SEMANTICS` rejects newly orphaned ties and inconsistent touched tie/off fields. Exact unchanged source can pass even if noncanonical. `diffSteps` returns sorted structural changes, not reference changes.

- [x] **RED tests:** use requestOf from T1, clone on every candidate, fixtures built from emptyPattern/clearPattern. Pin:

```ts
expect(mutationBudget(requestOf({...source,length:16},{intensity:25}))).toBe(4);
expect(mutationBudget(requestOf({...source,length:7},{intensity:25}))).toBe(1);
// length 7, modify index 8 -> invalid even if budget allows
expect(assessCandidate(req7, changedTail).violations).toContain("INACTIVE_TAIL");
// loop length 4, gate tie/off/off/on at indices 0/1/2/3, last pitch C
expect(audiblePitch(circular,0)).toEqual({note:"C",octave:0});
// locked circular tie rejects upstream pitch change
expect(assessCandidate(lockedCircular, changedLastPitch).violations).toContain("TIE_LOCK");
// pitch lock on off with hidden note F must survive normalization
expect(assessCandidate(lockOff, changedHiddenPitch).violations).toContain("LOCK");
// strict unchanged legacy C# attack + new C minor note D is eligible
expect(assessCandidate(strict, inScaleChange).exceptions.outsideScaleSteps).toEqual([]);
// bounded C minor: C# and E newly introduced at 0,1; third F# at 2
expect(assessCandidate(bounded2, twoOutside).valid).toBe(true);
expect(assessCandidate(bounded2, threeOutside).violations).toContain("HARMONY");
expect(assessCandidate(bounded2, twoOutside).exceptions.outsideScaleSteps).toEqual([0,1]);
expect(assessCandidate(density1, plusOne).exceptions.densityDelta).toBe(1);
expect(assessCandidate(density1, plusTwo).violations).toContain("DENSITY");
expect(assessCandidate(exact, plusOne).valid).toBe(false);
```

Additional named tests: `repair does not rewrite untouched invalid legacy steps` (unchanged hidden pitch/flags, untouched orphan allowed; unrelated expression change valid); `mode melody rejects gate and accent changes`; `rhythm rejects pitch of surviving attack`; `expression rejects off accent edits`; `five changed positions exceed 25 percent`; `free does not bypass locks or structure`; `tie preceded by off is silent`; `all ties and all rests resolve null`; `legacy outside note changed octave counts as new outside`; `length/triplet invariants`; `malformed candidate rejected without throw`. Verify both signed density delta directions and all four groups.
- [x] **Run RED:** `npm test -- tests/creative-constraints.test.ts`.
- [x] **GREEN:** implement functions, scan at most length backward for audiblePitch; no calls to `normalize` on source; evaluate all invariants against original. Deduplicate violations in fixed enum order. Do not count an inherited tie as attack, or count an unchanged out-of-scale attack. Tests for locks compare fields even on off/tie. Use fixed scope in diff.
- [x] **Verify:** `npm test -- tests/creative-contracts.test.ts tests/creative-constraints.test.ts tests/domain.test.ts && npm run typecheck && npm run lint`.
- [x] **Commit:** `git add web/src/creative/constraints.ts web/tests/creative-constraints.test.ts && git commit -m "feat(creative): enforce musical constraints and protected tie semantics"`.

## Task 3: Mutation Engine y generación acotada de candidatos

**Files:** Create `web/src/creative/operators.ts`, `web/src/creative/mutation.ts`; Test `web/tests/creative-mutation.test.ts`.  
**Interfaces:** Consume T1/T2, `rng`, `scaleNotes`, `clonePattern`. Produce:

```ts
export function proposeMutation(request: MutationRequest, current: Pattern, random: () => number): Pattern | null;
export function mutatePattern(request: MutationRequest): MutationResult;
export function generateCandidates(request: MutationRequest): MutationBatch;
```

Implementation decisions: propose single-step transformations in stable ascending index/order; include atomic gate swap (on/tie -> off + off -> on) to allow density exact rhythm changes; candidate repairs are part of the same atomic proposal. Pitch candidates use NOTES/scaleNotes and allowed octave, exclude same note/octave; bounded/free include chromatic choices; expression toggles on accent or slide; rhythm can on/off/tie, new tie only with upstream audible attack. For each proposal clone current, apply intended operator, repair only affected active steps and dependent ties, check original constraints after all repairs. No mutation of source, no rewrite tail. Protected fields checked even if operator did not directly target them. Reject proposals with no meaningful audible/expressive/gate effect (except coupled repairs). No forceDifferent fallback, no relaxation. To make reproducibility independent of object order, enumerate stable index, operator order pitch/octave/gate/gateSwap/accent/slide, select using PRNG; no random comparator sort. For one `mutatePattern`, at most 32 proposals total; stop once budget is exhausted or no eligible changes. Prefer increasing the number of changed positions; reject proposals reverting to fewer positions so iteration bounded and budget meaningful. All validation relative to original, not last intermediate. Use supplied seed for `mutatePattern`; `generateCandidates` loops four target slots × up to 32 attempts each, using `deriveSeed`; each attempt calls mutatePattern with child seed. Cap overall 4096 proposals (4×32×32). Zero intensity returns exactly one identity result with seed=request.seed, no changed steps, no warnings required; all locked nonzero returns [] plus ALL_LOCKED and/or NO_VIABLE_CANDIDATE, fewer than four reports INSUFFICIENT_VARIANTS. Reproducibility: batch recipe root seed, result.seed child seed; `mutatePattern({...batch.recipe, seed:result.seed})` reproduces result (validator accepts and strips the recognized version as defined in T1). Return pattern clones even for identity. `MutationResult` exceptions from T2, warnings stable; report warning when nonzero request cannot change safely. No unbounded retry.

- [x] **RED tests:** `creative-mutation.test.ts` with named assertions:

```ts
const a = generateCandidates(request), b = generateCandidates(request);
expect(JSON.stringify(a)).toBe(JSON.stringify(b));
expect(a.candidates).toHaveLength(4); // fixture with enough unlocked attacks
expect(new Set(a.candidates.map(c=>canonicalPatternKey(c.pattern))).size).toBe(4);
expect(a.candidates.every(c=>canonicalPatternKey(c.pattern)!==canonicalPatternKey(request.source))).toBe(true);
expect(mutatePattern({...request,seed:a.candidates[0]!.seed}).pattern).toEqual(a.candidates[0]!.pattern);
// zero preserves noncanonical source and inactive tail
expect(generateCandidates({...legacyRequest,intensity:0}).candidates[0]!.pattern).toEqual(legacyRequest.source);
expect(generateCandidates({...request,locks:allStepLocks}).candidates).toEqual([]);
expect(generateCandidates({...request,locks:allStepLocks}).warnings).toContain("ALL_LOCKED");
expect(generateCandidates(rhythmExact).candidates.some(c=>c.changedSteps.some(i=>c.pattern.steps[i]!.gate!==rhythmExact.source.steps[i]!.gate))).toBe(true);
for (const c of a.candidates) expect(assessCandidate(request,c.pattern).valid).toBe(true);
```

Fixtures: default 16 on C minor mix, rhythmExact alternates on/off with intensity 50 and no locks, legacy length7 + hidden noncanonical off/tie metadata + arbitrary tail; lock all indices 0..15. Tests: partial locks with only one modifiable pitch; length 1 & 5 triplet; all silent with density exact; one active attack with no available legal swap; 25% budget; strict/bounded/free; free produces at least one chromatic change over a fixed set of 64 seeds; bounded permits but does not force exceptions; zero does not change source; frozen input; same seed but different key order; no source/destination alias. Tests should check invariant not that all seeds achieve exact budget or four distinct results under constrained space.
- [x] **Run RED:** `npm test -- tests/creative-mutation.test.ts`.
- [x] **GREEN:** implement enumeration and bounded attempt algorithm above. Separate propose/repair from validator; use atomic swaps for density exact. Avoid expensive all-combinations search. Include deterministic test golden of complete batch for fixture+seed 42 once algorithm reviewed; from then onward changes require version bump or explicit compatibility decision. No persist/UI/codec change.
- [x] **Verify:** `npm test -- tests/creative-contracts.test.ts tests/creative-constraints.test.ts tests/creative-mutation.test.ts tests/generator.test.ts && npm run typecheck && npm run lint`.
- [x] **Commit:** `git add web/src/creative/operators.ts web/src/creative/mutation.ts web/tests/creative-mutation.test.ts && git commit -m "feat(creative): generate deterministic bounded pattern mutations"`.

## Task 4: Propiedades masivas y compatibilidad SEQ

**Files:** Create `web/tests/creative-properties.test.ts`, `web/tests/creative-codec.test.ts`. No production changes except reviewed bug fixes scoped to T1–T3 (coordinate with owner); use existing fixture files.  
**Interfaces:** Consume T1–T3 plus `encodeSeq`, `decodeSeq`, `parsePattern`, `normalize`, `resolveTies` existing. Produce regression suite, not new runtime features.

- [x] **RED coverage expansion:** `creative-properties.test.ts` exercise at least 1,000 distinct seeds (0..999) with deterministic fixture variation over length1..16, triplet, all-rest, all-on, circular ties, mixed, source noncanonical, locks, modes/policies, intensities 0/25/50/100. Freeze input or deep clone before calls; assert:

```ts
for (let seed=0;seed<1000;seed++) {
  const req = propertyFixture(seed); // deterministic cycle across cases, all policies/modes
  const before = JSON.stringify(req);
  const batch = generateCandidates(req);
  expect(JSON.stringify(req)).toBe(before);
  expect(batch.candidates.length).toBeLessThanOrEqual(4);
  for(const c of batch.candidates) {
    expect(parsePattern(c.pattern)).toEqual(c.pattern);
    expect(assessCandidate(req,c.pattern).valid).toBe(true);
    expect(c.changedSteps).toEqual(diffSteps(req.source,c.pattern));
    expect(c.changedSteps.length).toBeLessThanOrEqual(mutationBudget(req));
    expect(c.pattern.steps.slice(req.source.length)).toEqual(req.source.steps.slice(req.source.length));
    expect(c.pattern.length).toBe(req.source.length);
    expect(c.pattern.triplet).toBe(req.source.triplet);
  }
}
```

Independently calculate density, locked raw fields and audible tie pitch in test (reference implementation, not only assessCandidate), exception counts and no duplicates. Assert exact equality at intensity0, seed reproducibility for representative 32 seeds, bounded attempts by deterministic call-count or code review (no fake elapsed-time unit assertion). For `creative-codec.test.ts`: inspect actual `web/tests/codec.test.ts` fixture semantics before writing; use existing binary fixtures (not invented TD-3 output); `encodeSeq(decodeSeq(bytes), seqFirmware(bytes))` preserves bytes for fixtures previously passing; for accepted mutations `encodeSeq(decodeSeq(encodeSeq(p)))` byte equals `encodeSeq(p)` on codec-supported canonical patterns, and decoded musical fields equal canonical oracle per existing codec semantics. Include inactive tail and circular tie fixtures; if codec normalizes leading tie differently, preserve existing semantics and record warning/compatibility distinction rather than altering codec. If SEQ encodes a valid Bank v1 pattern in a different canonical form, disclose the format limitation and compare against that canonical form; do not rewrite the project. If a candidate cannot be encoded at all, add a deterministic eligibility regression and fix T2/T3 before accepting it. Do not alter codec semantics. Do not claim hardware-tested.
- [x] **Run:** `npm test -- tests/creative-properties.test.ts tests/creative-codec.test.ts tests/codec.test.ts`. These are new assertions against already implemented code: may pass initially, document GREEN-only regression tests; if a failure exposes an invariant, reproduce with minimal fixed seed first (RED), then patch domain only and rerun. No contrived failure just to satisfy TDD.
- [x] **Verify:** full `npm test`, typecheck, lint. Capture seeds/fixtures and pass count. No changing original golden expectations to mask regressions.
- [x] **Commit:** `git add web/tests/creative-properties.test.ts web/tests/creative-codec.test.ts && git commit -m "test(creative): exercise 1000 seeds and SEQ compatibility"` (if domain fix needed, commit separately with failing regression and review).

## Task 5: Sesión de exploración y aplicación atómica

**Files:** Create `web/src/creative-ui/session.ts`; Test `web/tests/creative-session.test.ts`.  
**Interfaces:** Consume T1–T3, `Project`, `PatternKey`, `cloneBank`, `clonePattern`, `commitHistory`, `moveHistory`. Produce pure session/application functions:

```ts
export type MutationConfig = Omit<MutationRequest,"source">;
export interface MutationSession {
  sessionId: string; sourceKey: PatternKey; source: Pattern; config: MutationConfig;
  batch: MutationBatch | null; selected: number | null; // null = original
  generation: number;
}
export type ApplyTicket = { sessionId: string; generation: number; sourceKey: PatternKey; sourceKeyText: string; candidateKeyText: string; destination: PatternKey; destinationKeyText: string; candidateIndex: number };
export function openMutation(project: Project, sessionId: string, sourceKey: PatternKey): MutationSession;
export function configureMutation(s: MutationSession, config: MutationConfig): MutationSession;
export function generateMutation(s: MutationSession): MutationSession;
export function selectCandidate(s: MutationSession, index: number | null): MutationSession;
export function isCurrentSource(s: MutationSession, project: Project, sessionId: string): boolean;
export function prepareApply(s: MutationSession, project: Project, sessionId: string, destination: PatternKey): ApplyTicket | null;
export function applyMutation(s: MutationSession, ticket: ApplyTicket, project: Project, sessionId: string): Project | null;
```

Default intensity 25, mode mixed, seed project.generator.seed, tonic/scale project.generator, Strict, no locks; open captures canonical snapshot (including tail), not a live reference. Config change clones and validates, increments generation, clears batch/selected; selecting candidate does not increment, but ticket validates current selected index. Generate explicit action creates batch and increments generation (selected null). Ticket returned only for valid changed candidate and matching current source/session, re-assess candidate before applying. No-op identity or destination already equals candidate -> null/no commit. Apply compares ticket generation, session, source and target fingerprints (canonical full strings), candidate index/key, and revalidates against current request. Clone bank, replace only destination; preserve generator/bpm/tone/etc. Ticket represents confirmation precondition; UI decides whether confirmation dialog needed and passes ticket only after confirmation. Never store session in Project or useProject. `isCurrentSource` only compares musical snapshot and session ID; unrelated timbre changes allowed. Opening another project discards session at UI level.

- [x] **RED tests:** use createProject and history APIs; `const oldText=projectText(project)`. Assertions:

```ts
const open = openMutation(project,"session-1","A");
const generated = generateMutation(open);
const chosen = selectCandidate(generated,0);
expect(projectText(project)).toBe(oldText);
expect(configureMutation(chosen,{...chosen.config,intensity:50}).batch).toBeNull();
const ticket = prepareApply(chosen,project,"session-1","B")!;
const applied = applyMutation(chosen,ticket,project,"session-1")!;
expect(applied.bank.patterns.B).toEqual(chosen.batch!.candidates[0]!.pattern);
expect(applied.bank.patterns.A).toEqual(project.bank.patterns.A);
const history = commitHistory(createHistory(project),applied,"mutación del patrón B");
expect(history.past).toHaveLength(1);
expect(projectText(moveHistory(history,"undo").current)).toBe(oldText);
expect(moveHistory(moveHistory(history,"undo"),"redo").current).toEqual(applied);
expect(applyMutation(chosen,ticket,project,"session-2")).toBeNull();
```

Tests `stale candidate never applies after external edit or reopen` (source edit, other session, changed policy, regenerated batch, selection changed); `overwrite requires current target snapshot` (target changed after ticket; reject even when source unchanged); `tone change is preserved` (new project tone, commit only destination); `zero intensity and already equal target create no edit`; `legacy Project v1 roundtrip preserves accepted pattern`; `no alias into candidate/source`; `cancel requires no commit` (session drop, history untouched). Include stale source at confirmation and invalid selected index.
- [x] **Run RED:** `npm test -- tests/creative-session.test.ts`.
- [x] **GREEN:** implement functions, reuse useProject later via `commit` callback rechecking ticket inside updater, no new storage. No hidden mutation. App can pass current session ID and current project, reject null. Use pure types; avoid Preact dependency for session tests.
- [x] **Verify:** `npm test -- tests/creative-session.test.ts tests/project.test.ts tests/draft.test.ts && npm run typecheck && npm run lint`.
- [x] **Commit:** `git add web/src/creative-ui/session.ts web/tests/creative-session.test.ts && git commit -m "feat(creative): add non-destructive mutation session and atomic apply"`.

## Task 6: Transporte A/B cuantizado, sin alterar DSP

**Files:** Create `web/src/creative-ui/audition-route.ts`, Test `web/tests/creative-audition.test.ts`; Modify `web/src/synth.ts`, `web/tests/chain.test.ts` (regression of normal transport).  
**Evidence:** synth.start resets position, `advance()` resolves next via selected/chain/cued; `playNext()` schedules current + next step for slide/tie; scheduler lookahead can commit next position before audible `onStep`. Never overwrite `synth.patterns[key]` in place for preview: would change already-sounding pattern mid-loop. `synth.stop()` invalidates pending async start via startToken and clears timers. App's layout effect owns normal A–D array. No new AudioContext, no duplicating DSP.

**Interfaces:** new route helper consumed by AcidSynth; exact contract:

```ts
export type AuditionTarget = { id: string; pattern: Pattern }; // id unique per generation and selected candidate, immutable snapshot
export type RouteChoice = { kind: "normal"; pi: number } | { kind: "audition"; target: AuditionTarget };
export interface AuditionRoute { active: AuditionTarget | null; pending: RouteChoice | null }
export function requestAudition(route: AuditionRoute, target: AuditionTarget | null, returnIndex: number): AuditionRoute;
export function atPatternBoundary(route: AuditionRoute, normalNext: number): { route: AuditionRoute; choice: RouteChoice };
```

Add to AcidSynth public methods `setAudition(target: AuditionTarget | null, returnIndex: number): void`; `onAuditionStep: (step: number, id: string | null) => void` initialized no-op; `clearAudition(): void` clears active/pending/desired and is called when opening project/unmount (after stop). `requestAudition` clones target and `setAudition` delegates to it; while stopped update desired target, start begins requested audition if any. During playback route pending latest wins at next unscheduled boundary; when active no pending repeats same immutable target. On exit choose valid normal returnIndex (0..3) and resume saved/current chain preference from that slot. `stop` cancels pending, retains last desired target for intentional restart unless clearAudition; normal stop unaffected. Store route identities/snapshot in scheduled position, not by replacing an array index; ensure `playNext` reads next step from chosen route at the scheduling boundary (ties/slides semantics inherited, no new DSP). `onStep` normal callbacks unchanged outside preview; audition uses `onAuditionStep` with id and step via same timer/at, clear audition cursor on return/stop. Keep existing `patterns` normal only and `nextPosition` API unchanged. RenderOffline creates separate synth with no audition state, ordinary MIDI/WAV/SEQ export always confirmed. If shortened normal pattern during playback, retain existing behavior; audition snapshots do not shrink. If delayed browser tick skips boundaries, transition once on eligible advance, do not replay obsolete queue.

- [x] **RED tests:** pure route assertions and fake-clock/scheduler seam. Existing tests use pure `nextPosition` and synth helpers; expose an internal pure position transition seam if needed (same function used by advance; no test-only duplicate scheduler). Named test `queued boundary and cancellation keep immutable route`:

```ts
let route: AuditionRoute = {active:null,pending:null};
const target = {id:"g1-B1",pattern:clonePattern(source)};
route = requestAudition(route,target,0);
expect(route.active).toBeNull();
let b = atPatternBoundary(route,1);
expect(b.choice).toMatchObject({kind:"audition",target:{id:"g1-B1"}});
route = requestAudition(b.route,{id:"g1-B2",pattern:other},0);
expect(route.active?.id).toBe("g1-B1");
expect(atPatternBoundary(route,1).choice).toMatchObject({kind:"audition",target:{id:"g1-B2"}});
route = requestAudition(route,null,2);
expect(atPatternBoundary(route,1).choice).toEqual({kind:"normal",pi:2});
expect(atPatternBoundary({active:null,pending:null},3).choice).toEqual({kind:"normal",pi:3});
```

Additional integration assertions via pure position seam: pattern length 7, select new target at step3 -> current 3..6 use old, next step0 uses new; request after next position already committed -> next eligible boundary not rewrite; active snapshot survives mutation of caller object; two rapid requests last wins; cancel before entering -> normal return slot; cancel active -> current finishes, normal starts; cue/chain normal unchanged for length1, mixed triplet, chain A→D wrapping, loop selected; clear on stop/project switch; next step passed to schedule is from correct route. Verify no extra pattern enters A–D export. Where WebAudio unavailable in Vitest, test route/advance with fake transport and run actual playback in T7/T8 manual checks; do not claim sound verified from helper tests alone.
- [x] **Run RED:** `npm test -- tests/creative-audition.test.ts tests/chain.test.ts`.
- [x] **GREEN:** integrate route at boundary inside `advance`, preserve normal `selected`, `chain`, `cued` semantics and `synth.patterns` as authoritative for ordinary mode; do not change `schedule` DSP implementation. Ensure `tick` reads length/duration of route active at current scheduled position; `playNext` reads next step through route-aware accessor; avoid infinite loop on length1. Capture audition id in closure of step indication (don't read mutable current route when timer fires). Stop cancels all queued indications and resets audio per existing implementation. For async start, use existing token. `clearAudition` must not leave invalid indices.
- [x] **Verify:** `npm test -- tests/creative-audition.test.ts tests/chain.test.ts tests/synth.test.ts tests/render.test.ts tests/dsp.test.ts tests/worklet.test.ts && npm run typecheck && npm run lint`.
- [x] **Commit:** `git add web/src/creative-ui/audition-route.ts web/src/synth.ts web/tests/creative-audition.test.ts web/tests/chain.test.ts && git commit -m "feat(audio): audition immutable candidates at pattern boundaries"`.

## Task 7: Panel MUTATE e integración de usuario

**Files:** Create `web/src/creative-ui/mutation-panel.tsx`, `web/src/creative-ui/mutation-panel.css`; Modify `web/src/app.tsx`; Test `web/tests/creative-panel.test.ts` (pure view model and interactions exposed by session), `web/tests/creative-session.test.ts` if needed.  
**Interfaces:** consume T1–T3, T5, T6. Produce a controlled component and pure view model (no new state store, no new UI dependency):

```ts
export interface MutationPanelProps {
  session: MutationSession;
  sourceKey: PatternKey;
  destination: PatternKey;
  currentSourceValid: boolean;
  soundingId: string | null;
  pendingAudition: boolean;
  onSourceChange: (key: PatternKey) => void;
  onConfigChange: (config: MutationConfig) => void;
  onGenerate: () => void;
  onSelect: (candidateIndex: number | null) => void;
  onDestinationChange: (key: PatternKey) => void;
  onApply: () => void;
  onCancel: () => void;
}
export function MutationPanel(props: MutationPanelProps): JSX.Element;
export function mutationPanelState(session: MutationSession, currentSourceValid: boolean): { canApply: boolean; candidateCount: number; changedSteps: number[]; outsideScaleSteps: number[]; densityDelta: number; warnings: string[] };
```

`mutationPanelState` in `creative-ui/session.ts` (T5 completed first). `canApply` true iff current source valid, selected result exists, changedSteps not empty. Actual apply ticket still revalidates destination/no-op. Use existing Preact controls/panel styling and current screen conventions, not a second full app. Confirm `Screen` union/menu in `app.tsx` at implementation. Add menu entry `MUTATE` near generator/pattern operations in both panel layouts; label in Spanish with existing panel convention. Source/destination default selected slot; change source replaces session, resets locks and candidate selection; changing destination invalidates outstanding overwrite ticket. Panel must not block audio controls needed for A/B; reuse existing PLAY/STOP, no independent audio context. If screen navigation or unmount closes MUTATE, execute cancel. Explicitly stop and clear preview on any successful project open, including recovery and new project; invalidate pending ticket before async replacement, use actual session ID change as fallback. Ordinary undo/redo, generation, import or edit while preview invalidates stale source and routes back to original current project (not stale snapshot). Exports always use `current.bank`, not preview; indicate `Vista previa — no guardada`. For source edit invalidation, close panel or show `El patrón cambió; volvé a generar` and create fresh session from current pattern only on explicit generation/selection; never silently apply old candidate.

UI requirements:

| Control | Interaction / default |
|---|---|
| Source A–D, destination A–D | Source switch captures current; destination default source; confirmation for other slot |
| Intensity | Range 0–100, default 25, show budget and actual changed count |
| Mode | Ritmo / Melodía / Expresión / Mixto (default) |
| Seed | Numeric uint32, input validation and optional next seed `(seed + 1) >>> 0`; no automatic regeneration |
| Creative presets | Strict / Experimental / Free; preset buttons set both policies; independent advanced harmony/density selectors with bounds visible |
| Tonic / scale | Defaults from project generator; changing here never changes project generator settings |
| Lock grid | 16 numbered positions, inactive tail disabled; per-step toggle and explicit field toggles pitch/gate/accent/slide; step lock overrides group UI, unlocking step restores no hidden permission; accessible pressed state and text |
| Generar | Explicit; shows up to four candidates + original A; regenerate on config change only by explicit action |
| A/B audition | Original vs selected B1..B4; changed positions, exceptions and density delta; queued vs sounding indication; PLAY/STOP existing |
| Aplicar / Cancelar | Aplicar disabled when stale, no candidate or identity; one project commit; Cancelar/Escape returns without edits; confirm overwrite into other slot |
| Recipe | Optional `Copiar receta` with snapshot, seed, effective policy, locks, algorithm version; if implemented use clipboard failure handling and no persistence |

No change to actual bank from preview. App uses `synth.setAudition` from selection effect/action with immutable candidate ID `sessionId:generation:index` (original index `A`); separate audition cursor state, no fake `PATTERN_KEYS` mapping. `synth.patterns` always normal A–D from existing layout effect. On Apply, call `prepareApply` using latest project and actual session ID, confirm if destination differs, then call `commit(p => applyMutation(s,ticket,p,sessionId) ?? p, "mutación del patrón X")`. Recheck latest session/config/ticket immediately before commit (do not use stale closures). If ticket invalid, no commit and show warning. Close preview, restore destination via normal slot selection/route at next boundary. If selection is identical, no history entry. No edits to `Project`, parser, project-storage.ts or draft schema. Reuse existing persistence and history. Use app's existing error handling and no unhandled promises.

- [x] **RED tests:** pure `mutationPanelState` tests: no batch => canApply false/count 0; valid selected changed => true, changed steps/exceptions and delta match result; original selected => false; stale => false; 0% identity => false; bounded exceptions display positions and signed delta; insufficient candidates warnings preserved. Test via `session` functions that toggling locks/config invalidates batch; source selection resets destination/locks; simulate edit of source and confirm stale path; test no project changes when audition selected. Add named tests in `creative-panel.test.ts` with exact assertions:

```ts
expect(mutationPanelState(open,true).canApply).toBe(false);
expect(mutationPanelState(chosen,true).changedSteps).toEqual(chosen.batch!.candidates[0]!.changedSteps);
expect(mutationPanelState(chosen,true).outsideScaleSteps).toEqual(chosen.batch!.candidates[0]!.exceptions.outsideScaleSteps);
expect(mutationPanelState(chosen,false).canApply).toBe(false);
expect(mutationPanelState(selectCandidate(chosen,null),true).canApply).toBe(false);
```

These pure tests do not substitute for mounted component tests. Existing repo has no verified DOM test harness; do not add framework unless agreed. Use actual browser manual acceptance below, or existing browser tooling if available. Record manual steps and results, not fabricated screenshots.
- [x] **Run RED:** `npm test -- tests/creative-panel.test.ts tests/creative-session.test.ts`.
- [x] **GREEN:** implement view model, controlled panel, CSS and app integration. Buttons semantic, labels associated, aria-pressed for locks and candidates, visible focus, keyboard escape, no color-only information, error/status text announced via aria-live polite. Use grid responsive at 360 CSS px, no horizontal page scroll, labels visible on both themes and orientation. Keep ordinary editor untouched when mode closed. Preserve chain preference while audition route loops. No UI redesign or feature expansion.
- [x] **Verify automated:** `npm test -- tests/creative-panel.test.ts tests/creative-session.test.ts tests/creative-audition.test.ts tests/panel-themes.test.ts tests/project.test.ts tests/draft.test.ts && npm run typecheck && npm run lint && npm run build`.
- [ ] **Verify browser flow:** start `npm run dev -- --host 127.0.0.1` desktop, production preview HTTPS/localhost for offline checks. Open MUTATE on generated and imported pattern; change presets and locks; generate at 0/25/100; listen A then B, switch rapidly while playing and observe actual boundary; cancel during playback and verify source unchanged, original restored, chain preference preserved; apply to source then undo/redo once; apply to B from A with confirmation reject/accept; check export uses only confirmed pattern; change config after preview => stale candidate gone; edit source via ordinary UI/undo => cannot apply stale candidate; open another project during playback => preview stops; test keyboard-only and touch portrait, all supported themes. Check session recovery (apply, wait for recoverable draft indicator, reload/recover); cancel without commit does not create a mutation draft. Record pass/fail with device/browser/version and concrete deviations. If manual access unavailable, mark pending; do not close release gate. — **PARCIAL**: 28 PASS automáticos/headless; PENDING táctil real, Android de referencia y escucha por oído (ver docs/verification/2026-11-28-a1-verification.md)
- [x] **Commit:** `git add web/src/creative-ui/mutation-panel.tsx web/src/creative-ui/mutation-panel.css web/src/creative-ui/session.ts web/src/app.tsx web/tests/creative-panel.test.ts web/tests/creative-session.test.ts && git commit -m "feat(ui): integrate Creative Lab mutation workspace"`.

## Task 8: Quality gate, performance y preparación v0.3.0

**Files:** Create `web/tests/creative-benchmark.test.ts` and a Vite dev-only browser runner `web/creative-benchmark.html` + `web/src/creative-ui/benchmark.ts` (not included in production PWA); Create `docs/superpowers/verification/2026-11-28-a1-verification.md`, `docs/releases/v0.3.0.md`; Modify `web/package.json`, `web/package-lock.json`, `README.md`, existing `CHANGELOG.md` if present (otherwise create).  
**Interfaces:** consume `generateCandidates`, validated fixture factory, existing npm scripts; deliver repeatable performance evidence, AC traceability, release notes, clean candidate commit. Do not create tag or publish release without separate explicit approval. `benchmark.ts` exposes `runMutationBenchmark(requests: MutationRequest[], warmups: number, samples: number): { p50: number; p95: number; max: number; candidateCounts: number[] }` using performance.now; benchmark is diagnostic, not normal CI timing assertion. Use 20 warmups, 200 samples, nearest-rank sorted durations; vary seed via fixed seed series. Exact fixtures: representative length16 from existing `generate` with C minor, acid-techno, density0.7, seed42, intensity50 mixed Strict, no locks; restrictive length16 from same source, 14 step locks, intensity100 mixed Experimental. Freeze initial snapshot. Generate four candidates in representative case with fixed seeds (if some lack 4 report count distribution, use additional unconstrained fixture with all on for capacity check); restrictive case may return fewer. Avoid measured allocation of fixture creation. Run on recorded physical Android Chrome before AC12 pass; desktop only preliminary. If >100 ms profile enumeration/validation and optimize without weakening invariants; preserve golden outputs or explicitly approve new version before changing algorithm. Do not time wall-clock user gestures or benchmark under mocked timers.

- [x] **Tests/verification:** add deterministic test of nearest-rank p95 with synthetic durations 1..200 => 190; warmups excluded, input unchanged, sample count 200. Run `npm test -- tests/creative-benchmark.test.ts` and document actual RED/GREEN for percentile utility; real-device timing run outside CI. Capture console JSON and device/browser/build. For offline test, install/open production PWA once online, then disable network, reload, generate/preview/apply/export and inspect network; no new network dependency. If device/browser unavailable, mark AC12 or offline test BLOCKED with owner and exact steps to close.
- [ ] **Regression gate:** from repository root, `cd web && npm ci && npm run typecheck && npm run lint && npm test && npm run build`; inspect exit codes and test counts; execute legacy fixture suites and confirm generator golden unchanged. If Python files/contract touched (should not be), run baseline Python gates per repo README too and flag scope deviation. Verify `git diff --check`, `git status --short`, compare with base (`git diff --stat b124dcf1f365c166213e20d07625b5207a9f1e0b...HEAD`). No tests skipped to force pass. Run manual checks T7 and regression ordinary play/chain/length change, export MIDI/WAV/SEQ, save/open/recover, touch/keyboard. Report native DSP fallback separately from worklet if testable. No hardware validation claim: SEQ/SysEx format compatibility only; actual TD-3 transfer is outside A1. — **PARCIAL**: gate npm verde; pruebas manuales de regresión en navegador no repetidas en T8 (cubiertas por evidencia T7); táctil y Android pendientes
- [x] **Review:** invoke `superpowers:requesting-code-review` for whole branch, verify spec coverage and risk focus. If reviewer unavailable, document self-review instead of independent review. Invoke `superpowers:verification-before-completion` and rerun affected gates after fixes. Fix all blockers before declaring release ready. Keep AC matrix in verification report with PASS/FAIL/BLOCKED, test IDs and raw logs references; objective numerical criteria not self-certified without measurements.
- [x] **Docs/version:** update README usage (MUTATE → source → policy/locks → Generar → A/B → Aplicar), mention exact intensity budget and off-scale tolerance definition, Project/Bank v1 unchanged, candidate transient, SEQ hardware limitations and no direct TD-3 validation. Bump app semver to 0.3.0; synchronize package-lock via `npm version 0.3.0 --no-git-tag-version` in web/ (if package already bumped, inspect and adjust lock only; do not create tag). Check existing UI about/version source and ensure correct display. Release notes: Added (mutation, modes, locks, policies, batch, A/B, apply/history); Changed (new secondary panel); Compatibility (legacy generator/Project/Bank/SEQ); Limitations (no library/crossover/arrangement yet, no hardware validation, preview not persistent). Use proposed version only after confirming tag availability. Update changelog without rewriting previous history.
- [x] **Final verify:** rerun all npm gates after version bump; check install reproducibility; confirm `git diff --check` and no unexpected lock dependencies. Finalize verification report with exact final tree/commit, test commands/counts, performance measurement and any blockers. Do not claim p95 passed if reference mobile not measured. Commit docs/version and evidence; if report records final commit, use tested pre-doc source SHA plus final docs commit and note no code changed. `git add` only named files; `git commit -m "chore(release): prepare AcidLab-303 v0.3.0 Creative Lab"`.
- [ ] **Handoff:** open proposed PR only on explicit permission; provide PR description and verification report otherwise. Do not merge, push, create tags/releases, alter CI credentials, or delete branches automatically. After approved PR merge and confirmed release gates, operator creates annotated tag `git tag -a v0.3.0 -m "AcidLab-303 v0.3.0 - Intelligent Pattern Mutation"` on approved main commit, pushes tag, creates draft `gh release create v0.3.0 --verify-tag --draft --notes-file docs/releases/v0.3.0.md`, reviews artifacts and publishes. Commands are instructions for operator, not current authorization. If v0.3.0 already exists, stop and reconcile SemVer. — **PENDIENTE (operador)**: no ejecutado; requiere PR aprobado, merge y cierre de bloqueos

---

## Acceptance traceability — A1

| Acceptance | Task/test evidence required |
|---|---|
| A1-AC01 | T1 seed derivation + T3 batch JSON golden and same request; T4 reproducibility |
| A1-AC02 | T3 zero preserves noncanonical input; T5 identity no history; T7 UI |
| A1-AC03 | T2 budget and diff; T3/T4 property suite |
| A1-AC04 | T2 tail invariants; T3/T4 short length and triplet |
| A1-AC05 | T2 locked circular tie/upstream; T3 repairs; T4 independently evaluated locks |
| A1-AC06 | T3 all locked/no viable bounded termination; T7 warning |
| A1-AC07 | T2 melody mode; T3/T4 strict scale and unchanged gate/expression |
| A1-AC08 | T2 density count; T3 atomic gate swap; T4 independent density |
| A1-AC09 | T5 atomic apply/history; T6 queued preview; T7 manual cancel/draft/undo |
| A1-AC10 | T4 canonical roundtrip and bytes of legacy fixtures; T7 export confirmed |
| A1-AC11 | T4 >=1,000 seeds + independent invariants, frozen inputs |
| A1-AC12 | T8 benchmark physical reference p95 <=100 ms, four candidates, offline check |
| A1-AC13 | T2 bounded 2 vs 3 new out-of-scale; T3/T4 chromatic exploration |
| A1-AC14 | T2 bounded ±1 vs 2; T4 properties |
| A1-AC15 | T2/T3 free with locks; T4 properties |
| A1-AC16 | T1/T3 recipe replay; T5 stale ticket/config; T7 invalidate UI |
| A1-AC17 | T2 exceptions; T5 non-destructive; T7 display actual exceptions before commit |

Functional coverage: F01 T1/T5/T7; F02 T2/T3/T7; F03 T2/T3/T7; F04 T2/T3/T7; F05 T1/T2/T3/T7; F06 T1/T3/T4; F07 T5/T6/T7; F08 T4/T5/T7. Future A2 and A3 requirements deliberately excluded.

## Deliverables and completion criteria

1. Reviewed local branch with one commit per task (extra fixes separately traceable); new creative modules and tests, integrated MUTATE panel, no unrelated refactor.
2. Versioned `mutation-v1` pure engine and recipe; validated policies independent of presets; compatibility with legacy generator and Bank v1.
3. Verification report mapping all 17 criteria, real-device benchmark, browser/manual evidence, quality commands and exact source revision. All tests passing and no unresolved release blockers; if reference device is unavailable, keep release candidate pending, not falsely green.
4. README, changelog, draft release notes v0.3.0. No deployment/tag/publish unless separately authorized.

### Agent handoff template (copy per task)

```text
Implement Task N only from docs/superpowers/plans/2026-11-28-a1-pattern-mutation-plan.md.
Read docs/superpowers/specs/2026-11-28-creative-lab-design-v1.1.md, Global Constraints,
Review Focus, your task Interfaces and prerequisite commits. Use superpowers:test-driven-development.
Confirm base/worktree, record RED and GREEN, do not change approved scope or neighboring contracts.
Report changed files, commit SHA, test commands/exit codes, acceptance IDs covered, deviations and blockers.
Return to coordinator for independent review. No remote push, merge, tag or release.
```

## Plan self-review

- Spec coverage: A1-F01..F08 and A1-AC01..AC17 mapped; global policies and no A2/A3 scope creep. Two historical docs from design v1.1 state pending approval; user explicitly approved after creation, recorded above.
- Contracts: T1 shared `MutationRequest`, `MutationRecipe`, `MutationBatch`, `MutationResult`; T2 validator consumed by T3/T4/T5; T5 owns candidate/session ticket; T6 owns audio route; T7 composes both. No new Bank/Project fields. Test-only helpers may be implemented with fixtures provided in T1; named fixture variables in assertion snippets are descriptions to instantiate, not production APIs.
- Review focus: circular ties T2, legacy noncanonical T2/T3, stale selection T5, scheduler boundary T6, target confirmation T5/T7. Explicit mobile measurement and no false PASS.
- Scope/limitations: read-only source inspection at audited SHA; no local checkout, no actual implementation, no baseline/test/benchmark run in this planning session. Tests are planned assertions, not executed results. Review is self-review; no independent agent performed it. Source paths verified; exact CSS/layout and test fixture shapes to confirm at execution. Reference mobile choice and initial defaults, algorithm proposal strategy, preview/overwrite semantics and versioned file paths are implementation decisions documented for review, not already measured or built.
- Gate: review and approve this plan before running `subagent-driven-development` or `executing-plans`. A1 only. No automatic repository changes.
