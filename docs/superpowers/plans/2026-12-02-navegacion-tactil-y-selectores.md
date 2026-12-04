# AcidLab 303 · Plan de implementación de navegación táctil y selección de atributos

> Para ejecución con Superpowers, usar `superpowers:subagent-driven-development` con un worker y un reviewer por tarea. Registrar el avance en estas casillas. Hacer una revisión integrada al final.

**Objetivo.** Pasar de sección con el pulgar, volver al lugar de origen y elegir un valor concreto sin recorrer opciones a ciegas.

**Arquitectura.** La navegación vive en la interfaz de Preact. Un reconocedor táctil resuelve una intención por secuencia. El componente que posee la superficie traduce esa intención a una operación existente. Los editores trabajan sobre una copia local hasta confirmar. La selección de pantalla nunca escribe en la historia musical.

**Stack.** TypeScript, Preact, CSS y Vitest en `web/`. Usar el navegador para probar scroll, foco y eventos táctiles reales del motor.

**Especificación.** El pedido de navegación por deslizamiento y selección uniforme se concreta en el contrato de interacción de este documento. Referencias de diseño: [sistema visual](../../../DESIGN.md) y [contrato de Creative Lab](../specs/2026-11-28-creative-lab-design-v1.1.md).

## Recorrido del producto y decisiones por superficie

Recorrido local en Chrome a 390 × 844 CSS px con emulación táctil. Se abrieron los seis modelos, las doce entradas de MENÚ, las dos rutas de importación, SIN GUARDAR, Guardar como, las tres pestañas de MUTATE y su hoja de aplicación. El modelo 5 arranca en Archivo. En Generador un toque en Tónica cambió A por A♯. El selector de archivos de Archivo lleva hoy a una importación cuya flecha vuelve a MENÚ. Las 54 filas de Ejemplos y los cinco controles de MIDI se inspeccionaron sin periférico conectado. Los casos con hardware, permisos del sistema y recuperación poblada se incluyen en la validación de implementación.

| Superficie | Deslizamiento y vuelta | Selección o acción |
|---|---|---|
| Panel principal, modelos 1–6 | En la zona del nombre del banco del LCD, pasar A/B/C/D con izquierda/derecha. Rotular esa zona con el patrón y chevrones que también se puedan pulsar. | Usar `selectPattern` para respetar la cola al final del loop. BPM tiene su propia zona. Los botones A–D siguen disponibles. |
| Edición de paso y transporte | La grilla y la tira de edición conservan toque, pulsación larga y arrastre de semitono. Excluir también perillas, LEN, onda, ritmo y transporte. | Play, undo, redo y WRITE siguen siendo botones. Los cuatro accesos rápidos del generador de los modelos 4–6 abren el mismo editor que el menú. |
| MENÚ | Deslizar a la derecha sobre el título vuelve al panel. El cuerpo desplaza la lista verticalmente. | Tocar una entrada abre su sección. Al volver, recuperar foco y posición de la lista. |
| Generador | Sección hermana. | Tónica, escala y estilo por nombre. Densidad con valor numérico. Semilla editable con acción «Sortear» sobre el borrador. GENERAR sigue siendo explícito. |
| Patrón | Sección hermana. | Rotar, transponer, copiar y limpiar conservan sus comandos y condiciones. Un gesto de navegación nunca los dispara. |
| MUTATE | Pie para secciones hermanas y título para volver. Franja de pestañas para Explorar, Bloqueos y Avanzado. En la hoja de destino, volver cierra solo esa hoja. | Unificar selección de origen, modo, políticas, atributo protegido, tónica, escala y límites. Mantener audición A/B, pads, intensidad y acciones de lote. Destino A–D y confirmación de sobrescritura son pasos distintos. |
| Tempo y Swing | Sección hermana. | Swing y Gate con editor numérico. Tempo sigue visible. TAP conserva la medición al apoyar el dedo. |
| Efectos | Sección hermana. | Delay y Compresor con interruptor rotulado. Tiempo con divisiones musicales. Mezcla y Repeticiones con porcentaje. |
| Archivo | Sección hermana salvo formulario activo. Guardar como vuelve primero al listado de Archivo. | Vueltas ofrece 1, 2, 4, 8. Guardar, compartir, exportar, reintentar, abrir y borrar bancos anteriores conservan sus controles explícitos. |
| Ejemplos → Importar .seq | Ejemplos admite navegación entre secciones. Importar es una pantalla hija. Volver recupera la fila elegida. Si se llegó desde Archivo, volver allí. | Elegir destino A–D resalta el candidato. Solo IMPORTAR EN… escribe el patrón. |
| Guías | Sección hermana. Permitir recorrer verticalmente manuales, hojas y resultados. | Buscar, editar texto y abrir un PDF o una imagen siguen su flujo propio. La pestaña del documento conserva la navegación del navegador. |
| MIDI | Sección hermana. | Puerto por nombre, Grupo 1–4, Slot 1–16 y switch Entrada CC. Mantener Conectar, permiso, selección de salida válida y confirmación de ENVIAR independientes. |
| Borradores → Sin guardar | Borradores es hermana. Sin guardar admite volver al origen que inició la apertura. Recuperación ofrecida al arrancar vuelve al panel. | Recuperar, seguir editando, conservar borrador y guardar y abrir siguen siendo decisiones explícitas. |
| Material | Sección hermana. | Lista de seis modelos, actual marcado, candidato y «Aplicar». Recién entonces llamar a `changeTheme`, incluida la entrada especial a Archivo del modelo 5. |
| Acerca de | Sección hermana. | Información de solo lectura. |

## Contrato de interacción

- **Pasar de sección.** En las doce secciones, añadir al pie del menú una franja visible con botones anterior/siguiente y el nombre de la sección actual. La parte central admite swipe. Izquierda avanza en el orden de la tabla de entradas del menú raíz (Generador, Patrón, MUTATE, Tempo y Swing, Efectos, Archivo, Ejemplos, Guías, MIDI, Borradores, Material, Acerca de). Derecha retrocede en ese orden. Detenerse en los extremos. Mantener el nombre de banco del pie. Reservar el centro del encabezado exclusivamente para volver un nivel con un deslizamiento hacia la derecha. Ambos sentidos de paginación pertenecen al pie. Mostrar «‹ Volver» en el encabezado.
- **Prioridad.** Hoja o selector abierto → formulario Guardar como → pantalla hija → sección → raíz → panel. El control superior consume el gesto. Bloquear paginación del fondo mientras esté cubierta. La cruz sigue cerrando todo el menú con su limpieza actual; si hay un diálogo modal, su fondo queda inerte, incluida la cruz. Escape cierra primero el editor o la hoja. Fuera de esas capas se conservan los atajos existentes. Atrás del sistema y el borde físico siguen a cargo del navegador. No agregar entradas al historial web por mover el dedo.
- **Dónde empieza el gesto.** Admitir solo un dedo primario en una superficie señalizada, iniciando al menos a 24 px de ambos bordes de la ventana. Decidir al soltar con desplazamiento neto horizontal ≥48 px y ≥1,5 veces el vertical absoluto. Si el eje vertical domina al superar 12 px, ceder toda esa secuencia al scroll. Segundo dedo, cancelación, pérdida de captura o desmontaje anulan la intención. Un gesto completo produce como máximo una transición. Sin requisito de velocidad. Reservar al menos 96 px de superficie libre continua en la franja, incluyendo a 320 px de ancho.
- **Controles y accesibilidad.** Tap en botón o pestaña siempre disponible. Usar una parte libre y señalizada de la franja de pestañas de MUTATE para deslizar. En el LCD excluir BPM y botones. Usar zonas activas de al menos 44 × 44 CSS px para los nuevos objetivos, foco visible y nombre accesible. Permitir desplazamiento vertical y zoom en superficies de navegación. Mantener los estilos de manipulación directa de los controles musicales. Respetar movimiento reducido si se anima la transición.
- **Elegir un valor.** Una fila muestra etiqueta, valor vigente y señal de edición. Tocarla abre una hoja con el valor actual marcado. Tocar una opción marca el candidato visible; «Aplicar» realiza como máximo un cambio; «Cancelar», volver y Escape descartan. En números usar rango y controles −/+ con unidades y límites, sin vuelta circular. Los interruptores binarios tienen estado explícito y cambian solo al activar el control. Los grupos con todas las alternativas ya visibles, p. ej. destino A–D, permiten elegir la alternativa exacta directamente. Para un cambio de origen de MUTATE que descarta una exploración, usar la hoja con Aplicar. Una acción con efecto musical inmediato, como audición, lleva su propio botón.
- **Salir de MUTATE.** Con una exploración activa (lote generado o configuración modificada), pasar a una hermana o volver un nivel pide «Seguir explorando» o «Salir de MUTATE». Resolver destino y limpieza una sola vez al confirmar. Cambiar de pestaña dentro de MUTATE conserva lote, selección y audición. El botón CANCELAR existente sigue expresando la decisión de salir.

## Riesgos que deben tener una prueba

| Condición | Resultado observable | Tarea |
|---|---|---|
| Scroll diagonal, segundo dedo o cancelación durante un swipe | Ninguna transición ni click posterior sobre otro control | 1, 5 |
| Volver desde importación o recuperación después de desplazarse por una lista | Origen, scroll y foco correctos, proyecto intacto | 2 |
| Cambio externo mientras está abierto un editor, incluido CC MIDI | El valor viejo no sobrescribe el nuevo inadvertidamente | 3 |
| Hoja de MUTATE abierta con una variante sonando | Un gesto cierra solo la hoja, la sesión y el destino siguen siendo válidos | 4 |
| Swipe con transporte activo o junto al secuenciador | Mismo cue que al tocar A–D, cero ediciones ni entradas de undo | 4, 5 |

## Tarea 1 · Reconocer la intención sin interferir con la ejecución musical

**Archivos.** Crear `web/src/panel/swipe.ts` y `web/tests/swipe.test.ts`. Mantener `web/src/panel/gesture.ts` como implementación del arrastre vertical del instrumento.

- [x] Escribir pruebas de tabla para `swipeDirection(dx: number, dy: number): "left" | "right" | null`: (−48,32) → left, (48,32) → right, (47,0), (48,33) y (0,80) → null. Ejecutar desde `web/` con `npm test -- tests/swipe.test.ts` y comprobar fallo por módulo ausente.
- [x] Exponer `bindSwipeSurface(el: HTMLElement, onSwipe: (direction: "left" | "right") => void): () => void`. Escuchar solo secuencias originadas en la parte libre registrada. Seguir el ID hasta el fin incluso al salir de la franja. Filtrar botones, editores, sliders y descendientes interactivos antes de capturar. Detectar el segundo puntero aunque toque fuera. Dar de baja listeners y captura al terminar o desmontar.
- [x] Probar como secuencias de eventos el bloqueo vertical irreversible, borde de 23 px, mouse, lápiz, pérdida de captura, dos dedos, desmontaje y dos gestos sucesivos. Suprimir solo el click de compatibilidad producido por el swipe consumido. El siguiente tap independiente debe funcionar. Repetir el comando hasta verde.

## Tarea 2 · Navegar entre secciones y volver al origen

**Archivos.** Crear `web/src/panel/navigation.ts` y `web/tests/navigation.test.ts`. Modificar `web/src/app.tsx`, `web/src/panel/menu.tsx` y `web/src/styles.css`.

- [x] Primero escribir pruebas para `adjacentSection(section: Section, direction: "left" | "right"): Section | null`. Generador + derecha → null; Patrón + izquierda → MUTATE; Acerca de + izquierda → null. Modelar raíz, sección y subflujo con su invocador. Importar desde Ejemplos vuelve a Ejemplos; desde Archivo vuelve a Archivo; Archivo abierto directamente por modelo 5 vuelve al panel. Ejecutar `npm test -- tests/navigation.test.ts` y observar el fallo inicial.
- [x] Derivar entradas del menú y orden de navegación de la misma lista tipada. Hacer que paginar reemplace la sección actual, para que volver desde la décima hermana siga llevando a raíz. Registrar foco y scroll por invocador al abrir hijos. Para SIN GUARDAR retener el origen real incluso si la petición de apertura termina de forma asíncrona.
- [x] Conectar menú, franja y flecha a las mismas funciones de entrada y salida. MUTATE entra vía `openMutate` y sale vía `cancelMutation`; preservar la decisión de salida indicada arriba. Pasar el origen correcto a `offerImport` desde `onImport`. Mantener válidas las entradas programáticas (WRITE, recuperación al inicio, Material). Guardar como cierra primero el formulario. Un selector del sistema o una operación pendiente conserva el control mientras está activo.
- [x] Añadir botones y superficies al shell, recordar la posición de `.m-body`, restituir foco después del render y mantener el panel trasero fuera del orden de tabulación mientras hay modal. Evitar que el efecto actual que enfoca por título pise la restauración. Verificar navegación por toque y teclado, y `npm test -- tests/navigation.test.ts`.

## Tarea 3 · Elegir atributos de forma explícita

**Archivos.** Crear `web/src/panel/value-editor.tsx`, `web/src/panel/value-draft.ts` y `web/tests/value-draft.test.ts`. Modificar `web/src/panel/menu.tsx`, `web/src/app.tsx`, `web/src/midi-panel.tsx` y `web/src/styles.css`.

- [x] Probar primero `resolveEdit<T>(opened: T, draft: T, live: T): "unchanged" | "apply" | "stale"`. (A,A,A) → unchanged; (A,C,A) → apply; (A,C,B) → stale. Cancelar después de varios movimientos produce cero callbacks; aplicar dos veces produce uno como máximo. Ejecutar `npm test -- tests/value-draft.test.ts` antes y después de implementar.
- [x] Implementar fila disparadora y editor compartido por tipo (enumeración, número, semilla); nombre, valor aplicado, candidato, error y botones visibles. Radios con selección anunciada, rango etiquetado, tabulación confinada al diálogo y foco de vuelta al disparador. Si cambia en vivo ese atributo, refrescar el borrador al valor vigente e informar el cambio; comprobar otra vez al confirmar. Invalidar la hoja si cambia proyecto, origen o lote. Cerrar una hoja nunca llama a un setter musical.
- [x] Migrar todas las filas de Generador, Tempo y Swing, Efectos, Vueltas, Material y MIDI según la tabla. Reutilizar NOTES, SCALES, STYLES, GROOVE_CONTROLS, TONE_CONTROLS, DELAY_DIVISIONS y WAV_LOOPS. Mantener índices MIDI internos desde cero. Puerto conserva select nativo etiquetado si hay salidas. Densidad permite 0–100 % (el formato admite 0), incrementos de botón de 10 puntos; mostrar el valor importado sin redondearlo al abrir y cancelar. Semilla admite enteros 0–4294967295, incluidos 0 y máximo. Usar setters absolutos y una sola transacción al aplicar; eliminar los ciclos y el texto «Tocá un valor para cambiarlo» donde ya no correspondan.
- [x] Reutilizar el editor en los cuatro accesos rápidos del panel; cerrar vuelve al mismo control. Probar que seleccionar una escala no genera patrones, que elegir slot 16 no envía SysEx y que cancelar Material conserva tema, URL y pantalla. Comprobar controles deshabilitados, etiquetas y valores con teclado. Ejecutar `npm run typecheck` y las pruebas anteriores.

## Tarea 4 · Integrar gestos en el panel y en MUTATE

**Archivos.** Modificar `web/src/app.tsx`, `web/src/creative-ui/mutation-panel.tsx`, `web/src/creative-ui/mutation-panel.css`, `web/src/styles.css` y `web/tests/creative-panel.test.ts`. Reutilizar los módulos de las tareas 1–3.

- [x] Añadir primero casos para la decisión de salida con configuración inicial, configuración modificada y lote generado. Cancelar una salida con lote debe preservar su identificador y la variante seleccionada; confirmar debe ejecutar el destino pedido una sola vez. Ejecutar `npm test -- tests/creative-panel.test.ts`.
- [x] En el LCD, el gesto válido y los chevrones usan la misma `selectPattern` que los tabs A–D, limitados a sus extremos; dejar BPM fuera de la superficie. En MUTATE reutilizar VIEWS y setView para el swipe local; preservar roving tabindex, foco, política de límites del gesto y activación por teclado. Separar la superficie táctil del control INTENSIDAD, tarjetas y pads.
- [x] Reutilizar los editores para tónica, escala, origen y límites de Avanzado. Mantener los límites 0–16 y el estado deshabilitado cuando la política no sea ACOTADA. Conservar grupos explícitos de pocos valores con un único activo, nombres y foco consistentes. La selección de origen se confirma antes de `mutationSourceChange`. La selección de candidato conserva `onSelect` y la lógica de audición.
- [x] Integrar la hoja de destino existente a la prioridad de vuelta, incluido Escape con foco en body. Validar `confirmationKey` al aplicar; un lote obsoleto nunca se escribe. Al volver de la hoja restaurar foco al botón primario. Verificar `npm test -- tests/creative-panel.test.ts tests/creative-audition.test.ts tests/chain.test.ts` y el flujo en navegador mientras suena el transporte.

## Tarea 5 · Verificación táctil y de accesibilidad

**Archivos.** Extender `web/eval/manual-qa.json` siguiendo su formato. Mantener los casos de reconocimiento, rutas y edición en las pruebas de las tareas anteriores. Ejecutar los comandos desde `web/`.

- [ ] En Chrome con touch habilitado reproducir swipe con eventos de dedo, además de tap. Probar en 320 × 568, 390 × 844 y horizontal. Cubrir las quince pantallas de menú, seis modelos, panel clásico/unificado y franja útil de 96 px. Con 200 % de zoom deben seguir siendo accesibles Aplicar, Cancelar y Volver. Verificar por teclado y lector de pantalla nombre, selección, modalidad y foco al regresar.
  - [x] Chrome emulado en los tamaños previstos y los seis modelos. Teclado y árbol de accesibilidad, incluida la activación por teclado al 200 % de zoom.
  - [ ] Lector de pantalla en un entorno con asistencia activa.
- [ ] Recorrer Generador → Patrón → MUTATE → Bloqueos → Avanzado, abrir un selector y volver capa por capa. Desplazarse verticalmente hasta un ejemplo de mitad de lista, abrir, cancelar y verificar la misma fila visible y enfocada. Repetir desde Archivo con un .seq y desde un borrador recuperable con cambios sin guardar.
  - [x] Swipes entre vistas, vuelta de las hojas, recuperación de las filas y recorrido de MUTATE completado con Enter después del toque.
  - [x] En el build corregido, deslizamientos de Generador hasta Avanzado, toque en Tónica tras 1200 ms y vuelta al panel capa por capa con deslizamientos. Se repitieron las doce secciones a 320 × 568, 390 × 844 y 844 × 390, además de la vuelta desde las dos rutas de importación.
  - [ ] Confirmar el toque inmediato posterior al swipe en un dispositivo físico. La emulación de Chrome produjo eventos táctiles sin click en la aplicación y en una página mínima. Las condiciones están en [manual-qa.json](../../../web/eval/manual-qa.json).
- [x] Abrir Tónica en A, recorrer opciones, cancelar y comprobar A y el mismo historial. Repetir y aplicar C♯; comprobar que un solo Deshacer restaura A. Hacer swipe junto a TAP, knobs, pasos, pads, destino MIDI y Guardar; comprobar cero acciones espurias. Activar Play, cambiar A→B y comprobar que el audio entra en B al límite del patrón. Probar scroll rápido, multitouch, acceso MIDI denegado y cambio externo de valor con el editor abierto.
- [ ] Ejecutar `npm test`, `npm run typecheck`, `npm run lint` y `npm run build`. Esperado: cuatro salidas 0. Ejecutar sobre el build la vuelta con gesto del sistema en Android, la PWA instalada sin conexión y la navegación táctil en Safari de iOS. Registrar dispositivo, navegador, resultado y cualquier caso pendiente. Verificar MIDI con puerto simulado para la selección; la validación física de SysEx queda fuera de este cambio de interfaz.
  - [x] Los cuatro comandos, MIDI con puerto simulado y PWA instalada sin red en Chrome de escritorio.
  - [ ] Dispositivos físicos para Atrás del sistema en Android, Safari de iOS y PWA móvil instalada sin red. Repetir allí el toque posterior al swipe.
- [x] Revisar el diff integrado frente a esta matriz. La revisión detectó el orden de Tab en Archivo, el foco al volver desde rutas sin invocador y el fondo del diálogo de salida de MUTATE en modelos clásicos. La corrección quedó en `8f90084`, con las tres regresiones reproducidas antes y verificadas después en Chrome. La [matriz de QA](../../../web/eval/manual-qa.json) registra los resultados de navegador y los casos pendientes en dispositivos físicos.
