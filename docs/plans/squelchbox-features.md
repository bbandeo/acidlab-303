# Plan: tareas por feature para acidlab-303 (ideas tomadas de SquelchBox)

## Para la sesión que ejecuta este plan
- **Repo:** `/home/kbzadev/orca/workspaces/acidlab-303`, commit 887ef76, dos commits por delante de `origin`. La app está en `web/` (Preact + Vite + vitest).
- **Primer paso:** copiar este archivo a `docs/plans/squelchbox-features.md` del repo y marcar ahí los `[ ]` a medida que se terminan.
- **Referencia SquelchBox:** ya no está en disco, porque estaba en un scratchpad que se borra. Si hace falta, clonar `https://github.com/Hornfisk/squelchbox` en el scratchpad de la sesión. Es GPL-3.0: leerlo para entender la técnica, nunca copiar código. Archivos útiles: `src/dsp/filter_diode.rs`, `src/dsp/envelope.rs`, `src/dsp/voice.rs`, `src/sequencer/clock.rs`, `src/util/midi_export.rs`, `src/midi_cc.rs`.
- **Ritmo:** una feature por vez. Tests y lint en verde antes de pasar a la siguiente. Hacer commit solo si el usuario lo pide, en una rama, nunca en `main`, y no hacer push.
- **Idioma:** el código, los comentarios y la interfaz siguen en español rioplatense, como el resto del repo.

## Contexto
El análisis de SquelchBox (sinte 303 en Rust, GPL-3.0) dejó técnicas de DSP, secuenciador y exportación que le faltan a acidlab-303. Este plan las convierte en tareas por feature sobre la copia local `/home/kbzadev/orca/workspaces/acidlab-303` (commit 887ef76). El código de la app está en `web/`.

**Regla de licencia:** SquelchBox es GPL-3.0 y acidlab no tiene LICENSE. Todo se reimplementa desde la técnica o desde referencias públicas (Zavalishin, *The Art of VA Filter Design*). No se copia código.

**Reglas de compatibilidad, para todas las tareas:**
- Los campos nuevos de `Tone` o `Project` son opcionales y toman su default al parsear. Es el mismo patrón que `tuning` en `parseProjectText` (`web/src/project.ts:88`). `format`/`version: 1` no cambian.
- Nada de esto cambia `.seq` ni SysEx (`web/src/codec.ts`). Swing y gate son ajustes de escucha y de `.mid`; la interfaz lo indica.
- Cada tarea suma tests en `web/tests/` y pasa `npm test` y `npm run lint` en `web/`.

---

## Feature 1: sonido más fiel con nodos nativos (F12, parte 1). Esfuerzo S
Archivo: `web/src/synth.ts` (`AcidSynth.ensure`, `applyTone`, `schedule`).
- [x] **1.1 Envolvente del filtro en octavas.** Conectar `filterDepth` a `filter.detune` en lugar de `filter.frequency`. Reescribir `noteEnvelope().excursion` en cents: `envelope/50 × 2400` sin acento y el doble con acento, con techo en 8 kHz (limitar `filter.frequency` + detune). Actualizar `tests/synth.test.ts`, que hoy fija 1250/2500 Hz.
- [x] **1.2 Paso-altos entre oscilador y filtro.** Biquad highpass de 30 Hz entre `osc` y `filter`.
- [x] **1.3 Paso-altos después del filtro, atado a la resonancia.** Highpass con `30 + 220·r²` Hz (`r` = resonance/30), actualizado en `applyTone`. Expuesto como función pura `postHpHz(tone)` para poder probarlo.
- [x] **1.4 Compensación de volumen con la resonancia.** Ganancia `1 + 0.35·r` en un nodo nuevo antes de `out`. Función pura `resoComp(tone)`.
- [x] **1.5 Deriva analógica.** Dos `OscillatorNode` senoidales a 0,27 y 0,19 Hz, con ganancias hacia `osc.detune` (±3 cents en total) y `filter.detune` (±1 % ≈ ±17 cents).
- [x] **1.6 Saturación asimétrica del VCA.** Curva `x/√(1+x²)` con sesgo 0,12, restando el desplazamiento de continua, en un WaveShaper después del VCA. Test: `curve[1024] ≈ 0` y forma asimétrica.

## Feature 2: onda cuadrada y perilla de slide. Esfuerzo S
Archivos: `web/src/project.ts`, `web/src/synth.ts`, `web/src/app.tsx`.
- [ ] **2.1** `Tone.waveform: "saw" | "square"`, default `"saw"`, opcional al parsear. Selector en el panel junto a Drive. `osc.type` se actualiza en `applyTone`.
- [ ] **2.2** `slide` en `TONE_CONTROLS` (20–200 ms, default 60). Si falta al parsear, toma el default. En `schedule` se usa `setTargetAtTime(freq, t, slide/1000/4.6)`.
- [ ] **2.3** Tests en `tests/project.test.ts`: un proyecto sin estos campos carga con los defaults y un valor fuera de rango da error.

## Feature 3: operaciones de patrón (F06). Esfuerzo S
Archivos: `web/src/domain.ts` (funciones puras), `web/src/app.tsx` (menú).
- [ ] **3.1** `rotatePattern(p, n)` circular dentro de `p.length`. Después aplica la normalización: el primer paso activo no puede ser `tie`, y `tie` copia la nota del último `on`. Para eso se exporta `normalize` de `generator.ts` o se mueve a `domain.ts`.
- [ ] **3.2** `transposePattern(p, semis)`, que lleva la octava si se pasa del rango. Si una nota queda fuera de −1..1, se rechaza la operación.
- [ ] **3.3** Copiar entre slots y limpiar. Revisar primero si "Reemplaza el patrón {destination}" (`app.tsx:597`) ya lo cubre.
- [ ] **3.4** Cada operación pasa por `commit(...)` con etiqueta para que se pueda deshacer. Tests en `tests/domain.test.ts`.

## Feature 4: exportar MIDI `.mid` (F11). Esfuerzo S
Archivo nuevo: `web/src/midi-file.ts`. Integración en el menú de exportación de `app.tsx`, con `deliver()` de `web/src/io.ts`.
- [ ] **4.1** `encodeSmf(pattern, bpm, opts?) → Uint8Array`:
  - SMF formato 0, 96 PPQ, 24 ticks por paso, meta de tempo y VLQ escrito a mano;
  - la nota dura 7/8 del paso; un `tie` alarga la nota anterior;
  - con slide, el note-off cae 1 tick después del note-on siguiente;
  - velocidad 110 con acento y 90 sin;
  - con `pattern.triplet`, 32 ticks por paso (tresillos de corchea);
  - si dos eventos caen en el mismo tick, el note-off va primero.
- [ ] **4.2** Exportar uno o los 4 patrones: banco = A→B→C→D seguidos en una pista.
- [ ] **4.3** Tests: cabecera `MThd`/`MTrk`, largos, deltas y caso tie/slide, con bytes esperados escritos a mano.

## Feature 5: reproducir la cadena A→B→C→D (F07). Esfuerzo S
Archivos: `web/src/synth.ts`, `web/src/app.tsx`.
- [ ] **5.1** `AcidSynth.chain: Pattern[] | null`. En `tick()`, cuando `index` vuelve a 0, se pasa al siguiente patrón. Así el cambio cae al final del loop, también para cambios manuales de patrón durante la reproducción, que quedan en cola.
- [ ] **5.2** `onStep` también informa qué patrón suena, para resaltar A/B/C/D en la interfaz.
- [ ] **5.3** Lógica de avance como función pura (`nextPosition(chain, pi, i)`) con tests.

## Feature 6: swing, duración del gate y tap tempo. Esfuerzo S
Archivos: `web/src/synth.ts`, `web/src/project.ts`, `web/src/app.tsx`.
- [ ] **6.1** `Project.swing` (0–0,75, default 0) y `Project.gate` (0,1–1, default 0,55), opcionales al parsear. `stepDuration` pasa a `stepLength(bpm, triplet, swing, i)`: el paso par dura `d·(1+swing)` y el impar `d·(1−swing)`.
- [ ] **6.2** En `schedule`, el gate se cierra en `dur·gate` en lugar del 0,55 fijo.
- [ ] **6.3** Al cambiar el BPM durante la reproducción, `nextTime` se reescala para conservar la posición dentro del paso.
- [ ] **6.4** Tap tempo: promedio de los últimos 4 intervalos, limitado a 80–160 (el rango que valida `parseProjectText`).
- [ ] **6.5** `.mid` (Feature 4) aplica swing en los ticks. La interfaz marca "solo preview/.mid, no va al TD-3".
- [ ] **6.6** Tests: un par de pasos dura siempre `2d` con cualquier swing; la posición se conserva al cambiar el BPM.

## Feature 7: exportar WAV en el navegador. Esfuerzo S–M (depende de 1, 2 y 5)
Archivos: `web/src/synth.ts` (refactor), `web/src/wav.ts` (nuevo).
- [ ] **7.1** Separar la construcción del grafo de `ensure()` en `buildGraph(ctx: BaseAudioContext)`, para usarla también con un `OfflineAudioContext`.
- [ ] **7.2** `renderOffline(patterns, bpm, tone, loops)`: llama a `schedule()` en un bucle con tiempos absolutos (sin `setInterval`) y termina con `startRendering()`.
- [ ] **7.3** `encodeWav(AudioBuffer) → Blob` PCM de 16 bits, con test de cabecera. Opción en el menú de exportación.

## Feature 8: entrada MIDI CC desde controladores. Esfuerzo S
Archivos: `web/src/midi.ts`, `web/src/midi-panel.tsx`.
- [ ] **8.1** `openMidi` ya pide acceso. Se suma la escucha de `inputs` y el mapa CC → `ToneKey`: 74 cutoff, 71 resonance, 72 decay, 73 envelope, 16 accent, 5 slide, 12 tuning, 13 drive. El volumen (CC 7) va a `setVolume`.
- [ ] **8.2** Los mensajes CC pasan por `previewTone` y se guardan en el historial con debounce, para no generar un undo por cada mensaje.
- [ ] **8.3** Función pura `ccToTone(cc, value, tone)` con tests. Queda detrás de la misma flag experimental de MIDI.

## Feature 9: voz con AudioWorklet y escalera de diodos (F12, parte 2). Esfuerzo M–L (después de 1–7)
Archivos nuevos: `web/src/dsp/ladder.ts`, `dsp/envelopes.ts`, `dsp/voice.ts` (TS puro), `web/src/worklet/voice-processor.ts`.
- [ ] **9.1** Escalera TPT de 4 polos:
  - el primer polo a 2·fc;
  - paso-altos de 30 Hz en la realimentación;
  - saturación `x − x³/6` por etapa, con sesgos;
  - K máximo 4,0;
  - la resonancia baja entre 3 y 10 kHz;
  - sobremuestreo ×2 con halfband.
- [ ] **9.2** Envolventes:
  - volumen fijo: 1 ms de ataque, sostiene, 16 ms de caída;
  - filtro: potencia de duración `decay·0,75`;
  - acento acumulativo: capacitor con τ 80 ms y paso-bajos de τ 4 ms; solo afecta volumen y corte.
- [ ] **9.3** El secuenciador manda eventos con tiempo (`{t, note, accent, slide, gateOff}`) por `port.postMessage`. El worklet los ejecuta con precisión de muestra. Los nodos nativos quedan como respaldo si no hay `audioWorklet`.
- [ ] **9.4** Tests de propiedades en vitest sobre las clases puras:
  - nada de NaN ni explosiones en los extremos;
  - con resonancia 1 el pico es al menos 1,5 veces el de resonancia 0;
  - el filtro se apaga solo;
  - los acentos seguidos se apilan.
- [ ] **9.5** Configurar Vite para el módulo del worklet (`new URL(..., import.meta.url)`) y comprobar que funciona sin conexión con el PWA.

## Feature 10: efectos (opcional). Esfuerzo M
- [ ] **10.1** Delay sincronizado al tempo (DelayNode + highpass/lowpass de 3 kHz en la realimentación), con mezcla.
- [ ] **10.2** `DynamicsCompressorNode` (−14 dB, 2,5:1) como compresión de volumen, más un limitador al final.
- [ ] **10.3** Parámetros en `Tone`, opcionales al parsear.

---

## Orden sugerido
1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10. Cada feature es un commit (o PR) que se puede probar por separado. Nada sale de la copia local sin pedírtelo.

## Verificación
- En `web/`: `npm test`, `npm run lint` y `npx tsc --noEmit` después de cada feature.
- Escucha manual con `npm run dev` (skill `run` o el navegador de Orca) en cada feature de audio: comparar antes y después con el mismo banco y la misma semilla.
- Compatibilidad: cargar un proyecto guardado antes del cambio (fixture en `tests/project.test.ts`) y un `.seq` de `seq/`. Exportar otra vez el `.seq` debe dar los mismos bytes.
- `.mid` y `.wav`: abrir los archivos exportados en un DAW o con `ffprobe` para revisar duración y tempo.
