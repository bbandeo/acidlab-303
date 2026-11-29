# AcidLab-303 — Creative Lab

**Estado:** revisión v1.1 — pendiente de aprobación (no es un plan de implementación)  
**Fecha:** 2026-11-28  
**Base auditada:** `b124dcf1f365c166213e20d07625b5207a9f1e0b` (rama `v0-2-0`)  
**Destino sugerido:** `docs/superpowers/specs/2026-11-28-creative-lab-design.md`

## 0. Cambios de revisión v1.1

Decisiones del artista: control semiautomático; excepciones creativas configurables; biblioteca global compartida entre proyectos; arreglo monofónico; algoritmos deterministas sin IA externa. Las tres últimas restricciones no implican sincronización cloud ni un motor de evolución autónoma. Se reemplaza el diseño previo de biblioteca por proyecto. Las políticas de excepción y el mecanismo de portabilidad siguientes son propuestas técnicas pendientes de aprobación, no decisiones expresas del usuario. Los límites numéricos son objetivos iniciales no medidos.

## 1. Intención y alcance

El artista genera o importa un patrón, explora variaciones relacionadas, selecciona o cruza las más interesantes y las transforma en un arreglo reproducible. El control creativo permanece en el usuario. El producto sigue siendo un instrumento local-first orientado al acid, no un DAW generalista.

| Release propuesta | Capacidad | Resultado autónomo |
|---|---|---|
| v0.3.0 | Intelligent Pattern Mutation | Variar cualquier patrón de entrada, preservando sus restricciones |
| v0.4.0 | Pattern DNA & Evolution | Biblioteca de candidatos, genealogía y cruce de patrones |
| v0.5.0 | Generative Arrangement | Arreglo monofónico finito con reglas reproducibles y exportación |

No objetivos: LLM, backend obligatorio, cuentas, colaboración cloud, nuevas voces polifónicas, secuenciación multipista, cambios al protocolo hardware ni validación de SysEx dentro de estos hitos. No se alterará Bank v1, el codec SEQ ni el comportamiento del generador heredado para una semilla existente.

## 2. Evidencia y alternativas

Fuentes del commit auditado (usar el SHA como referencia fija):

- [domain.ts](https://github.com/bbandeo/acidlab-303/blob/b124dcf1f365c166213e20d07625b5207a9f1e0b/web/src/domain.ts): Step, Pattern, Bank, parsePattern, clonePattern, normalize, resolveTies. Bank exige A–D y 16 pasos; length 1–16, triplet booleano; note cromática, octave -1/0/1, gate on/off/tie.
- [generator.ts](https://github.com/bbandeo/acidlab-303/blob/b124dcf1f365c166213e20d07625b5207a9f1e0b/web/src/generator.ts): rng Mulberry32, scaleNotes, estilos, generación determinista de banco; variaciones actuales especializadas B/C/D.
- [project.ts](https://github.com/bbandeo/acidlab-303/blob/b124dcf1f365c166213e20d07625b5207a9f1e0b/web/src/project.ts): Project v1, validación y serialización, historial de snapshots limitado a 100 entradas; el parser reconstruye campos conocidos y descartaría metadata añadida sin tratamiento explícito.
- [use-project.ts](https://github.com/bbandeo/acidlab-303/blob/b124dcf1f365c166213e20d07625b5207a9f1e0b/web/src/use-project.ts): commit, move, open, markSaved y persistencia asíncrona de borradores.
- [project-storage.ts](https://github.com/bbandeo/acidlab-303/blob/b124dcf1f365c166213e20d07625b5207a9f1e0b/web/src/project-storage.ts): borradores IndexedDB y upgradeDraft.
- [synth.ts](https://github.com/bbandeo/acidlab-303/blob/b124dcf1f365c166213e20d07625b5207a9f1e0b/web/src/synth.ts): AcidSynth, nextPosition, stepLength, pairSwing, renderOffline con lista de patrones y repeticiones.
- [midi-file.ts](https://github.com/bbandeo/acidlab-303/blob/b124dcf1f365c166213e20d07625b5207a9f1e0b/web/src/midi-file.ts): encodeSmf acepta lista y swing, usa duración gate propia; no asumir equivalencia exacta del gate MIDI y WAV.
- [codec.ts](https://github.com/bbandeo/acidlab-303/blob/b124dcf1f365c166213e20d07625b5207a9f1e0b/web/src/codec.ts): encodeSeq, decodeSeq y encodeSysex.

Alternativas: (1) extender Bank y generador directamente: menor costo inicial, viola la separación del contrato de hardware y obliga a gestionar más estado en el banco; (2) dominio creativo puro separado integrado al proyecto: opción recomendada, permite pruebas, reutilización y migración explícita; (3) motor evolutivo autónomo con optimización multiobjetivo o IA: más exploración, pero mayor costo, opacidad y pérdida de control, fuera de alcance inicial.

## 3. Arquitectura transversal

Monolito modular TypeScript en `web/`, Preact + Vite + Vitest. Dependencias hacia el dominio, nunca hacia UI o DSP. Propuesta de módulos (nombres orientativos):

```
web/src/creative/
  mutation.ts           # A1: operadores y restricciones
  random.ts             # semillas derivadas y versionado de algoritmos
  fingerprint.ts        # A2: identidad musical canónica
  metrics.ts            # A2: descriptores y similitud
  crossover.ts          # A2: herencia y selección de segmentos
  lineage.ts            # A2: catálogo inmutable y DAG
  library.ts            # A2: contratos y operaciones del catálogo global
  arrangement.ts        # A3: modelo de escenas y reglas
  compile.ts            # A3: expansión finita, eventos/orden reproducible
  types.ts              # contratos creativos; sin import de UI
web/src/creative-ui/    # vistas y controles; usa useProject y servicio de biblioteca
web/src/creative-storage/ # A2: adaptador IndexedDB, backup y merge
```

`domain.ts` sigue siendo autoridad del formato musical. `generator.ts` aporta rng y scaleNotes; no cambiar el consumo de aleatoriedad de generate(). La aplicación usa `useProject.commit` al aceptar cambios y el motor de audio como adaptador para escuchar. UI y persistencia no forman parte del algoritmo. Los candidatos temporales nunca escriben el proyecto sin confirmación. La exportación de un patrón seleccionado usa el codec existente.

Contratos de diseño (pseudotipos, no código final):

```
MutationRequest = { source: Pattern; seed: uint32; intensity: 0..100;
  mode: rhythm | melody | expression | mixed; locks: FieldLock[];
  policy: CreativePolicy }
CreativePolicy = { harmony: { mode: strict | bounded | free; tonic; scale; maxNewOutsideScale? };
  density: { mode: exact | bounded | free; maxDelta? } }
MutationResult = { pattern; changedSteps; exceptions: { outsideScaleSteps; densityDelta };
  warnings; algorithmVersion; seed }
PatternNode = { id; pattern; parents: NodeId[]; operation; seed?;
  algorithmVersion?; recipe?; createdAt; label?; favorite?; archived? }
GlobalLibrary = { format: acidlab-library; version: 1; nodes: PatternNode[] }
ProjectCreative = { embeddedNodes: PatternNode[]; slotOrigins: Partial<Record<PatternKey, NodeId>> }
Arrangement = { id; seed; sections: Section[] }
Section = { id; name; entries: { nodeId; repetitions }[];
  repeatCount; rule?: { everyN; intensity; mode; locks; policy } }
CompiledArrangement = { occurrences: { pattern; sourceNodeId; sectionId; startTick; durationTicks }[];
  totalTicks; seed; algorithmVersion }
```

IDs opacos de nodos no son hashes de música; dos nodos con contenido igual y procedencia diferente pueden existir. Los snapshots de patrones son inmutables a nivel de dominio. El fingerprint excluye metadata y pasos fuera de length; incluye length, triplet y significado audible de los pasos. Comparar contenido canónico además de hash para deduplicación. Nunca utilizar Math.random, reloj, orden de objetos o UUID como fuente de decisiones musicales. La versión del algoritmo y los parámetros quedan explícitos; no se promete reproducibilidad cruzada entre versiones sin conservar algoritmo o resultado materializado.

### Persistencia y compatibilidad

A1: opciones, locks y candidatos son temporales; confirmar reemplaza un slot en una sola transacción. El patrón aceptado persiste en Project v1; copiar receta completa (snapshot fuente, semilla, versión, política efectiva y locks) es opcional, sin restauración de preview tras recarga. No implementar biblioteca global antes de A2.

A2: la biblioteca global es un catálogo local compartido por todos los proyectos del mismo origen y perfil del navegador, persistido mediante IndexedDB, independiente de `useProject`. No implica sincronización entre dispositivos, perfiles u orígenes. Los patrones y relaciones de genealogía son inmutables; favoritos, nombres y archivo son metadata mutable del catálogo, no del patrón. Se introduce un formato de biblioteca independiente v1 y Project v2 con snapshots de procedencia utilizados por el proyecto. Las operaciones de catálogo no forman parte de undo/redo de un proyecto; una carga a slot copia el patrón y registra origen en una transacción de proyecto. La edición del slot invalida su referencia de origen exacto si cambia el snapshot. El proyecto no depende de que exista el catálogo para reproducir ni exportar. Guardar proyecto incluye el cierre transitivo de los nodos de procedencia referenciados y, desde A3, del arreglo; no incluye toda la biblioteca global. Abrir un proyecto no importa nodos automáticamente al catálogo: ofrecer incorporación explícita. El cierre embebido es una copia histórica, no un espejo de favoritos/nombres vivos. Proyectos legacy sin procedencia migran con metadata vacía; Bank v1 intacto.

A3: Project v3 incluye arreglo y snapshots de sus dependencias; las referencias apuntan al ID de un snapshot embebido. Cambios de metadata global no modifican proyectos. Proporcionar exportación explícita Bank v1 o Project v1 sin datos creativos con advertencia. Lectores viejos rechazan versiones nuevas; validar estructura, referencias, límites y ciclos antes de sustituir estado; migrar sin alterar el original. Actualizar recuperación de borradores y baseline canónica conjuntamente. Versiones de proyecto y biblioteca independientes de SemVer de aplicación.

Biblioteca global: un store transaccional para nodos y metadata (la separación física en stores queda al implementador), identificadores opacos, validación de cierre de padres, importación/exportación JSON completa, merge idempotente por ID y contenido inmutable. Si mismo ID tiene distinto patrón/procedencia inmutable, rechazar el lote completo y explicar el conflicto; metadata existente se conserva en merge, salvo reemplazo explícito futuro. Si mismo fingerprint pero IDs distintos, conservar ambos tras aviso; no fusionar genealogías por hash. Límites iniciales: 256 nodos globales incluidos archivados, 256 nodos embebidos por proyecto, 4 candidatos temporales. Alta/importación que supera capacidad falla atómicamente. Usar transacciones read-write para validar contra el estado actual; refrescar vista ante cambios de otras pestañas y manejar cuota/error sin publicar éxito falso. MVP: archivar/desarchivar en lugar de borrado físico de nodos; no romper padres, proyectos cerrados ni backups. Purga/compactación global queda fuera de alcance hasta diseñar referencias y recuperación. Backup/restore por archivo manual; advertir que borrar datos del sitio borra el catálogo, y no almacenar el catálogo en archivos de proyecto completos. Los snapshots embebidos permiten recuperar las ideas usadas desde el archivo de proyecto mediante incorporación explícita, aun sin el catálogo original.

## 4. Hito A1 — Intelligent Pattern Mutation (v0.3.0)

**Problema:** las variaciones automáticas actuales nacen del generador, no de una idea importada/editada con restricciones elegidas por el artista.

### Especificaciones funcionales

- A1-F01. Seleccionar cualquier slot A–D, incluidos importados. El patrón original es snapshot; longitud, tresillo y pasos fuera de la longitud activa son invariantes.
- A1-F02. Modos: ritmo (gate y reparaciones canónicas necesarias), melodía (nota/octava de pasos on, ties dependientes), expresión (accent/slide en on), mixto. No cambiar duración, BPM ni timbre. En ritmo, al activar un paso asignar nota conforme a la política armónica efectiva; no modificar pitch de pasos on que permanecen on salvo reparación explícitamente documentada.
- A1-F03. Intensidad 0–100 define presupuesto máximo de posiciones activas modificadas: floor(intensity * length / 100), incluido todo efecto de reparación canónica; a 100 puede cambiar todo, no tiene obligación de hacerlo. Mostrar número real y diferencia. Cero es identidad exacta, incluso en patrón no canónico.
- A1-F04. Locks por paso completo o grupo de campos (pitch = note+octave, gate, accent, slide). Validar después de resolver dependencias de ties; ninguna reparación puede modificar un campo bloqueado, ni el pitch audible de un tie bloqueado. Si es imposible, descartar el candidato y devolver aviso. Preservar campos bloqueados incluso si son silenciosos. No modificar pasos inactivos.
- A1-F05. Política armónica strict/bounded/free y densidad exact/bounded/free, configurables de forma independiente. Strict: ninguna nueva nota fuera de escala; bounded: hasta N nuevas posiciones de ataque fuera de escala (entero 0..16); free: sin restricción armónica. Contar un ataque final `on` fuera de escala si es nuevo o cambió su pitch (note u octave) respecto del origen; ataques fuera de escala no alterados no consumen presupuesto. Ties no se cuentan como ataques independientes; su pitch audible sigue sujeto a locks y semántica. Densidad exact: mismo conteo on/tie dentro de length; bounded: diferencia absoluta <= N pasos (entero 0..16); free: sin límite adicional. Los presupuestos se evalúan contra origen, no contra el candidato anterior. Mostrar excepciones usadas, no convertirlas en objetivos mínimos. Presets Strict (strict/exact), Experimental (bounded/bounded; propuesta inicial 2 ataques y ±1 paso), Free (free/free, con controles independientes para reactivar una restricción). Default Strict para minimizar cambios involuntarios; generar solo con la configuración visible y confirmada por la acción Generar. Bloqueos, presupuesto de posiciones, formato, longitud y tresillo nunca se relajan. No aumentar permisos automáticamente si no hay candidatos.
- A1-F06. Generar hasta cuatro candidatos distintos entre sí y del original, salvo intensidad cero o espacio insuficiente. Usar semillas derivadas y una búsqueda acotada (propuesta: 32 intentos por candidato); informar si hay menos candidatos; no alterar locks, presupuesto ni política para forzar variedad.
- A1-F07. Audición A/B con el mismo BPM, swing, gate y timbre. Al estar reproduciendo, conmutar al límite de patrón; cancelar restaura vista/escucha sin modificar historial ni borrador. Detener preview al abrir otro proyecto.
- A1-F08. Aceptar candidato en slot elegido; confirmación si sobrescribe otro slot; undo/redo de una sola operación. Exportación SEQ normal del patrón confirmado.

### Diseño algorítmico

Clonar origen; enumerar posiciones y operadores elegibles; seleccionar con rng; aplicar cambios tentativos; validar semántica, política efectiva, presupuesto y restricciones completas tras reparación local (normalize muta y puede tocar pasos no deseados, por lo que no llamarlo sin guardas); rechazar cambios inválidos. Para patrones preexistentes con semántica de tie circular, conservar esa semántica o advertir si una modificación la vuelve inviable. No normalizar destructivamente el original. Versionar algoritmo `mutation-v1`; receta incluye política efectiva y límites, no solo etiqueta de preset. Preset/cambio de configuración invalida candidatos anteriores; regenerar explícitamente. El resultado informa excepciones reales y avisos. En caso de imposibilidad, devolver menos candidatos sin relajar reglas. Diferencias se computan comparando campos de cada paso, incluyendo efectos de normalización, y verificando pitch audible de ties protegidos. Trabajar con límite de intentos, nunca bucle infinito.

### Experiencia propuesta

Modo MUTATE integrado como panel secundario, sin reemplazar el panel físico: selector de patrón, intensidad, modos, políticas Strict/Experimental/Free y límites avanzados, locks sobre grilla, cuatro candidatos, escucha A/B, aplicar/cancelar. Español rioplatense; navegación táctil y teclado; indicadores de cambio no dependientes solo del color.

### Aceptación A1

| ID | Dado / Cuando / Entonces |
|---|---|
| A1-AC01 | Misma entrada, seed y algoritmo; generar 2 veces; resultados byte a byte iguales (JSON canónico). |
| A1-AC02 | Intensidad 0; generar; igualdad profunda del original y candidato, sin tocar historial. |
| A1-AC03 | 16 pasos activos y 25%; mutar; máximo 4 posiciones cambiadas (incluidas reparaciones). |
| A1-AC04 | Patrón length 7; mutar; pasos 8–16, length y triplet idénticos. |
| A1-AC05 | Locks y ties; mutar; campos y pitch audible bloqueado intactos; si imposible aviso/no cambio. |
| A1-AC06 | Todos los pasos bloqueados o sin candidatos viables; generar; termina con resultado vacío/aviso sin error no controlado. |
| A1-AC07 | Modo melodía; mutar; gates, accent, slide sin cambios; notas nuevas dentro de escala en modo strict. |
| A1-AC08 | Densidad exact; mutar; mismo conteo on/tie en longitud activa. |
| A1-AC09 | Escuchar/cancelar; proyecto e historial no cambian. Aplicar; una entrada undo, redo restaura exactamente. |
| A1-AC10 | Exportar resultado válido e importar; igualdad canónica según contrato SEQ; fixture heredado conserva bytes. |
| A1-AC11 | Ejecutar propiedades sobre al menos 1.000 semillas/fixtures de borde; no violaciones ni mutación de entradas. |
| A1-AC12 | Generar cuatro candidatos de patrón de 16 pasos; objetivo p95 <=100 ms en dispositivo de referencia definido antes de implementar; sin red. |
| A1-AC13 | Bounded con N=2; candidato introduce 3 ataques fuera de escala; rechazo; con 2 es elegible si cumple lo demás. Ataques fuera de escala no modificados no cuentan. |
| A1-AC14 | Densidad bounded ±1; un cambio neto de 2 pasos se rechaza; un cambio de 1 es elegible si cumple lo demás. |
| A1-AC15 | Free y todos los pasos bloqueados; no se cambia ninguno. Formato, presupuesto y límites siguen vigentes. |
| A1-AC16 | Cambiar política tras preview; candidato obsoleto no se aplica sin regenerar; repetir receta completa reproduce el resultado. |
| A1-AC17 | Resultado aceptado con excepción; UI muestra posiciones y delta real; no modifica el proyecto hasta Aplicar. |

## 5. Hito A2 — Pattern DNA & Evolution (v0.4.0)

**Problema:** A–D son cuatro posiciones de trabajo; no preservan familias de ideas ni facilitan comparar descendientes. Una biblioteca creativa separada es necesaria.

### Especificaciones funcionales

- A2-F01. Guardar snapshots de patrones existentes y candidatos A1 en biblioteca global compartida entre proyectos; nombre, favorito, padres y receta. Importar una raíz sin atribuir padres inexistentes.
- A2-F02. DNA de métricas interpretables normalizadas 0..1: densidad de notas on/tie, proporción de ataques, proporción de accent y slide sobre ataques, ocupación fuera de los pulsos fuertes (heurística de síncopa, no medida universal), repetición melódica por pares de ataques consecutivos, intervalo absoluto medio normalizado por máximo de 35 semitonos y rango de pitch. Para cero ataques o pares, métricas correspondientes = 0; no NaN. Triplet y length se muestran por separado.
- A2-F03. Similitud musical: para igual length/triplet, distancia posicional ponderada por gate, pitch, accent y slide (solo campos audibles) más descriptores. Propuesta: 70% distancia posicional y 30% distancia media de métricas; pesos gate 0.4, pitch 0.3, accent 0.15, slide 0.15; renormalizar o fijar aportes no aplicables de forma consistente. Para longitudes/métricas temporales distintas: no presentar la misma puntuación posicional; mostrar comparación de descriptores como modo distinto. DNA no equivale a valoración estética.
- A2-F04. Elegir dos padres de igual length y triplet. Crossover de uno o dos cortes contiguos; copiar bloques y preservar su estructura rítmica; resolver ties de borde de forma local; rechazar si viola locks o política elegida; usar las mismas reglas de excepción A1 respecto del patrón base (padre A como referencia, padre B como donante). Longitud/tresillo, bloqueos y formato siempre obligatorios; no aplicar el presupuesto de intensidad de mutación al crossover puro salvo mutación posterior explícita. Permitir preservar ritmo de un padre y expresión/melodía del otro como modos adicionales, siempre validando. No resamplear implícitamente ni transponer padres incompatibles.
- A2-F05. Crear hasta cuatro descendientes reproducibles; previsualizar y guardar selectivamente, no llenar biblioteca automáticamente. Descendientes tienen referencias a los dos padres (o uno si mutación); los padres no cambian. Si un candidato coincide musicalmente con uno existente, avisar; permitir guardar procedencia distinta tras confirmación.
- A2-F06. Visualizar genealogía como DAG (un descendiente puede tener dos padres), filtrar favoritos, comparar candidatos y cargar a slot con confirmación.
- A2-F07. Archivar/desarchivar nodos globales sin eliminar identidad ni genealogía. Archivar oculta de la selección normal, pero permite resolver referencias y visualizar padres; no altera proyectos. El archivo de proyecto incluye snapshots utilizados y sus ancestros, no todo el catálogo. Importación de JSON inválido no sustituye proyecto ni catálogo.
- A2-F08. Backup global `.acidlab-library.json` versionado; importar/merge explícito y atómico. Compartir catálogo entre proyectos del mismo origen; persistencia independiente, estado de carga/error visible, refresh entre pestañas. El proyecto nunca pierde una idea por falta del catálogo. Cargar a slot conserva snapshot y procedencia, sin editar nodo global.

### Modelo y persistencia

Project v2 contiene `creative: { embeddedNodes, slotOrigins }` como cierre portátil de procedencia, no catálogo global completo. GlobalLibrary v1 en IndexedDB. Aplicar candidato a slot usa useProject.commit; alta en catálogo es una acción separada y atómica, con confirmación de persistencia; no hay transacción distribuida entre guardado del proyecto y alta global. El flujo recomendado es Guardar en biblioteca y, después, Cargar al slot; si la segunda acción falla la entrada global sigue disponible. Undo/redo del proyecto no elimina ni modifica entradas globales; deshacer una alta global se sustituye por archivo explícito. Métricas derivadas, recalculables; cache no forma parte del formato. Validar cierre, unicidad y DAG en importación. Layout por generaciones sin librería de grafos obligatoria. Usar límites y política de merge de sección 3.

### Aceptación A2

| ID | Dado / Cuando / Entonces |
|---|---|
| A2-AC01 | Patrón todo silencios; calcular DNA; métricas finitas, densidad y ataques 0. |
| A2-AC02 | Dos patrones iguales en campos audibles, diferentes en silencios o fuera de length; fingerprint musical igual y similitud máxima. |
| A2-AC03 | Dos padres compatibles y seed fija; cruzar dos veces; mismo resultado, ambos padres intactos. |
| A2-AC04 | Padres incompatibles; intentar crossover; rechazo explícito sin mutación ni cambio de proyecto. |
| A2-AC05 | Guardar descendiente; ambos padres aparecen en DAG; ciclos/IDs duplicados/referencias huérfanas rechazados al cargar. |
| A2-AC06 | Archivar padre referenciado; hijo, genealogía y proyectos siguen resolviéndolo; no existe borrado físico en MVP. |
| A2-AC07 | Guardar/recargar proyecto sin catálogo; snapshots utilizados, padres, recetas y patrones coinciden; favoritos globales no dependen del archivo de proyecto. |
| A2-AC08 | Abrir fixtures de Project v1 y Bank v1; migrar sin perder patrón ni parámetros; exportar Bank v1 válido. |
| A2-AC09 | Deshacer/rehacer carga a slot; snapshot y procedencia se restauran, catálogo inalterado; alta global no se deshace desde historial de proyecto. |
| A2-AC10 | Biblioteca global con 256 nodos incluidos archivados; siguiente alta avisa y no pierde datos; interfaz navegable en dispositivo de referencia. |
| A2-AC11 | Restaurar borrador migrado; snapshots y procedencia conservados y detección dirty correcta; catálogo no se sobrescribe. |
| A2-AC12 | Guardar nodo desde proyecto X, abrir proyecto Y en mismo origen; nodo visible y cargable sin copiar catálogo ni mutar X. |
| A2-AC13 | Exportar catálogo, borrar datos de prueba e importar; IDs, snapshots, DAG y metadata restaurados; repetir importación no duplica nodos. |
| A2-AC14 | Importar lote con ID conflictivo, ciclo, referencia ausente o exceso de capacidad; catálogo anterior intacto. |
| A2-AC15 | Abrir proyecto en perfil nuevo sin catálogo; reproducir/exportar; ofrecer incorporar cierre embebido explícitamente sin importar automáticamente. |
| A2-AC16 | Simular error de cuota y dos altas concurrentes al límite; ninguna pérdida, duplicado ni éxito falso; máximo global respetado. |
| A2-AC17 | Crossover bounded con padre A como base; todas las excepciones computadas respecto de A y locks respetados. |

## 6. Hito A3 — Generative Arrangement (v0.5.0)

**Problema:** chain A–D no expresa estructura, repetición selectiva ni evolución a lo largo de una pieza.

### Especificaciones funcionales

- A3-F01. Crear escenas/secciones ordenadas (p. ej. intro, groove, build, peak) con referencias a snapshots de nodos guardados (copiados del catálogo global al proyecto al añadirlos), repeticiones por entrada y por sección. Monofónico, tempo y timbre globales; no multipista ni automatización DSP nueva.
- A3-F02. Timeline en posiciones musicales reales (ticks/tiempo) y nombres de secciones, no asumir que un patrón corto o tresillo ocupa un compás. Añadir, mover, duplicar, eliminar, previsualizar. Cambios confirmados undo/redo.
- A3-F03. Regla opcional por sección: mutar cada N ocurrencias (1..16), modo, intensidad, política efectiva de excepciones y locks. Contador reinicia al comienzo de cada sección; se numera desde 1; usar siempre snapshot base y no resultado previo salvo futura regla explícita. Derivar seed de seed del arreglo + ID estable de sección + índice de ocurrencia + versión de algoritmo; no depende de tiempo. Cambiar semilla recompila por acción explícita.
- A3-F04. Compilar a una lista finita de snapshots y posiciones temporales (96 PPQ, comprobar constantes existentes); cada patrón usa length y triplet. Respetar swing por pares según motor actual, incluidos largos impares. Usar transición al límite de patrón; fijar semántica de ties/slide en fronteras (propuesta: no sostener ties entre ocurrencias; iniciar cada una con resolución autocontenida, slide entre ocurrencias solo si la semántica se hace explícita y común). Reutilizar comportamiento existente donde coincida; si difiere, adaptar solo modo arreglo y documentar. En caso de restricción imposible, conservar original y emitir warning en compilación; nunca ampliar tolerancias. Resolver desde snapshots del proyecto, no desde el estado actual del catálogo global.
- A3-F05. Escuchar arreglo finito, transport play/pause/stop y cursor por sección/ocurrencia. No recalcular aleatoriedad en audio callback; snapshot de compilación inmutable por toma. Si cambia proyecto durante playback, indicar que la toma anterior sigue hasta parar/recompilar. MVP sin transiciones probabilísticas libres ni bucles infinitos; se pueden explorar tras estabilizar compilación.
- A3-F06. Exportar MIDI/WAV del mismo arreglo compilado, no una nueva generación; exportar SEQ solo por patrón elegido. Mostrar que SEQ no representa arreglo, swing, gate o timbre. La versión base encodeSmf usa gate fijo: no prometer equivalencia de longitud de nota hasta adaptar/validar; el arreglo MVP exige identidad de orden, pitch, inicio y duración musical global, y divergencias de gate/timbre MIDI documentadas.
- A3-F07. Presupuesto: 16 secciones, 64 entradas totales, máximo 128 ocurrencias compiladas; WAV máximo 180 segundos musicales, verificar duración/estimar memoria antes de render. MIDI puede usar toda la secuencia permitida. No truncar sin aviso. Cancelación: descartar resultado obsoleto, no prometer que OfflineAudioContext pueda abortarse inmediatamente. Evitar renders concurrentes.

### Arquitectura de reproducción y exportación

`compileArrangement` puro entrega plan finito. Adaptadores de playback, MIDI y WAV consumen exactamente la misma lista ordenada; ninguna salida invoca el generador. Posiciones en ticks y conversión centralizada para evitar divergencias, preservando precisión de swing; aceptar tolerancia de cuantización MIDI. Mantener reproducción A–D independiente. Adaptar scheduler/render offline existente, no duplicar DSP. Revisión técnica específica del `synth.ts` para fin de secuencia, ties, slides, lookahead y tail. Guardar recetas y resultado materializado (o versión reproducible disponible); si algoritmo no disponible, reproducir snapshot persistido, nunca regenerar silenciosamente con algoritmo nuevo. Project v3 preserva snapshots embebidos y arreglo; v2 migra y versiones anteriores rechazan v3. Cambios o archivo de nodos globales no alteran un arreglo existente; incorporar otra versión requiere acción explícita.

### Aceptación A3

| ID | Dado / Cuando / Entonces |
|---|---|
| A3-AC01 | Secciones A×2 y B×3; compilar; orden A,A,B,B,B, sin generación implícita. |
| A3-AC02 | Dos compilaciones con mismo estado/seed/versión; JSON canónico de ocurrencias y tiempos idéntico. |
| A3-AC03 | Regla cada 3 ocurrencias; compilar 7; aplicar regla solo a 3 y 6; otras idénticas al snapshot base. |
| A3-AC04 | Patrón corto, triplet y swing impar; duración calculada coincide con suma de pasos, sin huecos/solapamientos no previstos. |
| A3-AC05 | Referencia inexistente o más de 128 ocurrencias; compilación rechazada antes de reproducir, sin salida parcial. |
| A3-AC06 | Reproducir arreglo; detener al final musical (permitir cola de FX); no reiniciar A sin orden; stop cancela notas programadas según motor. |
| A3-AC07 | Exportar el mismo plan a MIDI/WAV; orden de notas y comienzos concordantes dentro de 1 tick MIDI y tolerancia de audio medida; duración total MIDI hasta end-of-track y WAV hasta fin musical + tail/latencia documentados. |
| A3-AC08 | WAV excede límite; informar antes de reservar memoria; no truncar; SEQ exporta solo patrón. |
| A3-AC09 | Editar arreglo mientras toca; la toma activa conserva snapshot; recompilar explícitamente aplica cambio. |
| A3-AC10 | Guardar y cargar proyecto v3; arreglo, snapshots embebidos y plan reproducible preservados incluso sin biblioteca global; migración v2 conserva procedencia. |
| A3-AC11 | Reproducir modo A–D y exportar fixtures anteriores; sin regresiones. |
| A3-AC12 | Modo offline: crear, mutar, cruzar, componer, guardar y exportar sin peticiones a red tras instalación. |
| A3-AC13 | Archivar nodo global o abrir archivo sin catálogo; recompilar mismo arreglo; misma secuencia y tiempos, sin sustitución implícita. |
| A3-AC14 | Regla bounded programada; cada mutación cumple política y locks; si no es viable conserva snapshot base y avisa. |

## 7. Gate común de calidad

`npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` desde `web/`. Pruebas unitarias de dominio y propiedades con semillas fijas; integración de parser/serialización, historial, IndexedDB, adaptadores y exportación; pruebas de regresión de fixtures SEQ, generador legado y PWA; escucha manual con dispositivos Android/escritorio de referencia y test de accesibilidad (teclado, foco, contraste, acciones táctiles, no solo color). Definir dispositivo de referencia y protocolo de medición antes de planificar. Validar licencias de material de terceros antes de distribución. No afirmar que una variante es musicalmente mejor por una métrica automática: el artista evalúa calidad.

## 8. Decisiones y aprobación

Confirmado por el artista: control semiautomático, excepciones creativas configurables, biblioteca global compartida, secuenciador monofónico, determinismo sin IA externa.

Decisiones técnicas propuestas para aprobación:
1. Locks, formato y presupuesto siempre estrictos; excepciones solo de armonía/densidad mediante políticas independientes y presets Strict/Experimental/Free; defaults Strict, Experimental 2 ataques/±1 paso.
2. A1 temporal; A2 catálogo global local IndexedDB por origen/perfil, con backup JSON, merge atómico, archivo lógico y sin borrado físico MVP. Proyecto portátil conserva cierre de snapshots utilizados. Undo/redo separado de catálogo. Project v1 → v2 → v3; Bank v1 sin cambios.
3. A3 finito monofónico; BPM/timbre global; reglas cada N, sin transiciones probabilísticas libres ni automatización adicional en MVP. Compilación desde snapshots embebidos.
4. SemVer 0.3.0/0.4.0/0.5.0 sujeto a tags reales. Límites de capacidad y rendimiento sin medición; dispositivo de referencia a fijar en planificación. No se ejecutaron tests, no se realizó revisión independiente ni se inspeccionó interfaz en vivo.

## 9. Handoff

Revisión v1.1 pendiente de aprobación explícita. No invocar writing-plans hasta aprobación. Luego planificar A1 primero: contratos de política, algoritmos, preview, historial, exportación y pruebas; A2 y A3 mantienen gates propios. No adelantar implementación de biblioteca global a A1. No se modificó ni hizo commit al repositorio remoto. Revisión de consistencia por el mismo asistente; no se afirma verificación de ejecución.
