# Material de terceros

Este documento registra el material de terceros que hay en el repositorio, su origen conocido y el estado de sus derechos. La licencia del código (`LICENSE`, GPL-3.0) **no cubre** este material.

## Estado

Al momento de redactar este documento, no hay permiso escrito ni licencia verificada para redistribuir ninguno de los elementos listados. Se mantienen en el repositorio por decisión del mantenedor, con el riesgo registrado.

## Inventario

| Material | Ruta | Origen conocido | Licencia o permiso | Estado |
|---|---|---|---|---|
| Guía de inicio rápido TD-3 (español, comprimida) | `docs/guides/TD-3_Espanol_Comprimido.pdf` | Behringer. Aviso "All rights reserved" de TC Helicon, Behringer, Bugera y Aston (2023). Autoría de la versión comprimida no verificada. | Ninguna encontrada | No aclarado |
| Guía de escritura de patrones TD-3 (inglés) | `docs/guides/TD-3_Pattern_Writing_Guide_(inglés).pdf` | Título de Behringer. Autor en metadatos: persona de IT Services. Sin aviso de copyright en las primeras páginas. | Ninguna encontrada | No aclarado |
| Portadas de discos (4 JPEG) | `docs/guides/*.jpeg` | Portadas de discos de Daft Punk, Josh Wink, New Order y Roger Waters. | Ninguna encontrada | No aclarado |
| Secuencias de referencia TD-3 (54 `.seq`) | `banks/samples/*.seq` | Colecciones `thabos-collection` (33), `slug` (14) y `seven-nation-acid` (7), según `banks/samples/manifest.json`. Nombres de canciones y artistas de terceros. | Ninguna encontrada | No aclarado |

## Derivados

Estos archivos se generan a partir del material anterior y heredan su estado:

- `web/src/manual-index.json`: extractos de los PDF de `docs/guides/`. Se genera con `web/scripts/build-manual-index.mjs`.
- `web/scripts/manual-translations.json`: traducción literal de fragmentos de la guía en inglés.
