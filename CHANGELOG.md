# Changelog

Formato basado en Keep a Changelog; versionado semántico. La versión es la de la app web (`web/package.json`).

## [0.3.2] - 2026-12-05

Material simplificado.

### Cambiado
- La sección MATERIAL pasa a llamarse TEMAS y muestra sus tres temas, con nombre y sin número, para elegir con un toque: Negro puro, Plástico mate (por defecto) y Grafito anodizado.
- Los enlaces `?theme=` y las preferencias con ids numerados siguen funcionando; los modelos retirados abren el que comparte acabado.
- La app abre siempre en el panel principal. Los borradores que todavía no se vieron se marcan con un badge rojo en MENU y en BORRADORES; abrir BORRADORES los da por vistos.
- Se conservan como máximo cinco borradores recuperables, los más nuevos; los demás se borran.
- En la barra RUN/STOP · UNDO · REDO · WRITE, un deslizamiento horizontal tras una pulsación corta abre una sección. Mantener pulsado al menos 500 ms antes de deslizar cambia de patrón. Los botones siguen respondiendo al toque y el pie del menú permite recorrer las secciones.

### Quitado
- Los modelos Plástico mate clásico, Grafito clásico y Mate · Archivo, junto con el arranque directo en Archivo.

## [0.3.1] - 2026-12-04

Navegación táctil y escucha de ejemplos.

### Cambiado
- Cada pantalla tiene una sola franja que acepta deslizar, con la misma marca: el LCD cambia de patrón, el paginador del menú cambia de sección y la franja de MUTATE cambia de vista.
- Los títulos, la confirmación de salida, los selectores y la hoja de aplicar ya no se cierran ni retroceden al deslizar; se cierran con sus botones o Escape.
- En MUTATE, el paginador ya no desliza; las flechas siguen cambiando de sección.
- Ejemplos: Play/Stop va primero y a la izquierda, mide 44 × 44 px y escucha sin importar.

## [0.3.0] - pendiente de publicación

Intelligent Pattern Mutation (Creative Lab A1). Detalle en [`docs/releases/v0.3.0.md`](docs/releases/v0.3.0.md).

### Añadido
- Panel MUTATE con motor `mutation-v1`: modos, bloqueos, políticas, tanda de candidatos, A/B y aplicar con historial.
- Arnés de benchmark de desarrollo (`web/creative-benchmark.html`), fuera del build de producción.

### Cambiado
- Panel secundario MUTATE; generador, Project y Bank v1 sin cambios.

## [0.2.0]

Versión anterior (materiales renumerados 1 a 6). Historial previo en `git log`.
