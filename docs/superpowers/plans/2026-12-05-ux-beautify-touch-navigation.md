# AcidLab 303 · Plan de navegación táctil y escucha de ejemplos

**Objetivo.** Poder cambiar de patrón, sección o vista con el pulgar y editar el sintetizador sin navegar por accidente. En Ejemplos, poder escuchar desde el margen izquierdo y después decidir si importar.

**Base.** Rama local `ux-beautify-touch-navigation`, creada desde `ux-touch-navigation` en `d7a8a3e`. Interfaz Preact, TypeScript y CSS. El diseño anterior está en [el plan de navegación táctil](2026-12-02-navegacion-tactil-y-selectores.md). Se propone ajustar la distribución de los gestos que introdujo.

**Criterio.** Aplicar las heurísticas de reconocimiento, consistencia, prevención de errores y control del usuario de `wondelai/skills/ux-heuristics`. Aplicar `addyosmani/agent-skills/code-simplification` para retirar registros de eventos redundantes y conservar el reconocedor probado. Para ejecutar las tareas en orden se puede usar `superpowers:executing-plans`.

## Auditoría previa

Recorrido en Chromium con entrada táctil emulada a 390 × 844 px, almacenamiento de sesión nuevo y el modelo de panel predeterminado. Se abrieron las doce secciones del menú. «Volver» restauró el foco al botón de origen en las doce. Además se inspeccionaron el enrutamiento, los controles, las hojas y el CSS. Las filas distinguen las pruebas realizadas de los riesgos identificados por lectura.

| Superficie | Observación | Decisión |
| --- | --- | --- |
| LCD, tempo y perillas | La zona del patrón midió 99 × 44 px. Un gesto horizontal cambió A a B. Un gesto vertical en esa zona y un arrastre sobre BPM conservaron B. | Mantener la zona entre las flechas del LCD. Darle el mismo tratamiento visual que a la franja del menú. |
| Pasos, edición, generador rápido y transporte | El panel combina toque, doble toque, arrastre de nota, botones de estado, reproducción y deshacer. Estos controles viven fuera del reconocedor del LCD. | Mantener esa separación también en modelos compactos. Probar un arrastre que empieza en un paso y termina fuera de él. |
| Menú, Generador, Patrón, Tempo y swing, Efectos, Material | Un gesto a la izquierda en el paginador pasó de Ejemplos a Guías. Un gesto a la derecha sobre el título volvió al menú raíz. El título parece estático. Riesgo de salir cuando se quería retroceder una sección (severidad 2). | Reservar el cambio de sección para el paginador inferior. El encabezado ofrece «Volver» y cerrar. |
| MUTATE | Al abrirlo conviven el título que retrocede, el paginador que sale de MUTATE y la franja que cambia de pestaña. Sus efectos tienen alcances distintos. Riesgo de interrumpir una exploración (severidad 2). | Reservar el deslizamiento para las vistas de MUTATE en la franja junto a las pestañas. Mantener las flechas del paginador como acción explícita entre secciones. |
| Selectores, detalle de MUTATE y confirmación de salida | Un deslizamiento sobre sus títulos equivale a cancelar o cerrar. En el selector se puede perder el valor candidato (severidad 2). | Dejar a los botones y Escape la decisión de cerrar. Conservar foco, estado modal y retorno al control invocador. |
| Ejemplos | Se activó y detuvo la primera escucha. El botón ocupa 40 × 40 px a la derecha del botón que inicia la importación. Un arrastre horizontal sobre el cuerpo de la lista mantuvo la sección. | Poner escucha primero en el DOM y a la izquierda, con 44 × 44 px como mínimo. Conservar la acción de importar en el texto y su flecha. |
| Archivo, borradores, guardar, importar y proyecto pendiente | Hay listas, campos de texto, destino A–D y decisiones sobre cambios pendientes. El contenido y el pie de navegación tienen contenedores distintos. | Mantener el desplazamiento vertical, la selección de texto y el teclado virtual. Verificar cancelación y retorno con datos de prueba. |
| Guías, MIDI y Acerca de | Conviven búsqueda, documentos externos, controles de dispositivo y actualización. Se verificó entrada y vuelta a cada sección. Las operaciones de hardware y de actualización dependen del entorno. | Probar estado ocupado, permiso denegado, ausencia de dispositivo y recuperación de foco con simulación. Validar envío real con TD-3 por separado. |

La suite de base pasó 36 pruebas en `swipe`, `navigation`, `value-draft` y `samples`. La emulación sirvió para comprobar eventos y geometría. Quedan pendientes la percepción de fluidez en dispositivos físicos, Safari, lector de pantalla y MIDI real.

## 1. Delimitar el área que acepta cada gesto

- [ ] En `web/src/panel/menu.tsx`, retirar la captura del título del menú y de la confirmación. Enlazar el paginador sólo para secciones distintas de MUTATE y cuando la pantalla esté descubierta y habilitada. Mantener operativas sus dos flechas según los límites de `adjacentSection`.
- [ ] En `web/src/panel/value-editor.tsx` y `web/src/creative-ui/mutation-panel.tsx`, retirar los listeners de los títulos y las referencias que sólo sirven para enlazarlos. Mantener Escape, la gestión de foco, Aplicar y Cancelar. En MUTATE conservar `tabSwipe` y desactivarlo mientras haya una hoja o confirmación.
- [ ] En `web/src/styles.css` y `web/src/creative-ui/mutation-panel.css`, identificar las franjas activas con el mismo detalle gráfico discreto y altura mínima de 44 px. Aplicar `touch-action: pan-y pinch-zoom` a las franjas. Quitar el indicio y el estilo de captura de títulos y paginadores inactivos. Mantener el nombre del patrón y la vista seleccionada visibles.
- [ ] Reutilizar `bindSwipeSurface` en el LCD, el paginador y la franja de MUTATE. Conservar el inicio por toque primario, el margen del sistema de 24 px, el umbral horizontal de 48 px y la cancelación por movimiento vertical, segundo dedo o pérdida de captura. Un gesto iniciado fuera de la franja y terminado dentro debe producir cero navegaciones.
- [ ] En Chromium táctil comprobar ambos sentidos, extremos, gesto interrumpido y toque inmediatamente posterior. En MUTATE generar un lote, deslizar en la franja de vistas y comprobar que el lote sigue disponible. Cambiar de sección con la flecha y comprobar la confirmación de salida. En un selector con candidato pendiente, deslizar sobre el título y verificar que el diálogo y el candidato siguen visibles.

## 2. Alinear la escucha de ejemplos

- [ ] En `web/src/app.tsx` renderizar `.m-preview` antes de `ActionRow` dentro de cada `.m-sample`. Mantener hermanos los dos botones. Conservar sus nombres accesibles, estado de reproducción y el tratamiento de muestras con error.
- [ ] En `web/src/styles.css` alinear la primera columna al margen inicial de la lista y reservar 44 × 44 px para Play/Stop. Dar separación entre escucha e importación mediante `gap`. Permitir que el título y el detalle ajusten su ancho.
- [ ] En la primera y última fila comprobar el orden visual y de Tab, foco visible, y activación por toque, Enter y Espacio. Escuchar A, cambiar a B y detener B debe activar sólo el botón esperado. Importar debe abrir la elección de destino. Desplazar verticalmente la lista desde el botón y salir de Ejemplos durante una escucha deben conservar el comportamiento de scroll y detener la escucha al salir.

## 3. Validar la app en uso

- [ ] Ejecutar desde `web/` las tareas `npm test`, `npm run typecheck`, `npm run lint` y `npm run build`. Repetir los recorridos con ratón y teclado, móvil vertical (320 y 390 px), móvil horizontal y ambos tipos de panel, clásico y unificado. Comprobar las cajas de impacto con zoom y letra grande.
- [ ] Recorrer con audio activo el panel, las doce secciones y los diálogos de la tabla. En cada familia probar toque, arrastre diagonal desde un control, scroll y vuelta. En pasos comprobar doble toque, edición y deshacer. En los formularios comprobar foco después de cancelar y confirmar. En Archivo y MIDI usar proyectos de prueba.
- [ ] En Android Chrome y Safari iOS comprobar gesto del sistema desde el borde, pellizco, lista con inercia y cambio rápido entre toque y deslizamiento. Con movimiento reducido y con lector de pantalla verificar que cada destino es accesible mediante un control. Registrar dispositivo y flujo ante saltos de scroll, activación doble, audio interrumpido o pérdida de foco.

**Aceptación.** Cada pantalla tiene como máximo una franja de navegación gestual identificable. Un gesto válido cambia un único destino. Un toque, scroll, pellizco o arrastre musical fuera de esa franja conserva su función. Play y Stop están en la primera columna de cada ejemplo reproducible, con el mismo orden por teclado.
