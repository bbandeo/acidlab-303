import { createPortal, type ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { trapDialogTab } from "./menu";
import { bindSwipeSurface } from "./swipe";
import { createValueDraft } from "./value-draft";

type Value = string | number;
type EditorTarget = { invoker: HTMLElement; revision: unknown; project: string; screen: unknown };

export function useValueEditorHost(project: string, screen: unknown) {
  const mount = useRef<HTMLDivElement>(null);
  const current = useRef<EditorTarget | null>(null);
  const focusAfter = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState<EditorTarget | null>(null);
  const active = open?.project === project && open.screen === screen ? open : null;

  function close(invoker = current.current?.invoker, focus = true) {
    if (!current.current || current.current.invoker !== invoker) return;
    current.current = null;
    focusAfter.current = focus && invoker?.isConnected ? invoker : null;
    setOpen(null);
  }

  useLayoutEffect(() => {
    if (open && !active) close(open.invoker, false);
    else if (!open && focusAfter.current) {
      focusAfter.current.focus({ preventScroll: true });
      focusAfter.current = null;
    }
  }, [open, active]);

  return {
    active,
    mount,
    close,
    open(invoker: HTMLElement, revision: unknown) {
      if (current.current) return;
      const target = { invoker, revision, project, screen };
      current.current = target;
      setOpen(target);
    },
    isOpen: () => current.current !== null,
  };
}
export type ValueEditorHost = ReturnType<typeof useValueEditorHost>;

interface ControlProps {
  host: ValueEditorHost;
  label: string;
  revision?: unknown;
  disabled?: boolean;
  quickLabel?: string | undefined;
  displayValue?: string | undefined;
}

interface ValueField<T extends Value> {
  value: T;
  format: (value: T) => string;
  onApply: (value: T) => void;
  error?: (value: T) => string | null;
  renderEditor: (value: T, choose: (value: T) => void) => ComponentChildren;
}

function ValueControl<T extends Value>({ host, label, revision, disabled, quickLabel, displayValue, ...field }: ControlProps & ValueField<T>) {
  const button = useRef<HTMLButtonElement>(null);
  const active = host.active?.invoker === button.current ? host.active : null;
  const editing = active !== null && Object.is(active.revision, revision) && !disabled;
  useLayoutEffect(() => {
    if (active && !editing) host.close(active.invoker);
  }, [active, editing]);
  useLayoutEffect(() => {
    const invoker = button.current;
    return () => { if (invoker) host.close(invoker, false); };
  }, []);

  const valueText = displayValue ?? field.format(field.value);
  const labelText = quickLabel ?? label;
  return <>
    <button
      ref={button}
      type="button"
      class={quickLabel ? "quick-value-control" : "m-row value-control"}
      aria-label={`${labelText}: ${valueText}`}
      aria-haspopup="dialog"
      disabled={disabled}
      onClick={(e) => host.open(e.currentTarget, revision)}
    >
      <span class="m-row-label">{labelText}</span>
      <strong class="m-row-value">{valueText}</strong>
      <span class="value-control-chev" aria-hidden="true">›</span>
    </button>
    {editing && host.mount.current && createPortal(
      <ValueEditor label={label} onClose={() => host.close(active.invoker)} {...field} />,
      host.mount.current,
    )}
  </>;
}

function ValueEditor<T extends Value>({ label, value, format, onApply, onClose, renderEditor, error }: ValueField<T> & {
  label: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [draft] = useState(() => createValueDraft(value));
  const [candidate, setCandidate] = useState(value);
  const [updated, setUpdated] = useState(false);
  const validation = error?.(candidate);
  const latest = useRef({ value, onApply, onClose });
  latest.current = { value, onApply, onClose };

  function announceChange() {
    setCandidate(draft.candidate);
    setUpdated(true);
  }

  useLayoutEffect(() => {
    if (draft.sync(value)) announceChange();
  }, [draft, value]);

  useLayoutEffect(() => {
    dialog.current?.focus({ preventScroll: true });
    function dismiss() {
      draft.cancel();
      latest.current.onClose();
    }
    let frame = 0;
    const unbind = title.current && bindSwipeSurface(title.current, (direction) => {
      if (direction === "right") frame = requestAnimationFrame(dismiss);
    });
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      dismiss();
    }
    window.addEventListener("keydown", escape, true);
    return () => {
      cancelAnimationFrame(frame);
      unbind?.();
      window.removeEventListener("keydown", escape, true);
    };
  }, [draft]);

  function cancel() {
    draft.cancel();
    onClose();
  }

  function apply() {
    if (validation) return;
    if (draft.apply(latest.current.value, latest.current.onApply) === "stale") announceChange();
    else onClose();
  }

  return (
    <div class="value-editor-backdrop">
      <div class="value-editor" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        ref={dialog} onKeyDown={trapDialogTab}>
        <header class="value-editor-head">
          <button class="m-icon m-back" type="button" aria-label="Volver" onClick={cancel}>‹ Volver</button>
          <h2 class="value-editor-title" ref={title}>{label}</h2>
        </header>
        <div class="value-editor-body">
          <p class="value-editor-current">Actual <strong>{format(value)}</strong></p>
          {updated && <p class="value-editor-message" role="status">El valor vigente cambió. Elegí de nuevo.</p>}
          {renderEditor(candidate, (next) => { draft.choose(next); setCandidate(next); })}
          {validation && <p class="value-editor-message" id="value-editor-error" role="alert">{validation}</p>}
        </div>
        <footer class="value-editor-actions">
          <button class="m-secondary" type="button" onClick={cancel}>Cancelar</button>
          <button class="m-primary" type="button" disabled={!!validation} onClick={apply}>Aplicar</button>
        </footer>
      </div>
    </div>
  );
}

export function ChoiceControl<T extends Value>({ value, options, onApply, ...props }: ControlProps & {
  value: T;
  options: readonly { value: T; label: string }[];
  onApply: (value: T) => void;
}) {
  const format = (selected: T) => options.find((option) => Object.is(option.value, selected))?.label ?? String(selected);
  return <ValueControl {...props} value={value} onApply={onApply} format={format}
    renderEditor={(candidate, choose) => (
      <div class="value-editor-options" role="radiogroup" aria-label={props.label}>
        {options.map((option) => (
          <label class="value-editor-option" key={option.value}>
            <input name="value-editor-option" type="radio" aria-label={option.label}
              checked={Object.is(candidate, option.value)} onChange={() => choose(option.value)} />
            <span>{option.label}</span>
            {Object.is(value, option.value) && <small aria-hidden="true">Actual</small>}
          </label>
        ))}
      </div>
    )} />;
}

const numberFormat = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 20, useGrouping: false });
const percentFormat = new Intl.NumberFormat("es-AR", { style: "percent", maximumFractionDigits: 20, useGrouping: false });

export function NumberControl({ value, min, max, step, unit, onApply, sliderStep = step, ratio = false, ...props }: ControlProps & {
  value: number;
  min: number;
  max: number;
  step: number;
  sliderStep?: number;
  unit?: string;
  ratio?: boolean;
  onApply: (value: number) => void;
}) {
  const scale = ratio ? 100 : 1;
  const format = (n: number) => ratio
    ? percentFormat.format(n)
    : numberFormat.format(n) + (unit ? (unit === "%" ? "%" : ` ${unit}`) : "");
  return <ValueControl {...props} value={value} onApply={onApply} format={format}
    renderEditor={(candidate, choose) => {
      const displayed = candidate * scale;
      const adjust = (delta: number) => {
        const next = Number((displayed + delta).toPrecision(15));
        choose(Math.min(max, Math.max(min, next)) / scale);
      };
      return (
        <div class="value-editor-number">
          <label class="value-editor-range">
            <output>{format(candidate)}</output>
            <input type="range" aria-label={props.label} aria-valuetext={format(candidate)}
              min={min} max={max} step={sliderStep} value={displayed}
              onInput={(e) => choose(e.currentTarget.valueAsNumber / scale)} />
          </label>
          <div class="value-editor-adjust">
            <button class="m-icon" type="button" aria-label={`Reducir ${props.label}`} disabled={displayed <= min} onClick={() => adjust(-step)}>−</button>
            <span>{format(min / scale)}–{format(max / scale)}</span>
            <button class="m-icon" type="button" aria-label={`Aumentar ${props.label}`} disabled={displayed >= max} onClick={() => adjust(step)}>+</button>
          </div>
        </div>
      );
    }} />;
}

const MAX_SEED = 4294967295;
const validSeed = (candidate: string) => /^\d+$/.test(candidate) && Number(candidate) <= MAX_SEED;

export function SeedControl({ value, onApply, ...props }: ControlProps & { value: number; onApply: (value: number) => void }) {
  return <ValueControl {...props} value={String(value)} onApply={(candidate) => {
    const seed = Number(candidate);
    if (seed !== value) onApply(seed);
  }} format={(candidate) => candidate}
    error={(candidate) => validSeed(candidate)
      ? null : `Ingresá un entero entre 0 y ${MAX_SEED}.`}
    renderEditor={(candidate, choose) => (
      <div class="value-editor-seed">
        <label class="m-field">
          <span>{props.label}</span>
          <input type="text" inputMode="numeric" value={candidate} aria-invalid={!validSeed(candidate)}
            aria-describedby={validSeed(candidate) ? undefined : "value-editor-error"} onInput={(e) => choose(e.currentTarget.value)} />
        </label>
        <button class="m-secondary" type="button" onClick={() => choose(String(Math.floor(Math.random() * (MAX_SEED + 1))))}>Sortear</button>
      </div>
    )} />;
}
