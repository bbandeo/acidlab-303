// Panel MUTATE (diseño 2a «Industrial Creative»): componente controlado, va dentro de MenuShell.
// No guarda estado del proyecto ni suena por su cuenta: todo cambio sale por las props.

import type { JSX } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { mutationBudget } from "../creative/constraints";
import { presetPolicy, type CreativePolicy, type LockField, type MutationMode } from "../creative/types";
import { NOTES, PATTERN_KEYS, type Pattern, type PatternKey, type Step } from "../domain";
import { SCALES, type ScaleId } from "../generator";
import { Knob } from "../panel/knob";
import {
  applyBlockReason,
  confirmationKey,
  lockPadState,
  mutationPanelState,
  nextSeed,
  parseSeed,
  presetOf,
  signedDelta,
  toggleLock,
  variantStatus,
  warningText,
  type MutationConfig,
  type MutationSession,
  type Preset,
} from "./session";
import "./mutation-panel.css";

export { mutationPanelState } from "./session";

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
  /** Se llama solo después de confirmar el destino en la hoja del panel. */
  onApply: () => void;
  onCancel: () => void;
  /** Transporte existente (PLAY/STOP del panel). Sin estas dos props no se dibuja el botón. */
  playing?: boolean;
  onTogglePlay?: () => void;
  /**
   * Revisión del proyecto vigente (`projectRevision`). Si cambia con la hoja de destino abierta (edición,
   * deshacer, rehacer), la hoja se cierra: lo confirmado era otro estado del proyecto.
   */
  revision?: number;
}

type View = "explore" | "locks" | "advanced";
const VIEWS: readonly { id: View; label: string }[] = [
  { id: "explore", label: "EXPLORAR" },
  { id: "locks", label: "BLOQUEOS" },
  { id: "advanced", label: "AVANZADO" },
];
const MODES: readonly { id: MutationMode; label: string }[] = [
  { id: "rhythm", label: "RITMO" },
  { id: "melody", label: "MELODÍA" },
  { id: "expression", label: "EXPRESIÓN" },
  { id: "mixed", label: "MIXTO" },
];
const PRESETS: readonly { id: Preset; label: string }[] = [
  { id: "strict", label: "ESTRICTA" },
  { id: "experimental", label: "EXPERIMENTAL" },
  { id: "free", label: "LIBRE" },
];
const LANES: readonly { id: LockField; label: string; name: string }[] = [
  { id: "step", label: "PASO", name: "paso completo" },
  { id: "pitch", label: "NOTA", name: "nota" },
  { id: "gate", label: "GATE", name: "gate" },
  { id: "accent", label: "ACENTO", name: "acento" },
  { id: "slide", label: "SLIDE", name: "slide" },
];
const HARMONY: readonly { id: CreativePolicy["harmony"]["mode"]; label: string }[] = [
  { id: "strict", label: "ESTRICTA" },
  { id: "bounded", label: "ACOTADA" },
  { id: "free", label: "LIBRE" },
];
const DENSITY: readonly { id: CreativePolicy["density"]["mode"]; label: string }[] = [
  { id: "exact", label: "EXACTA" },
  { id: "bounded", label: "ACOTADA" },
  { id: "free", label: "LIBRE" },
];
const SCALE_IDS = Object.keys(SCALES) as ScaleId[];
const LIMIT_MAX = 16;

const p2 = (n: number) => String(n + 1).padStart(2, "0");
const variantLabel = (index: number | null) => (index === null ? "A" : `B${index + 1}`);
const octaveMark = (s: Step) => (s.octave > 0 ? "+" : s.octave < 0 ? "−" : "");
const noteName = (s: Step) => `${s.note}${octaveMark(s)}`;
const pitchValue = (s: Step) => NOTES.indexOf(s.note) + 12 * s.octave;
const activeNotes = (p: Pattern) => p.steps.slice(0, p.length).filter((s) => s.gate !== "off").length;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function policySummary(policy: CreativePolicy): string {
  const { harmony, density } = policy;
  const d = density.mode === "exact" ? "Misma densidad" : density.mode === "bounded" ? `Densidad ±${density.maxDelta}` : "Densidad libre";
  const h = harmony.mode === "strict"
    ? "sin notas nuevas fuera de escala"
    : harmony.mode === "bounded" ? `hasta ${harmony.maxNewOutsideScale} fuera de escala` : "armonía libre";
  return `${presetOf(policy) ? "" : "Personalizada · "}${d} · ${h}`;
}

/** Qué cambió en un paso, en palabras cortas. */
function describeChange(a: Step, b: Step): string {
  const on = (s: Step) => s.gate !== "off";
  if (!on(a) && on(b)) return `nota nueva ${noteName(b)}`;
  if (on(a) && !on(b)) return `${noteName(a)} pasa a silencio`;
  const parts: string[] = [];
  if (a.note !== b.note) parts.push(`nota ${a.note} → ${b.note}`);
  if (a.octave !== b.octave) parts.push(`octava ${b.octave > a.octave ? "↑" : "↓"}`);
  if (a.gate !== b.gate) parts.push(b.gate === "tie" ? "pasa a ligadura" : "deja la ligadura");
  if (a.accent !== b.accent) parts.push(`acento ${b.accent ? "+" : "−"}`);
  if (a.slide !== b.slide) parts.push(`slide ${b.slide ? "+" : "−"}`);
  return parts.join(" · ") || "cambio";
}

/** Contorno melódico decorativo: altura = nota, barra gruesa = acento, trazo fino = ligadura, enlace = slide. */
function Contour({ pattern, base, changed, outside, range }: {
  pattern: Pattern; base?: Pattern; changed?: readonly number[]; outside?: readonly number[]; range: [number, number];
}) {
  const [lo, hi] = range;
  const y = (s: Step) => (Math.min(hi, Math.max(lo, pitchValue(s))) - lo) / Math.max(1, hi - lo);
  let prev: number | null = null;
  let prevSlide = false;
  return (
    <span class="mut-ctr" aria-hidden="true">
      {pattern.steps.map((s, i) => {
        const dead = i >= pattern.length;
        const tone = outside?.includes(i) ? " amb" : changed?.includes(i) ? " chg" : s.accent ? " acc" : "";
        let bar: JSX.Element | null = null;
        let link: JSX.Element | null = null;
        if (!dead && s.gate === "on") {
          const yy = y(s);
          bar = <span class={`mut-bar${s.accent ? " thick" : ""}${tone}`} style={{ "--y": yy }} />;
          if (prevSlide && prev !== null && prev !== yy) {
            link = <span class={`mut-link${tone}`} style={{ "--y": Math.min(prev, yy), "--h": Math.abs(prev - yy) }} />;
          }
          prev = yy;
          prevSlide = s.slide;
        } else if (!dead && s.gate === "tie" && prev !== null) {
          bar = <span class={`mut-tie${tone}`} style={{ "--y": prev }} />;
        } else {
          prev = null;
          prevSlide = false;
        }
        const b = base?.steps[i];
        const ghost = !dead && b && b.gate === "on" && changed?.includes(i) && (s.gate !== "on" || y(b) !== y(s))
          ? <span class="mut-ghost" style={{ "--y": y(b) }} /> : null;
        return <span key={i} class={dead ? "mut-col dead" : "mut-col"}>{ghost}{link}{bar}</span>;
      })}
    </span>
  );
}

function Segmented<T extends string>({ label, caption, options, value, onPick, disabled }: {
  label: string; caption?: string; options: readonly { id: T; label: string }[]; value: T | null;
  onPick: (id: T) => void; disabled?: boolean;
}) {
  return (
    <div class="mut-seg" role="group" aria-label={label}>
      {caption && <span class="mut-seg-cap" aria-hidden="true">{caption}</span>}
      {options.map((o) => (
        <button key={o.id} type="button" class="mut-seg-btn" aria-pressed={value === o.id} disabled={disabled}
          onClick={() => { if (value !== o.id) onPick(o.id); }}>{o.label}</button>
      ))}
    </div>
  );
}

function Stepper({ label, value, onPrev, onNext, prevDisabled, nextDisabled, note }: {
  label: string; value: string; onPrev: () => void; onNext: () => void;
  prevDisabled?: boolean; nextDisabled?: boolean; note?: string;
}) {
  const id = useId();
  return (
    <div class="mut-step-row" role="group" aria-labelledby={id}>
      <span class="mut-step-label" id={id}>{label}{note && <span class="mut-step-note">{note}</span>}</span>
      <button type="button" class="mut-step-btn" aria-label={`${label}: anterior`} disabled={prevDisabled} onClick={onPrev}>‹</button>
      <span class="mut-step-value">{value}</span>
      <button type="button" class="mut-step-btn" aria-label={`${label}: siguiente`} disabled={nextDisabled} onClick={onNext}>›</button>
    </div>
  );
}

function LockIcon() {
  return <span class="mut-lock-icon" aria-hidden="true"><span /><span /></span>;
}

export function MutationPanel(props: MutationPanelProps): JSX.Element {
  const {
    session, sourceKey, destination, currentSourceValid, soundingId, pendingAudition,
    onSourceChange, onConfigChange, onGenerate, onSelect, onDestinationChange, onApply, onCancel,
    playing, onTogglePlay, revision = 0,
  } = props;
  const { config, source, batch, selected } = session;
  const state = mutationPanelState(session, currentSourceValid);
  const blockReason = applyBlockReason(session, currentSourceValid);
  const candidates = batch?.candidates ?? [];
  const chosen = selected === null ? undefined : candidates[selected];
  const genKey = `${session.sessionId}:${session.generation}`;

  const [view, setView] = useState<View>("explore");
  const [lane, setLane] = useState<LockField>("step");
  const [details, setDetails] = useState(false);
  const [intensityDrag, setIntensityDrag] = useState<number | null>(null);
  const [seedText, setSeedText] = useState(String(config.seed));
  const [seedError, setSeedError] = useState(false);
  // La hoja de destino y la última variante elegida valen solo para el lote en el que se abrieron.
  const [sheetKey, setSheetKey] = useState<string | null>(null);
  const [lastPick, setLastPick] = useState<{ key: string; index: number } | null>(null);
  const confirmKey = confirmationKey(session, revision);
  const sheet = sheetKey === confirmKey && !!chosen;

  const ids = useId();
  const primaryRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const sheetFirstRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setSeedText(String(config.seed));
    setSeedError(false);
  }, [config.seed]);
  useEffect(() => {
    if (selected !== null) setLastPick({ key: genKey, index: selected });
  }, [selected, genKey]);
  useEffect(() => {
    if (sheet) sheetFirstRef.current?.focus();
  }, [sheet]);
  // Foco pedido para después del render: recién ahí el dock dejó de ser `inert` y el botón principal
  // ya tiene su estado nuevo. Si el principal quedó deshabilitado (tras GENERAR), va a la tarjeta A.
  const focusNext = useRef<"primary" | "cards" | null>(null);
  useEffect(() => {
    const want = focusNext.current;
    if (!want) return;
    focusNext.current = null;
    const primary = primaryRef.current;
    const usable = primary && !primary.disabled ? primary : null;
    if (want === "cards" && usable && document.activeElement === usable) return;
    const card = rootRef.current?.querySelector<HTMLElement>(".mut-card");
    const scroll = rootRef.current?.querySelector<HTMLElement>(".mut-scroll");
    (want === "primary" ? usable ?? card ?? scroll : card ?? usable ?? scroll)?.focus();
  });
  // Otro estado del proyecto anula la confirmación pendiente; no reaparece aunque se vuelva atrás.
  const openedAt = useRef(revision);
  useEffect(() => {
    if (openedAt.current === revision) return;
    openedAt.current = revision;
    if (sheetKey === null) return;
    setSheetKey(null);
    focusNext.current = "primary";
  }, [revision]);

  const setConfig = (patch: Partial<MutationConfig>) => onConfigChange({ ...config, ...patch });
  const setPolicy = (policy: CreativePolicy) => setConfig({ policy });
  const { harmony, density } = config.policy;
  const intensity = intensityDrag ?? config.intensity;
  const budget = mutationBudget({ ...config, intensity, source });
  const variantTarget = lastPick?.key === genKey && candidates[lastPick.index] ? lastPick.index : candidates.length ? 0 : null;

  const status = (index: number | null) => variantStatus(session, index, soundingId, pendingAudition);
  const indices: (number | null)[] = [null, ...candidates.map((_, i) => i)];
  const soundingIndex = indices.find((i) => status(i).sounding);
  const queuedIndex = indices.find((i) => status(i).queued);
  const previewing = selected !== null || (soundingIndex !== undefined && soundingIndex !== null);

  const lcdStatus = !currentSourceValid ? "OBSOLETO"
    : queuedIndex !== undefined ? `${variantLabel(queuedIndex)} EN COLA`
    : soundingIndex !== undefined ? `SUENA ${variantLabel(soundingIndex)}`
    : batch ? `${candidates.length} VAR.` : "LISTO";
  const liveText = !currentSourceValid
    ? "El patrón cambió; volvé a generar"
    : [
      previewing ? "Vista previa — no guardada" : "",
      queuedIndex !== undefined ? `${variantLabel(queuedIndex)} en cola hasta el próximo compás`
        : soundingIndex !== undefined ? `Suena ${variantLabel(soundingIndex)}` : "",
    ].filter(Boolean).join(" · ") || "Sin vista previa";

  const sourcePitches = source.steps.slice(0, source.length).filter((s) => s.gate === "on").map(pitchValue);
  const range: [number, number] = sourcePitches.length
    ? [Math.min(...sourcePitches) - 2, Math.max(...sourcePitches) + 2] : [-2, 14];
  const scaleName = `${harmony.tonic} ${SCALES[harmony.scale].label.toLowerCase()}`;

  function closeSheet() {
    setSheetKey(null);
    focusNext.current = "primary";
  }

  // Escape con el foco perdido en <body> (fuera de todo control) también sale: la hoja primero.
  const escape = useRef(() => {});
  escape.current = () => (sheet ? closeSheet() : onCancel());
  useEffect(() => {
    const onDocumentKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (e.target !== document.body && e.target !== document.documentElement) return;
      e.preventDefault();
      escape.current();
    };
    document.addEventListener("keydown", onDocumentKey);
    return () => document.removeEventListener("keydown", onDocumentKey);
  }, []);

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    e.preventDefault();
    if (sheet) closeSheet();
    else onCancel();
  }

  function onTabKey(e: KeyboardEvent, index: number) {
    const delta = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!delta) return;
    e.preventDefault();
    const next = VIEWS[(index + delta + VIEWS.length) % VIEWS.length]!;
    setView(next.id);
    document.getElementById(`${ids}-tab-${next.id}`)?.focus();
  }

  function commitSeed(text: string) {
    const seed = parseSeed(text);
    if (seed === null) return setSeedError(true);
    setSeedError(false);
    if (seed !== config.seed) setConfig({ seed });
  }

  const lockCount = new Set(config.locks.map((l) => l.index)).size;

  function variantCard(index: number | null) {
    const { selected: isSel, sounding, queued } = status(index);
    const tags = [queued ? "EN COLA" : "", sounding ? "SUENA" : "", isSel ? "ELEGIDA" : ""].filter(Boolean);
    const dot = sounding ? "on" : queued ? "queued" : "";
    if (index === null) {
      return (
        <button type="button" class={`mut-card orig${isSel ? " sel" : ""}${sounding ? " play" : ""}`} aria-pressed={isSel}
          aria-label={`Original A, patrón ${sourceKey}, ${activeNotes(source)} de ${source.length} pasos activos${tags.length ? ", " + tags.join(", ").toLowerCase() : ""}`}
          onClick={() => onSelect(null)}>
          <span class="mut-card-head">
            <span class="mut-card-id">A · ORIG {sourceKey}</span>
            <span class="mut-card-tag">{dot && <span class={`mut-dot ${dot}`} />}{tags.join(" · ")}</span>
          </span>
          <Contour pattern={source} range={range} />
          <span class="mut-card-info">{activeNotes(source)}/{source.length} activos</span>
        </button>
      );
    }
    const c = candidates[index]!;
    const nOut = c.exceptions.outsideScaleSteps.length;
    const delta = signedDelta(c.exceptions.densityDelta);
    const info = c.changedSteps.length === 0 ? "sin cambios"
      : `${c.changedSteps.length} camb · dens ${delta}${nOut ? ` · ${nOut}◆` : ""}`;
    return (
      <button type="button" key={index} class={`mut-card${isSel ? " sel" : ""}${sounding ? " play" : ""}`} aria-pressed={isSel}
        aria-label={`Variante ${variantLabel(index)}, ${plural(c.changedSteps.length, "paso cambiado", "pasos cambiados")}, densidad ${delta}${nOut ? `, ${nOut} fuera de escala` : ""}${tags.length ? ", " + tags.join(", ").toLowerCase() : ""}`}
        onClick={() => onSelect(index)}>
        <span class="mut-card-head">
          <span class="mut-card-id">{variantLabel(index)}</span>
          <span class="mut-card-tag">{dot && <span class={`mut-dot ${dot}`} />}{tags.join(" · ")}</span>
        </span>
        <Contour pattern={c.pattern} base={source} changed={c.changedSteps} outside={c.exceptions.outsideScaleSteps} range={range} />
        <span class="mut-card-info">{info}</span>
      </button>
    );
  }

  function exploreView() {
    const emptyText = !batch
      ? budget
        ? `Sin lote. GENERAR crea hasta 4 variantes del patrón ${sourceKey} con un máximo de ${plural(budget, "paso modificado", "pasos modificados")}.`
        : "Intensidad 0: GENERAR devuelve el patrón igual, sin nada para aplicar."
      : candidates.length === 0 ? "El motor no encontró variantes dentro de estas reglas. Subí la intensidad o relajá la política." : "";
    return (
      <div class="mut-stack">
        <Segmented label="Patrón de origen" caption="ORIGEN" options={PATTERN_KEYS.map((k) => ({ id: k, label: k }))}
          value={sourceKey} onPick={onSourceChange} />
        <Segmented label="Modo de mutación" caption="MODO" options={MODES} value={config.mode} onPick={(mode) => setConfig({ mode })} />
        <Segmented label="Política creativa" caption="POLÍTICA" options={PRESETS} value={presetOf(config.policy)}
          onPick={(p) => setPolicy(presetPolicy(p, harmony.tonic, harmony.scale))} />
        <p class="mut-hint">{policySummary(config.policy)}</p>
        {!currentSourceValid && <p class="mut-warn" role="alert">El patrón cambió; volvé a generar</p>}
        <div class="mut-rule"><span>VARIANTES</span><span class="mut-rule-line" />
          <span class="mut-rule-value">{batch ? (candidates.length === 4 ? "4 VAR." : `${candidates.length} DE 4`) : ""}</span>
        </div>
        <div class="mut-cards" role="group" aria-label="Variantes">
          {variantCard(null)}
          {candidates.map((_, i) => variantCard(i))}
        </div>
        {emptyText && <p class="mut-empty">{emptyText}</p>}
        {state.warnings.length > 0 && (
          <ul class="mut-msgs" role="status" aria-label="Avisos del motor">
            {state.warnings.map((w) => <li key={w}>{warningText(w)}</li>)}
          </ul>
        )}
        {chosen && (
          <>
            <button type="button" class="mut-summary" aria-expanded={details} aria-controls={`${ids}-details`}
              onClick={() => setDetails(!details)}>
              <span class={state.outsideScaleSteps.length ? "mut-sum-mark amb" : "mut-sum-mark"} aria-hidden="true" />
              <span class="mut-summary-text">
                {variantLabel(selected)} · {plural(state.changedSteps.length, "cambio", "cambios")} · {state.densityDelta === 0 ? "misma densidad" : `densidad ${signedDelta(state.densityDelta)}`} · {state.outsideScaleSteps.length ? `${state.outsideScaleSteps.length} fuera de escala` : "todo en escala"}
              </span>
              <span class="mut-summary-toggle">{details ? "OCULTAR ▴" : "DETALLE ▾"}</span>
            </button>
            {details && (
              <ul class="mut-msgs detail" id={`${ids}-details`}>
                {state.changedSteps.map((i) => (
                  <li key={`c${i}`}>Δ P{p2(i)} · {describeChange(source.steps[i]!, chosen.pattern.steps[i]!)}</li>
                ))}
                {state.outsideScaleSteps.map((i) => (
                  <li key={`o${i}`} class="amb">◆ P{p2(i)} · {chosen.pattern.steps[i]!.note} fuera de {scaleName} · permitida por la política armónica</li>
                ))}
                {state.changedSteps.length === 0 && <li>Sin cambios respecto del original.</li>}
              </ul>
            )}
          </>
        )}
      </div>
    );
  }

  function locksView() {
    const laneInfo = LANES.find((l) => l.id === lane)!;
    return (
      <div class="mut-stack">
        <Segmented label="Atributo a proteger" options={LANES} value={lane} onPick={setLane} />
        <p class="mut-hint">
          {lane === "step"
            ? "Tocar un paso lo protege entero: nota, gate, acento y slide."
            : `Tocar un paso protege solo su ${laneInfo.name}; lo demás puede mutar. El bloqueo de paso completo manda.`}
        </p>
        <div class="mut-pads" role="group" aria-label={`Bloqueos de ${laneInfo.name}, pasos del patrón ${sourceKey}`}>
          {source.steps.map((s, i) => {
            const pad = lockPadState(config, i, lane, source.length);
            const others = config.locks.some((l) => l.index === i && l.field !== lane);
            const changed = state.changedSteps.includes(i);
            const label = s.gate === "on" ? s.note : s.gate === "tie" ? "–" : "";
            const lockText = pad.overridden ? "PASO" : pad.pressed ? "BLOQ." : "";
            const aria = [
              `Paso ${i + 1}`, label === "–" ? "ligadura" : label ? noteName(s) : "silencio",
              pad.inactive ? "fuera del largo" : pad.overridden ? "paso completo bloqueado" : `${laneInfo.name}: ${pad.pressed ? "bloqueo activo" : "libre"}`,
              others && !pad.overridden ? "otros campos bloqueados" : "",
              changed ? "cambia en la variante elegida" : "",
            ].filter(Boolean).join(", ");
            const blocked = pad.inactive || pad.overridden;
            return (
              <button key={i} type="button"
                class={`mut-pad${s.gate !== "off" && !pad.inactive ? " lit" : ""}${pad.pressed || pad.overridden ? " locked" : ""}${pad.inactive ? " dead" : ""}`}
                aria-pressed={pad.pressed || pad.overridden} aria-label={aria} disabled={pad.inactive} aria-disabled={blocked}
                onClick={() => { if (!blocked) onConfigChange(toggleLock(config, i, lane)); }}>
                {s.accent && !pad.inactive && <span class="mut-pad-acc" aria-hidden="true" />}
                {s.slide && !pad.inactive && <span class="mut-pad-sld" aria-hidden="true" />}
                <span class="mut-pad-note" aria-hidden="true">{label}{s.gate === "on" && <sup>{octaveMark(s)}</sup>}</span>
                <span class={changed ? "mut-pad-num chg" : "mut-pad-num"} aria-hidden="true">{p2(i)}{changed ? " Δ" : ""}</span>
                {(pad.pressed || pad.overridden || others) && !pad.inactive && (
                  <span class={pad.pressed || pad.overridden ? "mut-pad-lock" : "mut-pad-lock dim"} aria-hidden="true">
                    <LockIcon />{lockText && <span class="mut-pad-lock-text">{lockText}</span>}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div class="mut-lock-foot">
          <span class="mut-hint">{lockCount ? plural(lockCount, "posición protegida", "posiciones protegidas") : "Sin bloqueos · todo puede mutar"}</span>
          <button type="button" class="mut-key" disabled={!config.locks.length} onClick={() => setConfig({ locks: [] })}>LIMPIAR</button>
        </div>
      </div>
    );
  }

  function advancedView() {
    const tonicIndex = NOTES.indexOf(harmony.tonic);
    const scaleIndex = SCALE_IDS.indexOf(harmony.scale);
    const cycle = <T,>(xs: readonly T[], i: number, d: number) => xs[(i + d + xs.length) % xs.length]!;
    const setHarmony = (patch: Partial<CreativePolicy["harmony"]>) => setPolicy({ ...config.policy, harmony: { ...harmony, ...patch } });
    const setDensity = (patch: Partial<CreativePolicy["density"]>) => setPolicy({ ...config.policy, density: { ...density, ...patch } });
    const seedId = `${ids}-seed`;
    return (
      <div class="mut-stack">
        <div class="mut-seed">
          <label class="mut-seg-cap" for={seedId}>SEMILLA</label>
          <input id={seedId} class="mut-seed-input" type="text" inputMode="numeric" autoComplete="off" spellcheck={false}
            aria-describedby={`${seedId}-help`} aria-invalid={seedError} value={seedText}
            onInput={(e) => setSeedText(e.currentTarget.value)}
            onChange={(e) => commitSeed(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Enter") commitSeed(e.currentTarget.value); }} />
          <button type="button" class="mut-key" onClick={() => setConfig({ seed: nextSeed(config.seed) })}>SIGUIENTE</button>
        </div>
        <p id={`${seedId}-help`} class={seedError ? "mut-warn" : "mut-hint"} role={seedError ? "alert" : undefined}>
          {seedError ? "Semilla inválida: entero entre 0 y 4294967295." : "Entero de 32 bits (0–4294967295). Cambiarla no regenera: tocá GENERAR."}
        </p>
        <div class="mut-rows">
          <Stepper label="TÓNICA" value={harmony.tonic}
            onPrev={() => setHarmony({ tonic: cycle(NOTES, tonicIndex, -1) })} onNext={() => setHarmony({ tonic: cycle(NOTES, tonicIndex, 1) })} />
          <Stepper label="ESCALA" value={SCALES[harmony.scale].label.toUpperCase()}
            onPrev={() => setHarmony({ scale: cycle(SCALE_IDS, scaleIndex, -1) })} onNext={() => setHarmony({ scale: cycle(SCALE_IDS, scaleIndex, 1) })} />
        </div>
        <p class="mut-hint">Solo para esta mutación: no cambia el generador del proyecto.</p>
        <div class="mut-sub">POLÍTICA ARMÓNICA</div>
        <Segmented label="Política armónica" options={HARMONY} value={harmony.mode} onPick={(mode) => setHarmony({ mode })} />
        <Stepper label="MÁX. NUEVAS FUERA DE ESCALA" note={harmony.mode === "bounded" ? " · 0–16" : " · 0–16, solo con ACOTADA"}
          value={String(harmony.maxNewOutsideScale)}
          prevDisabled={harmony.mode !== "bounded" || harmony.maxNewOutsideScale <= 0}
          nextDisabled={harmony.mode !== "bounded" || harmony.maxNewOutsideScale >= LIMIT_MAX}
          onPrev={() => setHarmony({ maxNewOutsideScale: harmony.maxNewOutsideScale - 1 })}
          onNext={() => setHarmony({ maxNewOutsideScale: harmony.maxNewOutsideScale + 1 })} />
        <div class="mut-sub">POLÍTICA DE DENSIDAD</div>
        <Segmented label="Política de densidad" options={DENSITY} value={density.mode} onPick={(mode) => setDensity({ mode })} />
        <Stepper label="NOTAS RESPECTO DEL ORIGINAL" note={density.mode === "bounded" ? " · 0–16" : " · 0–16, solo con ACOTADA"}
          value={`±${density.maxDelta}`}
          prevDisabled={density.mode !== "bounded" || density.maxDelta <= 0}
          nextDisabled={density.mode !== "bounded" || density.maxDelta >= LIMIT_MAX}
          onPrev={() => setDensity({ maxDelta: density.maxDelta - 1 })}
          onNext={() => setDensity({ maxDelta: density.maxDelta + 1 })} />
      </div>
    );
  }

  // Sin lote vigente, o con el origen cambiado, la acción principal es generar; si no, aplicar.
  const canOpenApply = !!batch && currentSourceValid;
  const primaryLabel = canOpenApply
    ? `APLICAR ${selected === null ? "" : variantLabel(selected) + " "}▸`
    : batch ? "↻ VOLVER A GENERAR" : "↻ GENERAR VARIANTES";
  const over = destination !== sourceKey;
  const selLabel = variantLabel(selected);

  return (
    <div class="mut" ref={rootRef} onKeyDown={onKeyDown}>
      <div class="mut-top" inert={sheet}>
        <div class="mut-hero">
          <div class="mut-lcd">
            <span class="mut-lcd-small">ORIGEN {sourceKey}</span>
            <span class="mut-lcd-small right">{lcdStatus}</span>
            <span class="mut-lcd-int"><span class="mut-lcd-big">{intensity}</span><span class="mut-lcd-small">% INT</span></span>
            <span class="mut-lcd-budget">
              <span class="mut-lcd-mid">{budget}/{source.length}</span>
              <span class="mut-lcd-small">{chosen ? `PASOS MÁX · ${state.changedSteps.length} CAMB` : "PASOS MÁX"}</span>
            </span>
          </div>
          <div class="mut-knob">
            <Knob label="INTENSIDAD" value={intensity} min={0} max={100} step={1} unit="%" initial={25}
              preview={setIntensityDrag}
              commit={(v) => { setIntensityDrag(null); if (v !== config.intensity) setConfig({ intensity: v }); }}
              cancel={() => setIntensityDrag(null)} />
          </div>
        </div>
        <div class="mut-tabs" role="tablist" aria-label="Vistas de MUTATE">
          {VIEWS.map((v, i) => (
            <button key={v.id} type="button" role="tab" id={`${ids}-tab-${v.id}`} aria-selected={view === v.id}
              aria-controls={`${ids}-view`} tabIndex={view === v.id ? 0 : -1} class="mut-tab"
              onClick={() => setView(v.id)} onKeyDown={(e) => onTabKey(e, i)}>
              {v.label}
              {v.id === "locks" && lockCount > 0 && <span class="mut-badge" aria-label={`${lockCount} bloqueados`}>{lockCount}</span>}
            </button>
          ))}
        </div>
      </div>

      <div class="mut-scroll" inert={sheet} role="tabpanel" id={`${ids}-view`} aria-labelledby={`${ids}-tab-${view}`} tabIndex={0}>
        {view === "explore" ? exploreView() : view === "locks" ? locksView() : advancedView()}
      </div>

      <div class="mut-dock" inert={sheet}>
        <div class={onTogglePlay ? "mut-transport" : "mut-transport no-play"}>
          {onTogglePlay && (
            <button type="button" class={playing ? "mut-play on" : "mut-play"} aria-pressed={!!playing} onClick={onTogglePlay}>
              <span class="mut-led" aria-hidden="true" />{playing ? "STOP" : "PLAY"}
            </button>
          )}
          <div class="mut-ab" role="group" aria-label="Qué se escucha">
            <button type="button" class="mut-seg-btn" aria-pressed={selected === null} onClick={() => { if (selected !== null) onSelect(null); }}>ORIGINAL A</button>
            <button type="button" class="mut-seg-btn" aria-pressed={selected !== null} disabled={variantTarget === null}
              onClick={() => { if (variantTarget !== null && selected !== variantTarget) onSelect(variantTarget); }}>
              {variantTarget === null ? "VARIANTE" : `VARIANTE ${variantLabel(selected ?? variantTarget)}`}
            </button>
          </div>
        </div>
        <div class="mut-actions">
          <button type="button" class="mut-key" onClick={onCancel}>CANCELAR</button>
          <button type="button" ref={primaryRef} class="mut-primary"
            disabled={canOpenApply && !state.canApply} aria-describedby={`${ids}-why`}
            onClick={() => {
              if (canOpenApply) return setSheetKey(confirmKey);
              focusNext.current = "cards";
              onGenerate();
            }}>{primaryLabel}</button>
        </div>
        <div class="mut-why" id={`${ids}-why`}>{canOpenApply ? blockReason ?? "" : ""}</div>
        <div class={previewing && currentSourceValid ? "mut-status preview" : !currentSourceValid ? "mut-status stale" : "mut-status"}
          role="status" aria-live="polite">{liveText}</div>
      </div>

      {sheet && chosen && (
        <div class="mut-sheet-back">
          <div class="mut-sheet" role="alertdialog" aria-modal="true" aria-labelledby={`${ids}-sheet-title`} aria-describedby={`${ids}-sheet-body`}>
            <span class="mut-sheet-title" id={`${ids}-sheet-title`}>APLICAR VARIANTE {selLabel}</span>
            <div class="mut-sheet-lcd">
              {[["ORIGEN", sourceKey], ["VARIANTE", selLabel], ["CAMBIOS", String(state.changedSteps.length)], ["DENSIDAD", signedDelta(state.densityDelta)]].map(([l, v]) => (
                <span key={l} class="mut-sheet-cell"><span class="mut-lcd-small">{l}</span><span class="mut-lcd-mid">{v}</span></span>
              ))}
            </div>
            <span class="mut-sub">DESTINO</span>
            <div class="mut-dest" role="group" aria-label="Patrón de destino">
              {PATTERN_KEYS.map((k) => (
                <button key={k} type="button" class="mut-dest-btn" aria-pressed={destination === k}
                  onClick={() => { if (destination !== k) onDestinationChange(k); }}>
                  <span class="mut-dest-key">{k}</span>
                  <span class="mut-dest-sub">{k === sourceKey ? "ORIGEN" : "REEMPLAZA"}</span>
                </button>
              ))}
            </div>
            <p class="mut-sheet-body" id={`${ids}-sheet-body`}>
              {over
                ? `El patrón ${destination} se reemplaza por ${selLabel}. El origen ${sourceKey} no cambia. Se puede deshacer.`
                : `${selLabel} reemplaza al patrón ${sourceKey} de origen. Se puede deshacer.`}
            </p>
            <div class="mut-sheet-actions">
              <button type="button" ref={sheetFirstRef} class="mut-key" onClick={closeSheet}>VOLVER</button>
              <button type="button" class="mut-primary" disabled={!state.canApply}
                onClick={() => { setSheetKey(null); onApply(); }}>
                {over ? `SOBRESCRIBIR ${destination}` : `APLICAR EN ${destination}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
