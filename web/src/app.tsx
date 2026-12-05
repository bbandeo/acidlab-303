import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { BankError, clearPattern, cloneBank, clonePattern, NOTES, PATTERN_KEYS, rotatePattern, transposePattern, type Bank, type Pattern, type PatternKey, type Step } from "./domain";
import { generate, SCALES, STYLES, type GenerateOptions, type ScaleId, type StyleId } from "./generator";
import { deliver, download, importFile, jsonFile, midiFile, seqFiles, wavFile, type Imported } from "./io";
import { CC_VOLUME, ccToTone, ccToVolume, listenControlChange, midiFlagEnabled, nextBurst, setMidiFlag, type Burst } from "./midi";
import { MidiPanel } from "./midi-panel";
import { addTap, BPM_RANGE, createProject, DEFAULT_GENERATOR, DEFAULT_TONE, DELAY_DIVISIONS, GROOVE_CONTROLS, newId, parseGenerator, parseProjectText, previewTone, projectText, tapBpm, TONE_CONTROLS, WAVEFORMS, type DelayDivision, type GrooveKey, type Project, type ToneKey, type Waveform } from "./project";
import { allowWrite, createExport, fileName, fingerprint, pickers, projectFile, writeExport, writeProject, type ExportBatch, type FileTarget, type Folder } from "./project-files";
import { deleteDrafts, getDrafts, getFolder, getSavedTarget, putFolder, putSaved, type Draft } from "./project-storage";
import { MANUALS, SHEETS } from "./guides";
import { ManualAsk } from "./manual-ask";
import { SAMPLES } from "./samples";
import { deleteBank, getPref, listBanks, setPref } from "./storage";
import { AcidSynth, loopsDuration, renderTail } from "./synth";
import { wavGain } from "./wav";
import { useProject } from "./use-project";
import { zipFiles } from "./zip";
import { dragValue, sliderKey, THEMES, trackDrag } from "./panel/gesture";
import { Knob } from "./panel/knob";
import { Scope } from "./panel/scope";
import { draftKey, parseSeen, splitDrafts, unseenDrafts } from "./panel/draft-inbox";
import { getPanelTheme, PANEL_THEMES, resolvePanelTheme, type PanelTheme } from "./panel/themes";
import { ActionRow, InfoRow, MenuItem, MenuNote, MenuShell, PrimaryButton, MenuConfirmation, SwitchRow } from "./panel/menu";
import { adjacentSection, backFrom, consumeMutationExit, enterScreen, needsMutationExitConfirmation, pagerAcceptsSwipe, replaceSection, SECTIONS, type MenuFocus, type Navigation, type Route, type Screen, type Section } from "./panel/navigation";
import { bindSwipeSurface, type SwipeDirection } from "./panel/swipe";
import { ChoiceControl, NumberControl, SeedControl, useValueEditorHost } from "./panel/value-editor";
import { MutationPanel } from "./creative-ui/mutation-panel";
import {
  applyMutation, auditionTarget, changeSource, configureMutation, confirmationKey, generateMutation, isCurrentSource, openMutation,
  prepareApply, projectRevision, selectCandidate, type MutationConfig, type MutationSession,
} from "./creative-ui/session";
import { version } from "../package.json";

const randomSeed = () => Math.floor(Math.random() * 100000);
const legacyBpm = () => Math.min(BPM_RANGE.max, Math.max(BPM_RANGE.min, Number(getPref("bpm")) || 128));
const pad = (n: number) => String(n).padStart(2, "0");

function loadOpts(): GenerateOptions {
  const seed = randomSeed();
  try {
    const raw = getPref("gen");
    if (raw) return parseGenerator({ ...JSON.parse(raw), seed });
  } catch {
    // Las preferencias antiguas pueden faltar o estar dañadas.
  }
  return { ...DEFAULT_GENERATOR, seed };
}

function loadVolume(): number {
  const v = Number(getPref("volume") ?? 70);
  return Number.isInteger(v) && v >= 0 && v <= 100 ? v : 70;
}

function loadTheme(): PanelTheme {
  return resolvePanelTheme(new URLSearchParams(location.search).get("theme"), getPref("theme"));
}

type OpenRequest = { project: Project; target: FileTarget | null; draft?: Draft };
type SeqImport = Extract<Imported, { kind: "pattern" }>;
const gateName: Record<Step["gate"], string> = { on: "Sonido", off: "Silencio", tie: "Ligadura" };
const cancelled = (e: unknown) => e instanceof DOMException && e.name === "AbortError";
/** Sesión de MUTATE y la sesión de proyecto en la que se abrió: si esa cambia, la exploración ya no vale. */
type Mutation = { session: MutationSession; project: string };
type MutationWrite = { sessionId: string; project: Project; destination: PatternKey };

/** Controles del panel, en dos filas de cinco. Volume es local; el resto vive en el proyecto. */
const PANEL_KNOBS: { key: ToneKey | "waveform" | "volume"; label: string }[] = [
  { key: "tuning", label: "TUNING" }, { key: "cutoff", label: "CUT OFF" },
  { key: "resonance", label: "RESO" }, { key: "envelope", label: "ENV MOD" },
  { key: "decay", label: "DECAY" }, { key: "accent", label: "ACCENT" },
  { key: "slide", label: "SLIDE" }, { key: "waveform", label: "WAVE" },
  { key: "drive", label: "DRIVE" }, { key: "volume", label: "VOLUME" },
];
const WAVE_LABELS: Record<Waveform, { text: string; name: string }> = {
  saw: { text: "SAW", name: "Diente de sierra" },
  square: { text: "SQR", name: "Cuadrada" },
};
const VOLUME = { min: 0, max: 100, step: 1, unit: "%", initial: 70 };
/** Vueltas que se pueden pedir al exportar a .wav. */
const WAV_LOOPS = [1, 2, 4, 8] as const;
const TONICS = NOTES.map((value) => ({ value, label: value.replace("#", "♯") }));
const GENERATOR_SCALES = (Object.keys(SCALES) as ScaleId[]).map((value) => ({ value, label: SCALES[value].label }));
const GENERATOR_STYLES = (Object.keys(STYLES) as StyleId[]).map((value) => ({ value, label: STYLES[value].label }));
const DELAY_TIMES = DELAY_DIVISIONS.map((value) => ({ value, label: value }));
const WAV_LOOP_OPTIONS = WAV_LOOPS.map((value) => ({ value, label: String(value) }));

// Notas de un paso como índice 0–35 (octava −1 a +1), para tocar y arrastrar semitonos.
const noteIndex = (s: Step) => (s.octave + 1) * 12 + NOTES.indexOf(s.note);
function withNote(s: Step, index: number): Step {
  const n = ((index % 36) + 36) % 36;
  return { ...s, note: NOTES[n % 12]!, octave: (Math.floor(n / 12) - 1) as Step["octave"] };
}
const tapStep = (s: Step): Step => s.gate === "off" ? { ...s, gate: "on" } : withNote(s, noteIndex(s) + 1);
const LONG_PRESS_MS = 420;
const DRAG_SLOP = 10;
const PX_PER_SEMITONE = 14;

const ROTATIONS = [
  { label: "Rotar a la izquierda", sub: "Adelanta un paso, dentro del largo", by: -1 },
  { label: "Rotar a la derecha", sub: "Atrasa un paso, dentro del largo", by: 1 },
];
const TRANSPOSITIONS = [
  { label: "Subir un semitono", semis: 1 }, { label: "Bajar un semitono", semis: -1 },
  { label: "Subir una octava", semis: 12 }, { label: "Bajar una octava", semis: -12 },
];
const percent = (ratio: number) => `${Math.round(ratio * 100)}%`;
const onOff = (on: boolean) => on ? "ENCENDIDO" : "APAGADO";
const FX_KNOBS = [{ control: "delayMix", label: "MEZCLA" }, { control: "delayFeedback", label: "REPETICIONES" }] as const;

/** Una marca por paso, para ver en el menú el efecto de rotar y transponer. */
const stepMark = (s: Step) => s.gate === "off" ? "·" : s.gate === "tie" ? "—"
  : `${s.note}${s.octave > 0 ? "+" : s.octave < 0 ? "−" : ""}`;

const sounding = (s: Step): Step["gate"] => s.gate === "off" ? "on" : s.gate;
/** Barra que aparece al mantener un paso. */
const STRIP: { label: string; active: (s: Step) => boolean; change: (s: Step) => Step }[] = [
  { label: "OCT−", active: (s) => s.octave === -1, change: (s) => ({ ...s, octave: Math.max(-1, s.octave - 1) as Step["octave"] }) },
  { label: "OCT+", active: (s) => s.octave === 1, change: (s) => ({ ...s, octave: Math.min(1, s.octave + 1) as Step["octave"] }) },
  { label: "ACC", active: (s) => s.accent, change: (s) => ({ ...s, accent: !s.accent, gate: sounding(s) }) },
  { label: "SLIDE", active: (s) => s.slide, change: (s) => ({ ...s, slide: !s.slide, gate: sounding(s) }) },
  { label: "TIE", active: (s) => s.gate === "tie", change: (s) => ({ ...s, gate: s.gate === "tie" ? "on" : "tie" }) },
  { label: "REST", active: (s) => s.gate === "off", change: (s) => ({ ...s, gate: s.gate === "off" ? "on" : "off" }) },
];

function stepDescription(s: Step, beyond: boolean): string {
  const body = s.gate === "on" ? `${s.note}, octava ${s.octave}${s.accent ? ", acento" : ""}${s.slide ? ", slide" : ""}` : gateName[s.gate];
  return body + (beyond ? ", fuera del largo" : "");
}

export function App() {
  const session = useProject(() => createProject(loadOpts(), legacyBpm()));
  const { current, history, sessionId, dirty, recoverable, draftError, target, commit, move } = session;
  const { bank, generator: opts, bpm, swing, gate } = current;
  const [key, setKey] = useState<PatternKey>("A");
  const [sel, setSel] = useState<number | null>(null);
  /** Paso y patrón que están sonando (-1 con el secuenciador detenido). */
  const [playAt, setPlayAt] = useState({ step: -1, pattern: -1 });
  // Preferencia de escucha, como el ritmo: no forma parte del proyecto.
  const [chain, setChain] = useState(false);
  const [playing, setPlaying] = useState(false);
  // Valores en vivo mientras dura un gesto; se confirman en el historial al soltar.
  const [toneGesture, setToneGesture] = useState<{ control: ToneKey; value: number } | null>(null);
  const [stepGesture, setStepGesture] = useState<{ index: number; step: Step } | null>(null);
  const [bpmDraft, setBpmDraft] = useState<number | null>(null);
  const [lenDraft, setLenDraft] = useState<number | null>(null);
  const [volume, setVolume] = useState(loadVolume);
  const [volumeDraft, setVolumeDraft] = useState<number | null>(null);
  const [themeId, setThemeId] = useState(loadTheme);
  const model = getPanelTheme(themeId);
  const theme = model.finish;
  const [rhythm, setRhythm] = useState({ kick: false, hats: false });
  // Entrada MIDI: acá y no en el panel, para que los CC sigan llegando con el menú cerrado.
  const [midiAccess, setMidiAccess] = useState<MIDIAccess | null>(null);
  const [ccInput, setCcInput] = useState(midiFlagEnabled);
  const ccBurst = useRef<Burst | null>(null);
  const onControlChange = useRef<(cc: number, value: number) => void>(() => {});
  const [wavLoops, setWavLoops] = useState<(typeof WAV_LOOPS)[number]>(2);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [navigation, setNavigation] = useState<Navigation>({ route: null });
  const { route } = navigation;
  const screen = route?.screen ?? null;
  const editors = useValueEditorHost(sessionId, route);
  const patternSwipe = useRef<HTMLDivElement>(null);
  const panelRoot = useRef<HTMLElement>(null);
  const transport = useRef<HTMLElement>(null);
  const menuBody = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const leaveFocus = useRef<HTMLElement | null>(null);
  const [leaveMutation, setLeaveMutation] = useState<Navigation | null>(null);
  const leaveMutationRef = useRef<Navigation | null>(null);
  const [folder, setFolder] = useState<Folder>();
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const recoverableDrafts = splitDrafts(drafts, sessionId).shown;
  const [seenDrafts, setSeenDrafts] = useState(() => parseSeen(getPref("seenDrafts")));
  const newDrafts = unseenDrafts(recoverableDrafts, seenDrafts);
  const [legacy, setLegacy] = useState(listBanks);
  const [pendingSeq, setPendingSeq] = useState<SeqImport | null>(null);
  const [destination, setDestination] = useState<PatternKey>("A");
  const [pendingOpen, setPendingOpen] = useState<OpenRequest | null>(null);
  const [saveName, setSaveName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [menuOperation, setMenuOperationState] = useState<"input" | "operation" | null>(null);
  const menuOperationRef = useRef<typeof menuOperation>(null);
  const inputOrigin = useRef<{ route: Route | null; focus: MenuFocus } | null>(null);
  const [exportBatch, setExportBatch] = useState<ExportBatch | null>(null);
  const synth = useMemo(() => new AcidSynth(), []);
  const canShareSeq = useMemo(() => navigator.canShare?.({
    files: [new File([""], "patron.seq", { type: "application/octet-stream" })],
  }), []);
  const fileInput = useRef<HTMLInputElement>(null);
  const taps = useRef<number[]>([]);
  const latest = useRef({ current, dirty, sessionId });
  latest.current = { current, dirty, sessionId };
  // MUTATE: vista previa sin escribir el banco. Los refs dan lo último a los handlers (sin closures viejos).
  const [mutation, setMutationState] = useState<Mutation | null>(null);
  const mutationRef = useRef<Mutation | null>(null);
  const [mutationWrite, setMutationWrite] = useState<MutationWrite | null>(null);
  const [mutDest, setMutDestState] = useState<PatternKey>("A");
  const mutDestRef = useRef<PatternKey>("A");
  /** Id de audición que suena según el transporte, y el último pedido a `setAudition`. */
  const [soundingId, setSoundingId] = useState<string | null>(null);
  const [pendingAudition, setPendingAudition] = useState(false);
  const requestedId = useRef<string | null>(null);
  /**
   * Hay una audición de MUTATE pedida o sonando: se prende con cada `setAudition` con candidato y se apaga
   * con `clearAudition` o cuando, sin nada pedido, vuelve a sonar (o se detiene) el patrón normal.
   */
  const auditionActive = useRef(false);
  /** Ejemplo en escucha y si su escucha arrancó el transporte (entonces, al cortarla, se detiene). */
  const [samplePreview, setSamplePreview] = useState<string | null>(null);
  const previewStarted = useRef(false);
  const soundingIdRef = useRef<string | null>(null);
  const mutationValid = !!mutation && mutation.project === sessionId && isCurrentSource(mutation.session, current, mutation.session.sessionId);

  const gesturing = !!(toneGesture || stepGesture || bpmDraft !== null || lenDraft !== null);
  const stored = bank.patterns[key];
  const pattern: Pattern = useMemo(() => {
    if (!stepGesture && lenDraft === null) return stored;
    const steps = stepGesture ? stored.steps.map((s, i) => i === stepGesture.index ? stepGesture.step : s) : stored.steps;
    return { ...stored, steps, length: lenDraft ?? stored.length };
  }, [stored, stepGesture, lenDraft]);
  const tone = useMemo(() => {
    if (!toneGesture || current.tone[toneGesture.control] === toneGesture.value) return current.tone;
    return previewTone(current.tone, toneGesture.control, toneGesture.value);
  }, [current, toneGesture]);
  const shownBpm = bpmDraft ?? bpm;
  const shownVolume = volumeDraft ?? volume;
  const step = sel !== null ? pattern.steps[sel] : undefined;
  const playingKey = PATTERN_KEYS[playAt.pattern];
  const playStep = playingKey === key ? playAt.step : -1;
  const playingElsewhere = playingKey !== undefined && playingKey !== key;
  const undo = history.past.at(-1)?.label;
  const redo = history.future.at(-1)?.label;

  useEffect(() => {
    synth.onStep = (step, pattern) => {
      if (requestedId.current === null) auditionActive.current = false;
      setPlayAt({ step, pattern });
    };
    synth.onAuditionStep = (_, id) => {
      soundingIdRef.current = id;
      setSoundingId(id);
      if (id === requestedId.current) setPendingAudition(false);
    };
    void getFolder().then(setFolder).catch(() => {});
    return () => {
      synth.stop();
      synth.clearAudition();
      auditionActive.current = false;
    };
  }, [synth]);

  // Ruta de audición de MUTATE: el original (…:A) o la variante elegida suenan en el próximo límite de
  // patrón; con el origen obsoleto se vuelve al patrón vigente del proyecto, no a la copia vieja.
  const mutSession = mutation?.session;
  useEffect(() => {
    if (!mutSession) return;
    const target = auditionTarget(mutSession, mutationValid);
    const id = target?.id ?? null;
    synth.setAudition(target, PATTERN_KEYS.indexOf(key));
    requestedId.current = id;
    if (target) auditionActive.current = true;
    else if (!synth.playing) auditionActive.current = false;
    setPendingAudition(synth.playing && id !== soundingIdRef.current);
    // soundingId se lee por ref: que suene lo pedido no vuelve a pedirlo.
  }, [mutSession?.sessionId, mutSession?.generation, mutSession?.selected, mutationValid, key, synth]);

  // Cualquier salida de la pantalla MUTATE (volver, cerrar, abrir otra pantalla) cancela la exploración.
  useEffect(() => {
    if (screen !== "mutate" && mutationRef.current) cancelMutation();
    if (screen !== "samples" && samplePreview) stopSamplePreview();
  }, [screen]);

  // Respaldo: si cambió la sesión del proyecto por cualquier camino, la exploración abierta se descarta.
  useEffect(() => {
    if (!mutationRef.current || mutationRef.current.project === sessionId) return;
    cancelMutation();
    leaveMutationRef.current = null;
    setLeaveMutation(null);
    setNavigation((n) => n.route?.screen === "mutate" ? backFrom(n.route) : n);
  }, [sessionId]);

  useLayoutEffect(() => {
    synth.patterns = PATTERN_KEYS.map((k) => k === key ? pattern : bank.patterns[k]);
    synth.selected = PATTERN_KEYS.indexOf(key);
    synth.chain = chain;
    synth.bpm = shownBpm;
    synth.swing = swing;
    synth.gate = gate;
    synth.setTone(tone);
    synth.setVolume(shownVolume);
    synth.rhythm = model.unified ? rhythm : { kick: false, hats: false };
  }, [bank, key, pattern, chain, shownBpm, swing, gate, tone, shownVolume, synth, model.unified, rhythm]);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEMES.find((t) => t.id === theme)!.color);
  }, [theme]);

  // Borradores: se consultan en el panel, en el menú y en BORRADORES. La app siempre abre en el panel;
  // los que todavía no se vieron se marcan con un badge en MENU y en BORRADORES. Se conservan los cinco
  // más nuevos de otras sesiones y se borran los demás.
  useEffect(() => {
    if (screen !== null && screen !== "root" && screen !== "drafts") return;
    let active = true;
    const refresh = () => {
      void getDrafts().then((items) => {
        if (!active) return;
        const { excess } = splitDrafts(items, sessionId);
        setDrafts(items.filter((item) => !excess.includes(item)));
        void deleteDrafts(excess).catch(() => {});
      }).catch(() => {});
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [screen, sessionId]);

  // Ver BORRADORES marca como vistos los que se muestran.
  const shownKeys = recoverableDrafts.map(draftKey).join("\n");
  useEffect(() => {
    if (screen !== "drafts") return;
    const keys = shownKeys ? shownKeys.split("\n") : [];
    if (seenDrafts.size === keys.length && keys.every((key) => seenDrafts.has(key))) return;
    setPref("seenDrafts", JSON.stringify(keys));
    setSeenDrafts(new Set(keys));
  }, [screen, shownKeys, seenDrafts]);

  useEffect(() => {
    if (!midiAccess || !ccInput) return;
    return listenControlChange(midiAccess, (cc, value) => onControlChange.current(cc, value));
  }, [midiAccess, ccInput]);

  useEffect(() => {
    if (!msg || msg.error) return;
    const t = setTimeout(() => setMsg(null), 2600);
    return () => clearTimeout(t);
  }, [msg]);

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && screen === "mutate" && !editors.isOpen() &&
          (event.target === document.body || event.target === document.documentElement)) {
        event.preventDefault();
        if (leaveMutationRef.current) resolveMutationExit(false);
        else closeMenu();
        return;
      }
      if (editors.isOpen() || !(event.metaKey || event.ctrlKey) || event.altKey || gesturing || leaveMutation) return;
      const element = event.target;
      if (element instanceof HTMLElement && (element.matches("input, textarea, select") || element.isContentEditable)) return;
      const pressed = event.key.toLowerCase();
      if (pressed !== "z" && pressed !== "y") return;
      event.preventDefault();
      move(pressed === "y" || event.shiftKey ? "redo" : "undo");
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });

  const info = (text: string) => setMsg({ text });
  const fail = (e: unknown) => {
    if (!cancelled(e)) setMsg({ text: e instanceof BankError ? e.errors.join("\n") : e instanceof Error ? e.message : String(e), error: true });
  };

  function setMutation(next: Mutation | null) {
    mutationRef.current = next;
    setMutationState(next);
  }

  function setMutDest(next: PatternKey) {
    mutDestRef.current = next;
    setMutDestState(next);
  }

  /** Abre MUTATE sobre el patrón elegido, con una sesión nueva: origen y destino = ese patrón. */
  function openMutate() {
    const { current: project, sessionId: projectSession } = latest.current;
    setMutation({ session: openMutation(project, newId(), key), project: projectSession });
    setMutDest(key);
  }

  /**
   * Descarta la exploración sin tocar el proyecto. La vuelta al patrón `returnKey` entra en el próximo
   * límite si está sonando (no se llama a `clearAudition` en reproducción); detenido, olvida lo pedido.
   */
  function discardMutation(returnKey: PatternKey) {
    if (!mutationRef.current) return;
    setMutation(null);
    synth.setAudition(null, PATTERN_KEYS.indexOf(returnKey));
    requestedId.current = null;
    // Detenido no queda nada pedido ni sonando; sonando, la vuelta entra en el próximo límite (ver onStep).
    if (!synth.playing) auditionActive.current = false;
    setPendingAudition(false);
  }

  /** Cancelar, Escape, ← / ✕ del menú y cualquier navegación fuera de MUTATE pasan por acá. */
  function cancelMutation() {
    discardMutation(key);
  }

  /** Escucha un ejemplo por la misma ruta de audición que MUTATE; si arrancó el transporte, lo detiene al salir. */
  async function toggleSamplePreview(file: string, pattern: Pattern) {
    if (samplePreview === file && playing) return stopSamplePreview();
    const id = `sample:${file}`;
    synth.setAudition({ id, pattern }, PATTERN_KEYS.indexOf(key));
    requestedId.current = id;
    auditionActive.current = true;
    setSamplePreview(file);
    if (!synth.playing) {
      previewStarted.current = true;
      await togglePlay();
    } else setPendingAudition(id !== soundingIdRef.current);
  }

  function stopSamplePreview() {
    setSamplePreview(null);
    requestedId.current = null;
    setPendingAudition(false);
    if (previewStarted.current || !synth.playing) {
      synth.stop();
      synth.clearAudition();
      auditionActive.current = false;
      setPlaying(false);
    } else synth.setAudition(null, PATTERN_KEYS.indexOf(key));
    previewStarted.current = false;
  }

  function mutationSourceChange(sourceKey: PatternKey) {
    const m = mutationRef.current;
    if (!m) return;
    try {
      const { current: project, sessionId: projectSession } = latest.current;
      const next = changeSource(project, m.session, newId(), sourceKey);
      setMutation({ session: next.session, project: projectSession });
      setMutDest(next.destination);
    } catch (e) {
      fail(e);
    }
  }

  function mutationConfigChange(config: MutationConfig) {
    const m = mutationRef.current;
    if (!m) return;
    try {
      setMutation({ ...m, session: configureMutation(m.session, config) });
    } catch (e) {
      fail(e);
    }
  }

  /** Con el origen obsoleto arma una sesión nueva desde el patrón vigente (nunca reutiliza la vieja). */
  function mutationGenerate() {
    const m = mutationRef.current;
    if (!m) return;
    const { current: project, sessionId: projectSession } = latest.current;
    try {
      let next = m.session;
      if (m.project !== projectSession || !isCurrentSource(next, project, next.sessionId)) {
        const fresh = openMutation(project, newId(), next.sourceKey);
        next = configureMutation(fresh, next.config);
      }
      setMutation({ session: generateMutation(next), project: projectSession });
    } catch (e) {
      fail(e);
    }
  }

  function mutationSelect(index: number | null) {
    const m = mutationRef.current;
    if (m) setMutation({ ...m, session: selectCandidate(m.session, index) });
  }

  /**
   * El panel ya confirmó destino/sobrescritura. Se revalida con lo último (refs) y se escribe una sola
   * entrada de historial. El commit acepta solo el proyecto que se confirmó en la hoja.
   */
  function mutationApply(confirmedKey: string, confirmedIndex: number, confirmedDestination: PatternKey) {
    const m = mutationRef.current;
    if (!m) return;
    const destination = mutDestRef.current;
    const { current: project, sessionId: projectSession } = latest.current;
    const s = m.session;
    if (confirmedKey !== confirmationKey(s, projectRevision(project)) || confirmedIndex !== s.selected || confirmedDestination !== destination) {
      fail(new Error("No se aplicó: cambió la variante o el destino. Volvé a confirmar."));
      return;
    }
    const valid = m.project === projectSession && isCurrentSource(s, project, s.sessionId);
    let next = null;
    if (valid) {
      try {
        const ticket = prepareApply(s, project, s.sessionId, destination);
        if (ticket) next = applyMutation(s, ticket, project, s.sessionId);
      } catch {
        next = null; // makeRecipe puede lanzar: se trata como un apply rechazado
      }
    }
    if (!next) {
      fail(new Error(valid
        ? `No se aplicó: la variante no cambia el patrón ${destination} o ya no es válida`
        : "No se aplicó: el patrón cambió; volvé a generar"));
      return;
    }
    const result = next;
    commit((p) => p === project ? result : p, `mutación del patrón ${destination}`);
    setMutationWrite({ sessionId: s.sessionId, project: result, destination });
  }

  useLayoutEffect(() => {
    if (!mutationWrite) return;
    setMutationWrite(null);
    if (mutationRef.current?.session.sessionId !== mutationWrite.sessionId) return;
    const { project, destination } = mutationWrite;
    if (history.current !== project && !history.past.some((entry) => entry.project === project)) {
      fail(new Error("No se aplicó: el proyecto cambió. Volvé a confirmar."));
      return;
    }
    discardMutation(destination);
    synth.cue(PATTERN_KEYS.indexOf(destination));
    setKey(destination);
    setSel(null);
    closeRoute();
    info(`MUTATE → ${destination}`);
  }, [mutationWrite, history]);

  function setOpt<K extends keyof GenerateOptions>(k: K, v: GenerateOptions[K]) {
    commit((p) => ({ ...p, generator: { ...p.generator, [k]: v } }), "ajuste del generador");
  }

  function changeGroove(control: GrooveKey, value: number) {
    commit((p) => ({ ...p, [control]: value }), `cambio de ${GROOVE_CONTROLS[control].label.toLowerCase()}`);
  }

  function changeDelayTime(value: DelayDivision) {
    commit((p) => ({ ...p, tone: { ...p.tone, delayDivision: value } }), "cambio de tiempo del delay");
  }

  function changeEffect(effect: "delayEnabled" | "compEnabled", label: string, value: boolean) {
    commit((p) => ({ ...p, tone: { ...p.tone, [effect]: value } }), `bypass del ${label}`);
  }

  function tapTempo(now: number) {
    taps.current = addTap(taps.current, now);
    const tapped = tapBpm(taps.current);
    if (tapped !== null) commit((p) => ({ ...p, bpm: tapped }), "tempo");
  }

  function doGenerate(seed = opts.seed) {
    commit((p) => {
      const generator = { ...p.generator, seed };
      return { ...p, generator, bank: generate(generator) };
    }, "generación");
    setSel(null);
    closeRoute();
    info(`GEN ${seed}`);
  }

  function updateBank(mut: (b: Bank) => void, label = "edición de patrón") {
    commit((p) => {
      const next = cloneBank(p.bank);
      mut(next);
      return { ...p, bank: next };
    }, label);
  }

  function setStep(index: number, value: Step) {
    updateBank((b) => { b.patterns[key].steps[index] = value; }, `edición del paso ${index + 1}`);
  }

  /** Operación sobre el patrón visible: entra al historial y suelta el paso seleccionado. */
  function changePattern(change: (p: Pattern) => Pattern, label: string) {
    updateBank((b) => { b.patterns[key] = change(b.patterns[key]); }, label);
    setSel(null);
  }

  function copyPattern(to: PatternKey) {
    updateBank((b) => { b.patterns[to] = clonePattern(b.patterns[key]); }, `copia del patrón ${key} en ${to}`);
    setKey(to);
    setSel(null);
    closeRoute();
    info(`COPY ${key} → ${to}`);
  }

  /** Elección a mano en A–D: durante la reproducción queda en cola hasta el final del loop. */
  function selectPattern(k: PatternKey) {
    synth.cue(PATTERN_KEYS.indexOf(k));
    setKey(k);
    setSel(null);
  }

  function pagePattern(direction: SwipeDirection) {
    const index = PATTERN_KEYS.indexOf(key);
    const next = PATTERN_KEYS[index + (direction === "left" ? 1 : -1)];
    if (next) selectPattern(next);
  }

  useLayoutEffect(() => {
    if (!patternSwipe.current || !panelRoot.current || screen || editors.active) return;
    const unbindLcd = bindSwipeSurface(patternSwipe.current, pagePattern);
    let frame = 0;
    const unbindBottom = bindSwipeSurface(panelRoot.current, (direction) => {
      const next = direction === "left" ? SECTIONS[0] : SECTIONS.at(-1);
      // Dejá que llegue touchend antes de volver inerte el transporte.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (next && menuButton.current) openSection(next.screen, menuButton.current);
      });
    }, {
      accept: (event) => !!transport.current && event.clientY >= transport.current.getBoundingClientRect().top,
      allowButton: (button) => !!transport.current?.contains(button),
      hold: { ms: 500, onSwipe: pagePattern },
    });
    return () => {
      cancelAnimationFrame(frame);
      unbindLcd();
      unbindBottom();
    };
  }, [key, screen, editors.active, busy]);

  function editSel(change: (s: Step) => Step) {
    if (sel !== null && step) setStep(sel, change(step));
  }

  function changeTone(control: ToneKey, value: number) {
    setToneGesture(null);
    commit((p) => ({ ...p, tone: previewTone(p.tone, control, value) }), `cambio de ${TONE_CONTROLS[control].label.toLowerCase()}`);
  }

  function changeVolume(value: number) {
    setVolume(value);
    setPref("volume", String(value));
  }

  // Cada CC entra enseguida al proyecto (guardar y abrir lo ven); la ráfaga entera se deshace de una vez.
  onControlChange.current = (cc, value) => {
    if (cc === CC_VOLUME) return changeVolume(ccToVolume(value));
    ccBurst.current = nextBurst(ccBurst.current, cc, performance.now());
    commit((p) => {
      const next = ccToTone(cc, value, p.tone);
      return next === p.tone ? p : { ...p, tone: next };
    }, "cambio por MIDI", ccBurst.current?.id);
  };

  function changeCcInput(on: boolean) {
    setCcInput(on);
    setMidiFlag(on);
  }

  function audition(s: Step) {
    if (!synth.playing) synth.preview(s);
  }

  // Paso: tocar = nota +1 · arrastrar ↕ = semitonos · mantener = barra de acento/slide.
  function stepDown(e: PointerEvent, index: number) {
    if (e.button !== 0) return;
    const base = pattern.steps[index]!;
    let moved = false;
    let long = false;
    let last = base;
    const timer = setTimeout(() => {
      if (moved) return;
      long = true;
      setSel(index);
      navigator.vibrate?.(12);
    }, LONG_PRESS_MS);
    trackDrag(e, {
      move: (dy) => {
        if (long) return;
        if (!moved && Math.abs(dy) > DRAG_SLOP) {
          moved = true;
          clearTimeout(timer);
        }
        if (!moved) return;
        const next = withNote({ ...base, gate: base.gate === "off" ? "on" : base.gate }, noteIndex(base) + Math.round(dy / PX_PER_SEMITONE));
        if (next.note === last.note && next.octave === last.octave && next.gate === last.gate) return;
        last = next;
        setStepGesture({ index, step: next });
        audition(next);
      },
      end: (wasCancelled) => {
        clearTimeout(timer);
        setStepGesture(null);
        if (long || wasCancelled) return;
        const next = moved ? last : tapStep(base);
        if (next !== base) setStep(index, next);
        if (!moved) audition(next);
      },
    });
  }

  function stepKey(e: KeyboardEvent, index: number) {
    const s = pattern.steps[index]!;
    if (e.key === "Enter" && e.shiftKey || e.key === "ContextMenu") {
      e.preventDefault();
      setSel(index === sel ? null : index);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const next = tapStep(s);
      setStep(index, next);
      audition(next);
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const next = withNote({ ...s, gate: s.gate === "off" ? "on" : s.gate }, noteIndex(s) + (e.key === "ArrowUp" ? 1 : -1));
      setStep(index, next);
      audition(next);
    }
  }

  async function togglePlay() {
    try {
      if (synth.playing) synth.stop();
      else await synth.start();
      setPlaying(synth.playing);
    } catch (e) {
      fail(e);
    }
  }

  /** Con `autoUpdate`, si `update()` encuentra un service worker nuevo, la página se recarga sola al activarlo. */
  async function checkUpdate() {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (!registration) return info("Sin service worker: recargá la página");
    await registration.update();
    info(registration.installing || registration.waiting ? "Bajando la versión nueva…" : "Ya tenés la última versión");
  }

  function setMenuOperation(next: typeof menuOperation) {
    menuOperationRef.current = next;
    setMenuOperationState(next);
  }

  function captureOrigin(invoker = document.activeElement): { route: Route | null; focus: MenuFocus } {
    return { route, focus: { id: invoker?.id, scrollTop: menuBody.current?.scrollTop ?? 0 } };
  }

  function restoreOperationOrigin(origin: ReturnType<typeof captureOrigin>) {
    setNavigation((active) => active.route === origin.route ? origin : active);
  }

  async function runMenuOperation(work: () => Promise<void>, origin = captureOrigin()) {
    if (busy || menuOperationRef.current) return;
    setMenuOperation("operation");
    try {
      await work();
    } catch (e) {
      fail(e);
    } finally {
      if (menuOperationRef.current === "operation") {
        setMenuOperation(null);
        restoreOperationOrigin(origin);
      }
    }
  }

  async function openNow(request: OpenRequest, pending: Route) {
    try {
      // La exploración de MUTATE no sobrevive a otro proyecto.
      discardMutation(key);
      const original = latest.current.current;
      if (!await session.open(request.project, request.target, () => latest.current.current === original, request.draft)) {
        setPendingOpen(request);
        setNavigation({ route: pending });
        return;
      }
      if (auditionActive.current) {
        synth.stop();
        synth.clearAudition();
        auditionActive.current = false;
        setPlaying(false);
        soundingIdRef.current = null;
        setSoundingId(null);
      }
      synth.cue(null);
      setKey("A");
      setSel(null);
      setToneGesture(null);
      setPendingOpen(null);
      setPendingSeq(null);
      setSaveName(null);
      closeRoute();
      info(`Abierto «${request.project.bank.name}»`);
    } catch (e) {
      fail(e);
    }
  }

  async function requestOpen(request: OpenRequest, origin: ReturnType<typeof captureOrigin>) {
    const pending = enterScreen("pending", origin.route, origin.focus);
    if (latest.current.dirty) {
      setPendingOpen(request);
      setNavigation({ route: pending });
    } else await openNow(request, pending);
  }

  async function readProject(file: File, origin: ReturnType<typeof captureOrigin>, handle?: FileTarget["file"]) {
    const text = await file.text();
    const { project, migrated } = parseProjectText(text, loadOpts(), legacyBpm());
    let fileTarget: FileTarget | null = null;
    if (handle && !migrated) {
      fileTarget = { name: handle.name, file: handle, fingerprint: await fingerprint(file) };
      const remembered = await getSavedTarget(project.id, handle).catch(() => undefined);
      if (remembered?.folder) fileTarget.folder = remembered.folder;
    }
    await requestOpen({ project, target: fileTarget }, origin);
  }

  function chooseInput(origin: ReturnType<typeof captureOrigin>) {
    if (!fileInput.current) return;
    inputOrigin.current = origin;
    setMenuOperation("input");
    fileInput.current.click();
  }

  function clearInput(restore: boolean) {
    const origin = inputOrigin.current;
    inputOrigin.current = null;
    if (menuOperationRef.current === "input") setMenuOperation(null);
    if (restore && origin) restoreOperationOrigin(origin);
  }

  async function chooseProject(invoker: HTMLElement) {
    const origin = captureOrigin(invoker);
    if (busy || menuOperationRef.current) return;
    if (!pickers.showOpenFilePicker) return chooseInput(origin);
    await runMenuOperation(async () => {
      try {
        const [handle] = await pickers.showOpenFilePicker!({
          types: [{ description: "Proyecto o banco JSON", accept: { "application/json": [".json"] } }],
        });
        if (handle) await readProject(await handle.getFile(), origin, handle);
      } catch (e) {
        if (e instanceof DOMException && e.name === "SecurityError") chooseInput(origin);
        else throw e;
      }
    }, origin);
  }

  async function onImport(input: HTMLInputElement) {
    const file = input.files?.[0];
    const origin = inputOrigin.current ?? captureOrigin(document.getElementById("file-import") ?? undefined);
    input.value = "";
    clearInput(!file);
    if (!file) return;
    await runMenuOperation(async () => {
      if (!file.name.toLowerCase().endsWith(".seq")) return readProject(file, origin);
      const imported = await importFile(file);
      if (imported.kind === "pattern") offerImport(imported, origin);
    }, origin);
  }

  function offerImport(seq: SeqImport, origin: ReturnType<typeof captureOrigin>) {
    setPendingSeq(seq);
    setDestination(key);
    setNavigation({ route: enterScreen("import", origin.route, origin.focus) });
  }

  async function chooseFolder(invoker: HTMLElement) {
    await runMenuOperation(async () => {
      if (!pickers.showDirectoryPicker) throw new Error("Selector de carpetas no disponible. Podés descargar una copia.");
      const selected = await pickers.showDirectoryPicker({ mode: "readwrite" });
      setFolder(selected);
      await putFolder(selected).catch(() => info("Carpeta disponible durante esta sesión"));
    }, captureOrigin(invoker));
  }

  function startSave(invoker?: HTMLElement) {
    const origin = captureOrigin(invoker);
    const parent = origin.route ?? enterScreen("file", null, origin.focus);
    setSaveName(`${bank.name}.acidlab.json`);
    setNavigation({ route: enterScreen("save", parent, origin.route ? origin.focus : undefined) });
  }

  async function save(asName?: string, invoker?: HTMLElement) {
    if (busy || menuOperationRef.current) return;
    if (!target && asName === undefined) return startSave(invoker);
    const origin = captureOrigin(invoker);
    const pending = screen === "pending" ? route : screen === "save" && route?.parent?.screen === "pending" ? route.parent : null;
    setBusy(true);
    const snapshot = current;
    try {
      const previous = asName === undefined ? target : null;
      const name = previous?.name ?? fileName(asName ?? "");
      const writable = previous?.file ?? folder;
      if (!writable) throw new Error("Elegí una carpeta o descargá el proyecto");
      await allowWrite(writable);
      const result = await writeProject(folder, name, snapshot, previous);
      session.markSaved(snapshot, result);
      setSaveName(null);
      if (screen === "save" && route) setNavigation(backFrom(route));
      if (screen === "file") closeRoute();
      const place = result.folder?.name ?? result.name;
      info(`WRITE OK · ${place}`);
      try {
        await putSaved(snapshot, result, sessionId);
      } catch {
        info(`Guardado en ${place}. El destino quedó disponible en esta sesión.`);
      }
      if (pendingOpen && pending && projectText(latest.current.current) === projectText(snapshot)) await openNow(pendingOpen, pending);
    } catch (e) {
      if (!route) setNavigation({ route: enterScreen("file", null, origin.focus) });
      fail(e);
    } finally {
      setBusy(false);
      restoreOperationOrigin(origin);
    }
  }

  async function exportPatterns(invoker: HTMLElement, retry = false) {
    if (busy || menuOperationRef.current) return;
    const origin = captureOrigin(invoker);
    setBusy(true);
    const batch = retry && exportBatch ? exportBatch : createExport(seqFiles(current.bank));
    try {
      if (!folder) throw new Error("Elegí una carpeta o descargá el ZIP");
      await allowWrite(retry && exportBatch?.directory ? exportBatch.directory as Folder : folder);
      await writeExport(folder, batch);
      setExportBatch(null);
      info(`4/4 .SEQ en ${batch.name}`);
    } catch (e) {
      if (!cancelled(e)) setExportBatch({ ...batch });
      fail(e);
    } finally {
      setBusy(false);
      restoreOperationOrigin(origin);
    }
  }

  async function sharePatterns(invoker: HTMLElement) {
    await runMenuOperation(async () => {
      const result = await deliver(seqFiles(bank), bank.name);
      if (result !== "cancelled") info(result === "shared" ? "4 patrones compartidos" : "Descarga iniciada");
    }, captureOrigin(invoker));
  }

  /** Sin `only` exporta el banco entero. */
  async function exportMidi(invoker: HTMLElement, only?: PatternKey) {
    await runMenuOperation(async () => {
      const file = midiFile(bank, bpm, only, swing);
      const result = await deliver([file], file.name);
      if (result !== "cancelled") info(result === "shared" ? `${file.name} compartido` : "MIDI ↓");
    }, captureOrigin(invoker));
  }


  const wavPatterns = (only?: PatternKey) => (only ? [only] : PATTERN_KEYS).map((k) => bank.patterns[k]);
  const wavSeconds = (only?: PatternKey) =>
    Math.round(loopsDuration(wavPatterns(only), bpm, wavLoops) + renderTail(current.tone, bpm));

  /** Sin `only` exporta el banco entero. */
  async function exportWav(invoker: HTMLElement, only?: PatternKey) {
    if (busy || menuOperationRef.current) return;
    const origin = captureOrigin(invoker);
    setBusy(true);
    try {
      info("Generando WAV…");
      const audio = await synth.renderOffline(wavPatterns(only), bpm, current.tone, wavLoops);
      const file = wavFile(bank, audio, only);
      const gain = wavGain(audio);
      // Redondeo hacia arriba: una baja mínima no se muestra como 0,0 dB.
      const lowered = gain < 1 ? ` · −${(Math.ceil(-200 * Math.log10(gain)) / 10).toFixed(1).replace(".", ",")} dB sin recorte` : "";
      const result = await deliver([file], file.name);
      if (result !== "cancelled") info((result === "shared" ? `${lowered ? "WAV" : file.name} compartido` : "WAV ↓") + lowered);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      restoreOperationOrigin(origin);
    }
  }

  async function downloadZip(invoker: HTMLElement) {
    await runMenuOperation(async () => {
      download(await zipFiles(seqFiles(bank), `${bank.name}-patrones.zip`));
      info("ZIP ↓");
    }, captureOrigin(invoker));
  }

  // El último invocador vive en el panel, aunque se cierre desde una pantalla hija.
  function closeRoute() {
    let origin = route;
    while (origin?.parent) origin = origin.parent;
    setNavigation({ route: null, focus: origin?.invoker });
  }

  const hadOpenRoute = useRef(false);
  useLayoutEffect(() => {
    const returningToPanel = hadOpenRoute.current && !route;
    hadOpenRoute.current = route !== null;
    if (route || (!returningToPanel && !navigation.focus)) return;
    const invoker = navigation.focus?.id ? document.getElementById(navigation.focus.id) : null;
    if (invoker instanceof HTMLElement) invoker.focus({ preventScroll: true });
    if (document.activeElement !== invoker) menuButton.current?.focus({ preventScroll: true });
  }, [route, navigation.focus]);

  function closeMenu() {
    if (busy || menuOperationRef.current || leaveMutationRef.current || editors.isOpen()) return;
    if (screen === "mutate") cancelMutation();
    setPendingSeq(null);
    setPendingOpen(null);
    setSaveName(null);
    closeRoute();
  }

  function navigateTo(next: Navigation) {
    if (next.route?.screen === "mutate") openMutate();
    else if (screen === "mutate") cancelMutation();
    setNavigation(next);
  }

  function requestNavigation(next: Navigation) {
    if (busy || menuOperationRef.current || leaveMutationRef.current || editors.isOpen()) return;
    if (screen !== "mutate" || !needsMutationExitConfirmation(mutationRef.current?.session ?? null)) {
      navigateTo(next);
      return;
    }
    leaveFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    leaveMutationRef.current = next;
    setLeaveMutation(next);
  }

  function resolveMutationExit(confirmed: boolean) {
    if (!leaveMutationRef.current) return;
    setLeaveMutation(null);
    consumeMutationExit(leaveMutationRef, confirmed, (next) => {
      leaveFocus.current = null;
      navigateTo(next);
    });
  }

  useLayoutEffect(() => {
    if (leaveMutation || !leaveFocus.current) return;
    leaveFocus.current.focus({ preventScroll: true });
    leaveFocus.current = null;
  }, [leaveMutation]);

  function openSection(section: Section, invoker: HTMLElement) {
    const origin = captureOrigin(invoker);
    requestNavigation({ route: enterScreen(section, origin.route, origin.focus) });
  }

  function pageMenu(direction: SwipeDirection) {
    if (!route || !section) return;
    const next = adjacentSection(section.screen, direction);
    if (next) requestNavigation({ route: replaceSection(route, next) });
  }

  function backMenu() {
    if (!route || busy || menuOperationRef.current || leaveMutationRef.current || editors.isOpen()) return;
    if (screen === "import") setPendingSeq(null);
    if (screen === "pending") setPendingOpen(null);
    if (screen === "save") setSaveName(null);
    requestNavigation(backFrom(route));
  }

  function changeTheme(next: PanelTheme) {
    setThemeId(next);
    setPref("theme", next);
    const url = new URL(location.href);
    url.searchParams.set("theme", next);
    window.history.replaceState(null, "", url);
    closeRoute();
  }

  function renderGeneratorControls(quick: boolean) {
    return <>
      <ChoiceControl host={editors} label="Tónica" quickLabel={quick ? "Tónica" : undefined}
        value={opts.tonic} options={TONICS} onApply={(value) => setOpt("tonic", value)} />
      <ChoiceControl host={editors} label="Escala" quickLabel={quick ? "Escala" : undefined}
        displayValue={quick && opts.scale === "menor-natural" ? "MENOR" : undefined}
        value={opts.scale} options={GENERATOR_SCALES} onApply={(value) => setOpt("scale", value)} />
      <ChoiceControl host={editors} label="Estilo" quickLabel={quick ? "Estilo" : undefined}
        value={opts.style} options={GENERATOR_STYLES} onApply={(value) => setOpt("style", value)} />
      <NumberControl host={editors} label="Densidad" quickLabel={quick ? "Dens" : undefined}
        value={opts.density} min={0} max={100} step={10} sliderStep={1} ratio onApply={(value) => setOpt("density", value)} />
    </>;
  }

  const fullStatus = dirty
    ? recoverable ? "Borrador local" : draftError ? "Cambios sin guardar · borrador no disponible" : "Cambios sin guardar"
    : target ? `Guardado en ${target.folder?.name ?? target.name}` : "Sesión abierta";
  const status = dirty ? (draftError ? "● EDIT !" : "● EDIT") : target ? "SAVED" : "NEW";
  const themeLabel = model.label;
  const negro = theme === "negro";

  const section = SECTIONS.find((entry) => entry.screen === screen);
  const menuBlocked = busy || menuOperation !== null;
  const menuCovered = !!leaveMutation || editors.active !== null;

  const toast = msg?.error && <div class="toast" role="alert">
    <span>{msg.text}</span><button aria-label="Cerrar aviso" onClick={() => setMsg(null)}>✕</button>
  </div>;

  function renderMenu() {
    if (!route) return null;
    const titles: Partial<Record<Screen, string>> = {
      root: "MENÚ", pattern: `PATRÓN ${key}`, midi: "MIDI · TD-3", import: "IMPORTAR .SEQ",
      pending: "SIN GUARDAR", save: "GUARDAR COMO",
    };
    const menuDetails: Record<Section, string> = {
      gen: `${opts.tonic} ${SCALES[opts.scale].label.toLowerCase()} · ${STYLES[opts.style].label.toLowerCase()}`,
      pattern: `Rotar, transponer, copiar y limpiar ${key}`,
      mutate: `Variantes de ${key} para escuchar antes de aplicar`,
      groove: `${bpm} BPM · swing ${percent(swing)} · gate ${percent(gate)}`,
      fx: `Delay ${current.tone.delayEnabled ? current.tone.delayDivision : "apagado"} · compresor ${onOff(current.tone.compEnabled).toLowerCase()}`,
      file: target ? target.name : "Proyecto · exportar .seq, .mid y .wav",
      samples: `${SAMPLES.length} patrones de referencia`,
      guides: `${MANUALS.length} manual${MANUALS.length === 1 ? "" : "es"} · ${SHEETS.length} hoja${SHEETS.length === 1 ? "" : "s"} de patrón`,
      midi: "Enviar al TD-3 y entrada CC · experimental",
      drafts: `${recoverableDrafts.length} recuperable${recoverableDrafts.length === 1 ? "" : "s"}`,
      themes: "Acabado y disposición del panel",
      about: `Versión ${version}`,
    };
    return (
      <MenuShell route={route} title={titles[route.screen] ?? section!.label} footer={bank.name}
        onBack={backMenu} onClose={closeMenu} onEscape={screen === "save" ? backMenu : closeMenu}
        bodyRef={menuBody} focus={navigation.focus} navigationBlocked={menuBlocked} covered={menuCovered} notice={toast}
        pager={section && {
          label: section.label,
          previous: adjacentSection(section.screen, "right") !== null,
          next: adjacentSection(section.screen, "left") !== null,
          swipe: pagerAcceptsSwipe(section.screen),
          onPage: pageMenu,
        }}>
        {screen === "root" && <div class="m-sections"><div class="m-list">
          {SECTIONS.map(({ screen: sibling, label }) => <MenuItem key={sibling} id={`menu-entry-${sibling}`}
            label={label} sub={menuDetails[sibling]} value={sibling === "themes" ? themeLabel : undefined}
            badge={sibling === "drafts" ? newDrafts : 0}
            onClick={(e) => openSection(sibling, e.currentTarget)} />)}
        </div></div>}
        {screen === "about" && <div class="m-fill">
          <div class="m-list">
            <InfoRow label="APP" value="Acidlab 303" />
            <InfoRow label="VERSIÓN" value={version} />
            <InfoRow label="PARA" value="Behringer TD-3" />
            <ActionRow id="about-update" label="Buscar actualización" sub="Si hay versión nueva, la baja y recarga" onClick={(e) => void runMenuOperation(checkUpdate, captureOrigin(e.currentTarget))} />
          </div>
          <MenuNote>Generador y editor de patrones ácidos para Behringer TD-3. Funciona sin conexión una vez instalada.</MenuNote>
        </div>}

        {screen === "samples" && <div class="m-list">
          {SAMPLES.map((s, index) => "error" in s
            ? <ActionRow key={s.file} label={s.title} sub={`${s.detail} · ${s.error}`} disabled onClick={() => {}} />
            : <div key={s.file} class="m-sample">
              <button type="button" class="m-preview" aria-pressed={playing && samplePreview === s.file}
                aria-label={`${playing && samplePreview === s.file ? "Detener" : "Escuchar"} ${s.title}`}
                onClick={() => void toggleSamplePreview(s.file, s.imported.pattern)}>
                {playing && samplePreview === s.file ? "■" : "▶"}
              </button>
              <ActionRow id={`sample-${index}`} label={s.title} sub={s.detail} onClick={(e) => offerImport(s.imported, captureOrigin(e.currentTarget))} />
            </div>)}
        </div>}

        {screen === "guides" && <div class="m-sections">
          <ManualAsk />
          <div class="m-file-group"><h2 class="m-group-title">Manuales</h2><div class="m-list">
            {MANUALS.map((g) => <ActionRow key={g.url} label={g.title} sub="PDF · abre en pestaña nueva" onClick={() => window.open(g.url, "_blank", "noopener")} />)}
          </div></div>
          <div class="m-file-group"><h2 class="m-group-title">Hojas de patrón</h2><div class="m-list">
            {SHEETS.map((g) => <ActionRow key={g.url} label={g.title} sub="Imagen · abre en pestaña nueva" onClick={() => window.open(g.url, "_blank", "noopener")} />)}
          </div></div>
          <MenuNote>Todo queda guardado en el dispositivo y se puede consultar sin conexión.</MenuNote>
        </div>}

        {screen === "themes" && <div class="value-editor-options" role="radiogroup" aria-label="Temas">
          {PANEL_THEMES.map(({ id, label }) => <label class="value-editor-option" key={id}>
            <input name="panel-theme" type="radio" checked={id === themeId} onChange={() => changeTheme(id)} />
            <span>{label}</span>
          </label>)}
        </div>}

        {screen === "gen" && <div class="m-fill">
          <div class="m-list">
            {renderGeneratorControls(false)}
            <SeedControl host={editors} label="Semilla" value={opts.seed} onApply={(value) => setOpt("seed", value)} />
          </div>
          <MenuNote>Generar reemplaza los patrones A–D y se puede deshacer.</MenuNote>
          <div class="m-spacer" />
          <PrimaryButton onClick={() => doGenerate()}>GENERAR</PrimaryButton>
        </div>}

        {screen === "groove" && <div class="m-fill">
          <div class="m-list">
            <InfoRow label="TEMPO" value={`${bpm} BPM`} />
            {(["swing", "gate"] as const).map((control) => {
              const { label, min, max, step } = GROOVE_CONTROLS[control];
              return <NumberControl key={control} host={editors} label={label} value={current[control]}
                min={min * 100} max={max * 100} step={step * 100} ratio
                onApply={(value) => changeGroove(control, value)} />;
            })}
          </div>
          <MenuNote>Swing: solo preview/.mid, no va al TD-3. Gate: solo preview, no va al TD-3 ni cambia el .mid.</MenuNote>
          <div class="m-spacer" />
          <MenuNote>Marcá el pulso (negras) con TAP: desde el segundo toque cambia el tempo.</MenuNote>
          {/* Se mide al apoyar el dedo; el click sin puntero es el del teclado. */}
          <button type="button" class="m-primary m-tap"
            onPointerDown={(e) => { if (e.button === 0) tapTempo(e.timeStamp); }}
            onClick={(e) => { if (e.detail === 0) tapTempo(e.timeStamp); }}>TAP TEMPO</button>
        </div>}

        {screen === "fx" && <div class="m-sections">
          <div class="m-file-group"><h2 class="m-group-title">Delay</h2><div class="m-list">
            <SwitchRow label="Delay" checked={current.tone.delayEnabled}
              onChange={(value) => changeEffect("delayEnabled", "delay", value)} />
            <ChoiceControl host={editors} label="Tiempo" value={current.tone.delayDivision}
              options={DELAY_TIMES} onApply={changeDelayTime} />
            {FX_KNOBS.map(({ control, label }) => {
              const { min, max, step, unit } = TONE_CONTROLS[control];
              return <NumberControl key={control} host={editors} label={label} value={current.tone[control]}
                min={min} max={max} step={step} unit={unit} onApply={(value) => changeTone(control, value)} />;
            })}
          </div></div>
          <div class="m-file-group"><h2 class="m-group-title">Salida</h2><div class="m-list">
            <SwitchRow label="Compresor" checked={current.tone.compEnabled}
              onChange={(value) => changeEffect("compEnabled", "compresor", value)} />
          </div></div>
          <MenuNote>El delay sigue al tempo y solo toma el bajo, no el bombo ni los hats; 3/16 es la corchea con puntillo. El compresor toma toda la mezcla y suma un limitador al final.</MenuNote>
          <MenuNote>Efectos: solo preview y .wav; no van al TD-3 ni cambian el .seq o el .mid.</MenuNote>
        </div>}

        {screen === "pattern" && <div class="m-sections">
          <MenuNote>{stored.steps.slice(0, stored.length).map(stepMark).join("  ")}</MenuNote>
          <div class="m-file-group"><h2 class="m-group-title">Rotar</h2><div class="m-list">
            {ROTATIONS.map(({ label, sub, by }) => <ActionRow key={by} label={label} sub={sub}
              onClick={() => changePattern((p) => rotatePattern(p, by), `rotación del patrón ${key}`)} />)}
          </div></div>
          <div class="m-file-group"><h2 class="m-group-title">Transponer</h2><div class="m-list">
            {TRANSPOSITIONS.map(({ label, semis }) => {
              const fits = transposePattern(stored, semis) !== null;
              return <ActionRow key={semis} label={label} sub={fits ? "Todas las notas del patrón" : "Alguna nota se va de las octavas −1 a +1"} disabled={!fits}
                onClick={() => changePattern((p) => transposePattern(p, semis) ?? p, `transposición del patrón ${key}`)} />;
            })}
          </div></div>
          <div class="m-file-group"><h2 class="m-group-title">Copiar y limpiar</h2><div class="m-list">
            {PATTERN_KEYS.filter((k) => k !== key).map((k) => <ActionRow key={k} label={`Copiar en ${k}`} sub={`Reemplaza el patrón ${k}`} onClick={() => copyPattern(k)} />)}
            <ActionRow label={`Limpiar ${key}`} sub="Todos los pasos en silencio" onClick={() => {
              changePattern(clearPattern, `limpieza del patrón ${key}`);
              closeRoute();
              info(`CLEAR ${key}`);
            }} />
          </div></div>
          <MenuNote>Todas las operaciones se pueden deshacer.</MenuNote>
        </div>}

          {screen === "save" && saveName !== null && <form class="m-form" onSubmit={(e) => { e.preventDefault(); void save(saveName); }}>
            <label class="m-field">NOMBRE DE ARCHIVO
              <input type="text" autoFocus required maxLength={100} value={saveName} onInput={(e) => setSaveName(e.currentTarget.value)} />
            </label>
            {!folder && <MenuNote>Elegí una carpeta de trabajo para guardar, o descargá el proyecto.</MenuNote>}
            <ActionRow id="folder" label="Carpeta de trabajo" sub={folder?.name ?? "Sin carpeta · elegir"}
              disabled={!pickers.showDirectoryPicker || menuBlocked} onClick={(e) => void chooseFolder(e.currentTarget)} />
            <ActionRow label="Descargar proyecto" onClick={() => { download(projectFile(current)); info("Descarga iniciada"); }} />
            <div class="m-form-row">
              <button type="button" class="m-secondary" disabled={menuBlocked} onClick={backMenu}>CANCELAR</button>
              <PrimaryButton type="submit" disabled={menuBlocked || !folder}>GUARDAR</PrimaryButton>
            </div>
          </form>}

        {screen === "file" && <div class="m-sections">
          <div class="m-file-group"><h2 class="m-group-title">Proyecto</h2><div class="m-list">
          <ActionRow id="folder" label="Carpeta de trabajo" sub={folder?.name ?? "Sin carpeta · elegir"} disabled={!pickers.showDirectoryPicker || menuBlocked} onClick={(e) => void chooseFolder(e.currentTarget)} />
          <ActionRow id="file-open" label="Abrir proyecto" sub=".acidlab.json o banco .json" disabled={menuBlocked} onClick={(e) => void chooseProject(e.currentTarget)} />
          <ActionRow id="file-save" label="Guardar" sub={target ? target.name : "Elegir nombre y carpeta"} disabled={menuBlocked} onClick={(e) => void save(undefined, e.currentTarget)} />
          <ActionRow id="file-save-as" label="Guardar como" sub={`${bank.name}.acidlab.json`} disabled={menuBlocked} onClick={(e) => startSave(e.currentTarget)} />
          <ActionRow label="Descargar proyecto" sub={target?.name ?? `${bank.name}.acidlab.json`} onClick={() => { download(projectFile(current)); info("Descarga iniciada"); }} />
          </div>
          </div>
          <div class="m-file-group"><h2 class="m-group-title">Patrones .seq</h2><div class="m-list">
          <ActionRow id="file-import" label="Importar .seq" sub="a un patrón A–D" disabled={menuBlocked}
            onClick={(e) => chooseInput(captureOrigin(e.currentTarget))} />
          <ActionRow id="seq-export" label="Exportar A–D" sub={folder ? `4 × .seq para SynthTribe en ${folder.name}` : "4 × .seq · requiere carpeta"} disabled={!folder || busy} onClick={(e) => void exportPatterns(e.currentTarget)} />
          {exportBatch && <ActionRow id="seq-retry" label="Reintentar pendientes"
            sub={`${exportBatch.written} de 4 escritos${exportBatch.written > 0 ? ` · ${exportBatch.files.slice(0, exportBatch.written).map((f) => f.name).join(", ")}` : ""}`}
            disabled={!folder || busy} onClick={(e) => void exportPatterns(e.currentTarget, true)} />}
          <ActionRow id="seq-zip" label="Descargar ZIP" sub="patrones A–D" onClick={(e) => void downloadZip(e.currentTarget)} />
          {canShareSeq && <ActionRow id="seq-share" label="Compartir .seq" sub="Drive, Telegram…" onClick={(e) => void sharePatterns(e.currentTarget)} />}
          </div></div>
          <div class="m-file-group"><h2 class="m-group-title">MIDI .mid</h2><div class="m-list">
          <ActionRow id="midi-export" label={`Exportar ${key} a .mid`} sub={`${bpm} BPM · swing ${percent(swing)} · ${bank.name}-${key}.mid`} onClick={(e) => void exportMidi(e.currentTarget, key)} />
          <ActionRow id="midi-export-all" label="Exportar A–D a .mid" sub={`A→B→C→D en una pista · swing ${percent(swing)} · ${bank.name}.mid`} onClick={(e) => void exportMidi(e.currentTarget)} />
          </div></div>
          <div class="m-file-group"><h2 class="m-group-title">Audio .wav</h2><div class="m-list">
          <ChoiceControl host={editors} label="Vueltas" value={wavLoops} options={WAV_LOOP_OPTIONS} onApply={setWavLoops} />
          <ActionRow id="wav-export" label={`Exportar ${key} a .wav`} sub={`${wavSeconds(key)} s · ${bank.name}-${key}.wav`} disabled={busy} onClick={(e) => void exportWav(e.currentTarget, key)} />
          <ActionRow id="wav-export-all" label="Exportar A–D a .wav" sub={`A→B→C→D · ${wavSeconds()} s · ${bank.name}.wav`} disabled={busy} onClick={(e) => void exportWav(e.currentTarget)} />
          </div>
          <MenuNote>Suena como la escucha: timbre, tempo, swing, gate, volumen y, si están activos, efectos, bombo y hats. Con delay, suma su cola al final. Si los picos se pasan, baja el nivel de todo el archivo para no recortar.</MenuNote>
          </div>
          <div class="m-file-group"><h2 class="m-group-title">Banco</h2><div class="m-list">
          <ActionRow label="Descargar banco JSON" sub={`${bank.name}.json`} onClick={() => { download(jsonFile(bank)); info("JSON ↓"); }} />
          {legacy.length > 0 && <details class="m-details"><summary>Bancos locales anteriores</summary>
            {legacy.map((b) => <div class="m-draft" key={b.name}>
              <span class="m-draft-name">{b.name}</span>
              <span class="m-draft-actions">
                <button class="m-secondary" id={`bank-open-${b.name}`} disabled={menuBlocked} onClick={(e) => {
                  const origin = captureOrigin(e.currentTarget);
                  void runMenuOperation(() => requestOpen({ project: parseProjectText(JSON.stringify(b), loadOpts(), legacyBpm()).project, target: null }, origin), origin);
                }}>ABRIR</button>
                <button class="m-secondary" aria-label={`Borrar ${b.name}`} onClick={() => {
                  if (!confirm(`¿Borrar «${b.name}» de los bancos locales anteriores?`)) return;
                  if (deleteBank(b.name)) setLegacy(listBanks());
                  else fail(new Error("No se pudo borrar el banco local"));
                }}>BORRAR</button>
              </span>
            </div>)}
          </details>}
          </div></div>
        </div>}

        {screen === "mutate" && mutation && <MutationPanel editors={editors} covered={menuBlocked || menuCovered} session={mutation.session} sourceKey={mutation.session.sourceKey}
          destination={mutDest} currentSourceValid={mutationValid} soundingId={soundingId} pendingAudition={playing && pendingAudition} revision={projectRevision(current)}
          onSourceChange={mutationSourceChange} onConfigChange={mutationConfigChange} onGenerate={mutationGenerate}
          onSelect={mutationSelect} onDestinationChange={setMutDest} onApply={mutationApply}
          onCancel={closeMenu}
          playing={playing} onTogglePlay={() => void togglePlay()} />}

        {screen === "midi" && <MidiPanel editors={editors} pattern={pattern} patternKey={key} access={midiAccess} onAccess={setMidiAccess}
          runOperation={(work, invoker) => runMenuOperation(work, captureOrigin(invoker))}
          ccInput={ccInput} onCcInput={changeCcInput} onMessage={info} onError={fail} />}

        {screen === "drafts" && <div class="m-fill">
          <div class="m-list">
            {recoverableDrafts.length === 0 && <MenuNote>No hay borradores para recuperar.</MenuNote>}
            {recoverableDrafts.map((draft) => <div class="m-draft" key={`${draft.project.id}/${draft.session}`}>
              <span class="m-draft-text">
                <span class="m-draft-name">{draft.project.bank.name}</span>
                <span class="m-sub">{new Date(draft.updated).toLocaleString()}</span>
              </span>
              <button class="m-secondary" id={`draft-recover-${draft.project.id}-${draft.session}`} disabled={menuBlocked} onClick={(e) => {
                const origin = captureOrigin(e.currentTarget);
                void runMenuOperation(() => requestOpen({ project: draft.project, target: null, draft }, origin), origin);
              }}>RECUPERAR</button>
            </div>)}
          </div>
          <div class="m-spacer" />
          {recoverableDrafts.length > 0 && <button class="m-secondary wide" onClick={closeMenu}>AHORA NO</button>}
        </div>}

        {screen === "import" && pendingSeq && <div class="m-fill">
          <MenuNote>{pendingSeq.name} · firmware {pendingSeq.firmware}</MenuNote>
          <div class="m-row static"><span class="m-row-label">PATRÓN DE DESTINO</span></div>
          <div class="m-choices" role="radiogroup" aria-label="Patrón de destino">
            {PATTERN_KEYS.map((k) => <button key={k} role="radio" aria-checked={k === destination} class={k === destination ? "on" : ""} onClick={() => setDestination(k)}>{k}</button>)}
          </div>
          <MenuNote>Reemplaza el patrón {destination}; se puede deshacer.</MenuNote>
          <div class="m-spacer" />
          <PrimaryButton onClick={() => {
            updateBank((b) => { b.patterns[destination] = pendingSeq.pattern; }, `importación del patrón ${destination}`);
            setKey(destination);
            setSel(null);
            setPendingSeq(null);
            closeRoute();
            info(`IMPORT → ${destination}`);
          }}>IMPORTAR EN {destination}</PrimaryButton>
        </div>}

        {screen === "pending" && pendingOpen && <div class="m-fill">
          <MenuNote>Guardá esta sesión antes de abrir «{pendingOpen.project.bank.name}» o seguí editando.</MenuNote>
          <div class="m-list">
            <ActionRow id="pending-keep" label="Abrir y conservar borrador" sub="Los cambios quedan en BORRADORES" disabled={menuBlocked} onClick={(e) => void runMenuOperation(() => openNow(pendingOpen, route), captureOrigin(e.currentTarget))} />
            <ActionRow label="Seguir editando" disabled={busy} onClick={closeMenu} />
          </div>
          <div class="m-spacer" />
          <PrimaryButton id="pending-save" disabled={menuBlocked} onClick={(e) => void save(undefined, e.currentTarget)}>GUARDAR Y ABRIR</PrimaryButton>
        </div>}
      </MenuShell>
    );
  }

  return (
    <main class="panel" ref={panelRoot} data-theme={theme} data-model={themeId} data-layout={model.unified ? "unified" : "classic"} aria-label="AcidLab 303">
      <div class="panel-body" inert={screen !== null || editors.active !== null}>
      <header class="p-head">
        <div class="brand">
          <span class={playing ? "brand-led on" : "brand-led"} aria-hidden="true" />
          <h1><span class="b-name">ACIDLAB</span> <span class="b-num">303</span></h1>
          <span class="b-sub">BASS LINE</span>
        </div>
        {model.unified && <Scope synth={synth} playing={playing && !screen} />}
        <button class="btn menu-btn" id="panel-menu" ref={menuButton} aria-haspopup="dialog"
          onClick={(e) => setNavigation({ route: enterScreen("root", null, captureOrigin(e.currentTarget).focus) })}>
          MENU{newDrafts > 0 && <span class="menu-badge" aria-label={`${newDrafts} borrador${newDrafts === 1 ? "" : "es"} sin ver`}>{newDrafts}</span>}
        </button>
      </header>

      <div class="tone-block">
      <section class="lcd" aria-label="Display">
        <span class="glare" aria-hidden="true" />
        <div class="l-pattern-nav" role="group" aria-label={`Patrón actual ${key}`}>
          <button type="button" class="l-pattern-arrow" aria-label="Patrón anterior" disabled={key === PATTERN_KEYS[0]}
            onClick={() => pagePattern("right")}>‹</button>
          <div class="l-pattern-swipe swipe-strip" ref={patternSwipe}>
            {msg && !msg.error ? <span class="l-msg" role="status">{msg.text}</span> : <span class="l-name">{bank.name}</span>}
            <span class="l-key" aria-hidden="true">{key}</span>
          </div>
          <button type="button" class="l-pattern-arrow" aria-label="Patrón siguiente" disabled={key === PATTERN_KEYS.at(-1)}
            onClick={() => pagePattern("left")}>›</button>
        </div>
        <div class="l-bpm" role="slider" tabIndex={0} aria-label="Tempo" aria-valuemin={BPM_RANGE.min} aria-valuemax={BPM_RANGE.max} aria-valuenow={shownBpm} aria-valuetext={`${shownBpm} BPM`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            dragValue(e, { value: bpm, ...BPM_RANGE, px: 6 }, setBpmDraft, (v) => {
              setBpmDraft(null);
              if (v !== null) commit((p) => ({ ...p, bpm: v }), "tempo");
            });
          }}
          onKeyDown={(e) => {
            const v = sliderKey(e.key, bpm, BPM_RANGE.min, BPM_RANGE.max);
            if (v === null) return;
            e.preventDefault();
            commit((p) => ({ ...p, bpm: v }), "tempo");
          }}>
          <span class="l-big">{shownBpm}</span><span class="l-unit">BPM ↕</span>
        </div>
        <div class="l-right">
          <span class="l-status" title={fullStatus} aria-label={fullStatus}>{status}</span>
          <span class="l-pos">{playingElsewhere && `▶${playingKey} `}{playingKey ? pad(playAt.step + 1) : "--"}/{pad(playingElsewhere ? bank.patterns[playingKey].length : pattern.length)}</span>
        </div>
      </section>

      <section class="timbre" aria-label="Timbre">
        {model.unified && <div class="engraving" aria-hidden="true">Tone</div>}
        <div class="knobs">
        {PANEL_KNOBS.map(({ key: control, label }) => {
          if (control === "volume") {
            return <Knob key={control} label={label} value={shownVolume} {...VOLUME}
              preview={setVolumeDraft} cancel={() => setVolumeDraft(null)}
              commit={(v) => { setVolumeDraft(null); changeVolume(v); }} />;
          }
          if (control === "waveform") {
            return <div class="knob wave" key={control} role="group" aria-label="Forma de onda">
              <span class="k-label" aria-hidden="true">{label}</span>
              <div class="wave-options">
                {WAVEFORMS.map((waveform) => <button key={waveform} class="btn wave-btn" aria-pressed={tone.waveform === waveform}
                  aria-label={WAVE_LABELS[waveform].name}
                  onClick={() => commit((p) => ({ ...p, tone: { ...p.tone, waveform } }), "cambio de forma de onda")}>
                  <span class={tone.waveform === waveform ? "led on" : "led"} aria-hidden="true" />{WAVE_LABELS[waveform].text}
                </button>)}
              </div>
            </div>;
          }
          const { min, max, step: increment, unit } = TONE_CONTROLS[control];
          return <Knob key={control} label={label} value={tone[control]} min={min} max={max} step={increment} unit={unit}
            initial={DEFAULT_TONE[control]}
            preview={(value) => setToneGesture({ control, value })}
            cancel={() => setToneGesture(null)} commit={(value) => changeTone(control, value)} />;
        })}
        </div>
      </section>
      </div>

      <div class="sequence-block">
      {model.unified && <div class="engraving" aria-hidden="true">Sequencer</div>}
      <section class="bar" aria-label="Patrón">
        <div class="pats" role="tablist" aria-label="Variantes">
          {PATTERN_KEYS.map((k, i) => (
            <div class={k === playingKey ? "pat sounding" : "pat"} key={k}>
              <span class={k === key ? "led on" : "led"} aria-hidden="true" />
              <button id={`tab-${k}`} role="tab" aria-controls="pattern-steps" aria-selected={k === key} tabIndex={k === key ? 0 : -1}
                class={k === key ? "btn on" : "btn"} aria-description={k === playingKey ? "Sonando" : undefined}
                onClick={() => selectPattern(k)}
                onKeyDown={(e) => {
                  const positions: Record<string, number> = { ArrowRight: (i + 1) % 4, ArrowLeft: (i + 3) % 4, Home: 0, End: 3 };
                  if (!Object.hasOwn(positions, e.key)) return;
                  e.preventDefault();
                  const index = positions[e.key]!;
                  selectPattern(PATTERN_KEYS[index]!);
                  document.getElementById(`tab-${PATTERN_KEYS[index]!}`)?.focus();
                }}>{k}</button>
            </div>
          ))}
        </div>
        <div class="mods">
          <div class="mod">
            <span class={chain ? "led on" : "led"} aria-hidden="true" />
            <button class="btn" aria-pressed={chain} aria-label="Cadena A→B→C→D" title="Cadena A→B→C→D"
              onClick={() => setChain((on) => !on)}>
              <span class={chain ? "corner on" : "corner"} aria-hidden="true" />A→D
            </button>
          </div>
          <div class="len">
            <span class="len-label" aria-hidden="true">LEN ↕</span>
            <div class="len-box" role="slider" tabIndex={0} aria-label="Largo del patrón" aria-valuemin={1} aria-valuemax={16} aria-valuenow={pattern.length}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                dragValue(e, { value: stored.length, min: 1, max: 16, px: 12 }, setLenDraft, (v) => {
                  setLenDraft(null);
                  if (v !== null) updateBank((b) => { b.patterns[key].length = v; }, "largo del patrón");
                });
              }}
              onKeyDown={(e) => {
                const v = sliderKey(e.key, stored.length, 1, 16);
                if (v === null) return;
                e.preventDefault();
                updateBank((b) => { b.patterns[key].length = v; }, "largo del patrón");
              }}>
              <span class="len-in" aria-hidden="true">LEN ↕</span>
              <span>{pad(pattern.length)}</span>
            </div>
          </div>
          <div class="mod">
            <span class={pattern.triplet ? "led on" : "led"} aria-hidden="true" />
            <button class="btn" aria-pressed={pattern.triplet} aria-label="Tresillo"
              onClick={() => updateBank((b) => { b.patterns[key].triplet = !b.patterns[key].triplet; }, "tresillo")}>
              <span class={pattern.triplet ? "corner on" : "corner"} aria-hidden="true" />TRI
            </button>
          </div>
          <div class="mod">
            <span class={tone.driveEnabled ? "led on" : "led"} aria-hidden="true" />
            <button class="btn" aria-pressed={tone.driveEnabled} aria-label="Drive (FX)"
              onClick={() => commit((p) => ({ ...p, tone: { ...p.tone, driveEnabled: !p.tone.driveEnabled } }), "bypass de Drive")}>
              <span class={tone.driveEnabled ? "corner on" : "corner"} aria-hidden="true" />FX
            </button>
          </div>
        </div>
      </section>

      <section class="steps" id="pattern-steps" role="tabpanel" aria-labelledby={`tab-${key}`}>
        {Array.from({ length: 4 }, (_, group) => (
          <div class="group" key={group}>
            {pattern.steps.slice(group * 4, group * 4 + 4).map((s, j) => {
              const i = group * 4 + j;
              const beyond = i >= pattern.length;
              const classes = ["cell", s.gate !== "off" && "lit", i === sel && "sel", i === playStep && "now"].filter(Boolean).join(" ");
              return (
                <div class={beyond ? "step beyond" : "step"} key={i}>
                  <span class={i === playStep ? "led on" : "led"} aria-hidden="true" />
                  <button class={classes} aria-label={`Paso ${i + 1}`} aria-description={stepDescription(s, beyond)} aria-pressed={i === sel}
                    onPointerDown={(e) => stepDown(e, i)}
                    onKeyDown={(e) => stepKey(e, i)}
                    onContextMenu={(e) => { e.preventDefault(); setSel(i); }}>
                    <span class="c-lit" aria-hidden="true" />
                    <span class="c-now" aria-hidden="true" />
                    <span class="c-sel" aria-hidden="true" />
                    <span class="c-label" aria-hidden="true">
                      {s.gate === "off" ? "" : s.gate === "tie" ? "—" : s.note}
                      <sup>{s.gate === "on" && s.octave !== 0 ? (s.octave > 0 ? "+" : "−") : ""}</sup>
                    </span>
                    <span class={s.gate !== "off" && s.accent ? "c-acc on" : "c-acc"} aria-hidden="true" />
                    <span class={s.gate !== "off" && s.slide ? "c-sld on" : "c-sld"} aria-hidden="true" />
                  </button>
                  <span class="num" aria-hidden="true">{pad(i + 1)}</span>
                </div>
              );
            })}
          </div>
        ))}
      </section>

      <section class="strip" aria-label="Edición del paso">
        {step && sel !== null ? (
          <div class="strip-edit">
            <span class="strip-label">STEP {pad(sel + 1)}</span>
            {STRIP.map(({ label, active, change }) => (
              <button key={label} class="btn strip-btn" aria-pressed={active(step)} onClick={() => editSel(change)}>
                <span>{label}</span><span class={active(step) ? "bar-led on" : "bar-led"} aria-hidden="true" />
              </button>
            ))}
            <button class="strip-close" aria-label="Cerrar edición del paso" onClick={() => setSel(null)}>✕</button>
          </div>
        ) : (
          <div class="hints" aria-hidden="true"><span>TAP · NOTA</span><span>↕ · SEMITONO</span><span>MANTENER · ACC/SLIDE</span></div>
        )}
      </section>

      </div>

      {model.unified && <section class="performance" aria-label="Generador y ritmo">
        <div class="quick-gen">
          <span class="quick-title" aria-hidden="true">Random</span>
          {renderGeneratorControls(true)}
          <button class="btn quick-random" aria-label="Generar patrones al azar" onClick={() => doGenerate(randomSeed())}>GEN</button>
        </div>
        <div class="rhythm" aria-label="Ritmo">
          {(["kick", "hats"] as const).map((part) => <button key={part} role="switch" aria-checked={rhythm[part]}
            onClick={() => setRhythm((state) => ({ ...state, [part]: !state[part] }))}>
            {part}<span class="switch-track" aria-hidden="true"><span /></span>
          </button>)}
        </div>
      </section>}

      <section class="transport" ref={transport} aria-label="Transporte">
        <button class={playing ? "btn run playing" : "btn run"} aria-pressed={playing} onClick={() => void togglePlay()}>
          <span class="run-fill" aria-hidden="true" />
          <span class="led" aria-hidden="true" />
          <span class="run-text">{negro ? (playing ? "STOP" : "RUN") : "RUN/STOP"}</span>
        </button>
        <button class="btn" disabled={!undo || gesturing} aria-label={undo ? `Deshacer ${undo}` : "Deshacer"} title={undo}
          onClick={() => { move("undo"); info("UNDO"); }}><span class="transport-mark" aria-hidden="true">↶</span>UNDO</button>
        <button class="btn" disabled={!redo || gesturing} aria-label={redo ? `Rehacer ${redo}` : "Rehacer"} title={redo}
          onClick={() => { move("redo"); info("REDO"); }}><span class="transport-mark" aria-hidden="true">↷</span>REDO</button>
        <button class="btn" id="panel-write" disabled={busy} aria-label="Guardar (write)" onClick={(e) => void save(undefined, e.currentTarget)}><span class="transport-mark" aria-hidden="true">↓</span>WRITE
          {dirty && <span class="write-dot" aria-hidden="true" />}</button>
      </section>

      {!route && toast}
      </div>

      {renderMenu()}
      <div class="value-editor-mount" ref={editors.mount} />
      {leaveMutation && <MenuConfirmation onCancel={() => resolveMutationExit(false)} onConfirm={() => resolveMutationExit(true)} />}

      <input ref={fileInput} type="file" accept=".seq,.json,application/json" hidden onCancel={() => clearInput(true)} onChange={(e) => void onImport(e.currentTarget)} />
    </main>
  );
}
