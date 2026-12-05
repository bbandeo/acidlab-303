# Temas de panel · v0.3

Los seis modelos de panel de AcidLab 303, tal como estaban en la versión 0.3.1: etiqueta `v0.3.1`, commit `2bf05ab`.

## Capturas

Las capturas están tomadas en móvil, a 390 × 844 px con densidad 2×, en Chrome con la app compilada.
El patrón de pasos es aleatorio en cada carga, así que las notas cambian de una captura a otra.

| Tema | Nombre | Acabado | Distribución | Panel | Menú | MUTATE |
|---|---|---|---|---|---|---|
| 1 | Plástico mate | mate | clásica | [panel](tema-1-1-panel.png) | [menú](tema-1-2-menu.png) | [mutate](tema-1-3-mutate.png) |
| 2 | Grafito anodizado | grafito | clásica | [panel](tema-2-1-panel.png) | [menú](tema-2-2-menu.png) | [mutate](tema-2-3-mutate.png) |
| 3 | Negro puro | negro | clásica | [panel](tema-3-1-panel.png) | [menú](tema-3-2-menu.png) | [mutate](tema-3-3-mutate.png) |
| 4 | Mate unificado | mate | unificada | [panel](tema-4-1-panel.png) | [menú](tema-4-2-menu.png) | [mutate](tema-4-3-mutate.png) |
| 5 | Mate · Archivo | mate | unificada | [panel](tema-5-1-panel.png) | [menú](tema-5-2-menu.png) | [mutate](tema-5-3-mutate.png) |
| 6 | Grafito compacto | grafito | unificada | [panel](tema-6-1-panel.png) | [menú](tema-6-2-menu.png) | [mutate](tema-6-3-mutate.png) |

## Componentes

`componentes/` copia la estructura del repositorio con todo lo necesario para levantar la app con cualquiera de los temas:

- **`web/`**: la app. Incluye `src/`, `public/`, `index.html`, `package.json`, `package-lock.json`, `tsconfig.json` y `vite.config.ts`.
- **`banks/samples/`**: los patrones de Ejemplos, que `web/src/samples.ts` importa por ruta relativa.
- **`docs/guides/`**: los PDF e imágenes de GUÍAS, que `web/src/guides.ts` importa por ruta relativa.

Para levantarla:

```bash
cd componentes/web
npm ci
npm run dev        # abrir con ?theme=1 … ?theme=6
```

Es la misma app que la etiqueta `v0.3.1`; desde el repositorio también se recupera con `git switch --detach v0.3.1`.

Antes de guardarla se comprobó que esta copia pasa `tsc --noEmit` y `vite build` por sí sola. No incluye las pruebas.

### Dónde vive cada tema

| Archivo | Contenido |
|---|---|
| `web/src/panel/themes.ts` | Registro de los seis modelos: acabado, distribución y si abre Archivo; alias de los ids 0.1.0 (`1a`…`2c`). |
| `web/src/styles.css` | Estructura base y los tres acabados clásicos (`[data-theme="mate" \| "grafito" \| "negro"]`). |
| `web/src/panel/themes.css` | Distribución unificada (temas 4–6): tokens `--surface`, `--key`, `--display`, `--cap`… y sus variantes grafito. |
| `web/src/creative-ui/mutation-panel.css` | Estilos de MUTATE, que usan los mismos tokens. |
| `web/src/panel/gesture.ts` | Tipo `ThemeId` (acabados). |
| `web/src/main.tsx` | Fuentes: Archivo Narrow, JetBrains Mono y Share Tech Mono (`@fontsource`). |

El panel aplica `data-theme` (acabado), `data-model` (id del tema) y `data-layout` (`classic` o `unified`) sobre `<main class="panel">`, en `web/src/app.tsx`.

## Notas

- **Temas 5 y 6.** Usan la misma distribución. El 5 abre la pantalla Archivo al cargar y al elegirlo; el 6 tiene acabado grafito.
- **Reglas que se filtran al tema 6.** Algunas reglas del grafito clásico de `styles.css` también afectan al tema 6:
  - BPM fijo en 48 px, en lugar del tamaño fluido de los otros unificados.
  - Textos del LCD de 11 px.
  - Letra del patrón en negrita.
- **Botones de los unificados.** En los temas 4–6, Volver, ✕ y las flechas de sección miden 40 × 40 px.
