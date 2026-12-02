---
version: alpha
name: Acidlab 303
description: Sistema visual de la PWA para crear, editar y tocar patrones acid.
colors:
  page: "#0a0a0a"
  red: "#ff3b2a"
  ink: "#ede9e2"
  ink-2: "#b6b0a7"
  ink-3: "#8e8880"
  line: "#ffffff12"
  line-2: "#ffffff21"
  key-lit-ink: "#f8f4ec"
  well: "#0d0d0d"
  display: "#070707"
  display-ink: "#ff3b2a"
  display-dim: "#ff3b2a"
  pointer: "#f2eee7"
  arc-ink: "#ff3b2a"
  arc-track: "#ffffff14"
  run-ink: "#f2eee7"
  sheet: "#0c0c0c"
  card: "#151515"
  card-hover: "#1c1c1c"
typography:
  sans:
    fontFamily: "Archivo Narrow, system-ui, sans-serif"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
  lcd-font:
    fontFamily: "Share Tech Mono, JetBrains Mono, ui-monospace, monospace"
rounded:
  base: 7px
---

## Overview

Acidlab 303 es una PWA para generar bancos de patrones A–D, editar sus secuencias y tocar mientras corre el loop. La interfaz adopta la forma de un instrumento de sobremesa en un panel oscuro de una sola pantalla.

## Colors

Usá el rojo de acento para el foco de teclado y como color base de los LED. Conservá el LED blanco del transporte en grafito. En el panel unificado, aplicá los niveles de tinta a controles, etiquetas y texto auxiliar según su jerarquía. Para el menú, usá la superficie de hoja y reservá el fondo de tarjeta para las filas, con su variante de interacción al pasar el puntero. El display y el transporte usan los colores de su acabado.

## Themes

Mate unificado es la variante inicial. Mate · Archivo comparte su tratamiento visual y abre el menú Archivo. Grafito compacto comparte la estructura unificada y cambia el acabado. Plástico mate, Grafito anodizado y Negro puro mantienen la geometría clásica.

| Rol | Variante | Valor |
| --- | --- | --- |
| `page` / `red` | Negro puro | `#000000` / `#ff2a1a` |
| `ink` / `ink-2` / `ink-3` | Grafito compacto | `#eef0f2` / `#c4c7cc` / `#a0a3a9` |
| `line` / `line-2` | Grafito compacto | `#ffffff17` / `#ffffff2b` |
| `key-lit-ink` | Grafito compacto | `#16171a` |
| `well` / `display` | Grafito compacto | `#1a1b1e` / `#050505` |
| `display-ink` / `display-dim` | Grafito compacto | `#f1f3f5` / `#a0a3a9` |
| Fuente del display | Grafito compacto, Grafito anodizado y Negro puro | JetBrains Mono |
| `pointer` / `arc-ink` / `arc-track` | Grafito compacto | `#141517` / `#f1f3f5` / `#ffffff1a` |
| `run-ink` | Grafito compacto | `#ffffff` |
| `sheet` / `card` / `card-hover` | Grafito compacto | `#1d1e21` / `#26272b` / `#2f3034` |
| `rounded.base` | Grafito compacto | `5px` |

## Typography

Usá Archivo Narrow para los rótulos del panel y los botones. En Negro puro, aplicá JetBrains Mono también a esos controles. Usá JetBrains Mono para los valores de perillas, las notas y los números de paso. En los acabados mate, usá Share Tech Mono en el display. En el panel unificado, mantené las cifras tabulares para el tempo y la tonalidad.

## Layout

Agrupá la secuencia en bloques de cuatro pasos. En el panel unificado, mantené el display encima de las perillas en vertical. En horizontal, cuando el ancho lo permite, ubicá el display junto al bloque de timbre y disponé las perillas y los grupos de pasos en una fila cada uno. En pantallas bajas, compactá los controles y las separaciones del panel. Respetá las áreas seguras superior e inferior en el diseño móvil.

## Elevation & Depth

En el panel unificado, aplicá sombras interiores al display y a las bandejas de controles para que queden visualmente hundidos. Usá el relieve de la tecla en reposo y su desplazamiento al pulsar para mostrar la presión.

## Shapes

Usá perillas y LED circulares. En el panel unificado, compartí el radio base entre las teclas y las celdas. Las bandejas y el contorno de selección ajustan el radio a la forma del control que rodean.

## Components

- **Perillas.** Mostrá la posición con un puntero y el valor en texto en el panel unificado, donde el arco indica el recorrido. Conservá el arrastre vertical, el ajuste por teclado y la entrada numérica.
- **Pasos.** Diferenciá el estado de la nota, la selección para editar y el paso en reproducción. Mantené la marca de acento y la de slide como señales distintas. Atenuá los pasos que quedan fuera de la longitud del patrón.
- **Patrones y transporte.** Indicá con una raya el patrón que suena, incluso si se está editando otro. Dale más ancho a la tecla de reproducción e indicá su estado con un LED.
- **Menús.** Cubrí el panel con un diálogo que conserve Volver y Cerrar en la cabecera y la identidad del banco en el pie. En las filas de navegación, ubicá el valor o el indicador de avance a la derecha. En las filas de parámetros, usá la acción de la fila para recorrer los valores y conservá el orden de etiqueta y valor en las filas de solo lectura.
