export function resolveEdit<T>(opened: T, draft: T, live: T): "unchanged" | "apply" | "stale" {
  if (!Object.is(opened, live)) return "stale";
  return Object.is(opened, draft) ? "unchanged" : "apply";
}

/** Una confirmación consume el borrador. Un cambio externo vuelve a abrirlo sobre el valor nuevo. */
export function createValueDraft<T>(value: T) {
  let opened = value;
  let candidate = value;
  let closed = false;
  function sync(live: T) {
    if (closed || Object.is(opened, live)) return false;
    opened = candidate = live;
    return true;
  }
  return {
    get candidate() { return candidate; },
    choose(value: T) { if (!closed) candidate = value; },
    cancel() { closed = true; },
    sync,
    apply(live: T, onApply: (value: T) => void) {
      if (closed) return "unchanged";
      if (sync(live)) return "stale";
      const result = resolveEdit(opened, candidate, live);
      closed = true;
      if (result === "apply") onApply(candidate);
      return result;
    },
  };
}
