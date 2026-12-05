export type SwipeDirection = "left" | "right";

const EDGE_INSET = 24;
const HORIZONTAL_THRESHOLD = 48;
const MOVEMENT_THRESHOLD = 12;
const INTERACTIVE = [
  "button", "a[href]", "input", "select", "textarea", "label", "summary",
  "[contenteditable]:not([contenteditable='false'])", "[draggable='true']",
  "[role='button']", "[role='link']", "[role='tab']", "[role='slider']", "[role='switch']",
  "[role='checkbox']", "[role='radio']", "[role='textbox']", "[role='combobox']",
  "[role='spinbutton']", "[tabindex]",
].join(",");

export function swipeDirection(dx: number, dy: number): SwipeDirection | null {
  const horizontal = Math.abs(dx);
  if (horizontal < HORIZONTAL_THRESHOLD || horizontal < 1.5 * Math.abs(dy)) return null;
  return dx < 0 ? "left" : "right";
}

// Keep the guard through a synchronous navigation, which may unmount the surface
// before the browser dispatches the compatibility click.
function suppressSwipeClick(view: Window, pointerUp: PointerEvent): void {
  const guard = new AbortController();
  const options = { capture: true, signal: guard.signal };
  const timeout = view.setTimeout(clear, 500);
  function clear() {
    guard.abort();
    view.clearTimeout(timeout);
  }
  view.addEventListener("pointerdown", clear, options);
  view.addEventListener("click", (event) => {
    if (event.detail === 0) return;
    if ("pointerType" in event && event.pointerType) {
      if (event.pointerType !== "touch" || event.pointerId !== pointerUp.pointerId) return;
    } else {
      // Some engines expose a touch click as MouseEvent with integer coordinates.
      if (Math.abs(event.clientX - pointerUp.clientX) > 1 ||
          Math.abs(event.clientY - pointerUp.clientY) > 1) return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    clear();
  }, options);
}

interface SwipeOptions {
  accept?: (event: PointerEvent) => boolean;
  allowButton?: (button: Element) => boolean;
  hold?: { ms: number; onSwipe: (direction: SwipeDirection) => void };
}

/** Bind a touch surface styled with touch-action: pan-y pinch-zoom. */
export function bindSwipeSurface(
  el: HTMLElement, onSwipe: (direction: SwipeDirection) => void, { accept, allowButton, hold }: SwipeOptions = {},
): () => void {
  const view = el.ownerDocument.defaultView;
  if (!view) return () => {};
  let stopTracking: (() => void) | null = null;

  const start = (event: PointerEvent) => {
    if (stopTracking || !event.isPrimary || event.pointerType !== "touch") return;
    const { pointerId, clientX, clientY } = event;
    const viewport = view.visualViewport;
    const leftEdge = viewport?.offsetLeft ?? 0;
    const rightEdge = leftEdge + (viewport?.width ?? view.innerWidth);
    if (clientX - leftEdge < EDGE_INSET || rightEdge - clientX < EDGE_INSET) return;
    const target = event.target;
    const interactive = target && "closest" in target ? (target as Element).closest(INTERACTIVE) : null;
    const onButton = interactive?.tagName === "BUTTON" && allowButton?.(interactive);
    if (interactive && el.contains(interactive) && !onButton) return;
    if (accept && !accept(event)) return;

    const tracking = new AbortController();
    const options = { capture: true, signal: tracking.signal };
    let blocked = false;
    let dragStartedAt: number | undefined;
    const stop = () => {
      tracking.abort();
      stopTracking = null;
      if (el.hasPointerCapture?.(pointerId)) el.releasePointerCapture(pointerId);
    };
    stopTracking = stop;
    view.addEventListener("pointerdown", (second) => {
      if (second.pointerType === "touch" && second.pointerId !== pointerId) blocked = true;
    }, options);
    view.addEventListener("pointermove", (move) => {
      if (move.pointerId !== pointerId) return;
      const horizontal = Math.abs(move.clientX - clientX);
      const vertical = Math.abs(move.clientY - clientY);
      if (vertical > MOVEMENT_THRESHOLD && vertical > horizontal) blocked = true;
      if (horizontal >= MOVEMENT_THRESHOLD && horizontal >= 1.5 * vertical) {
        dragStartedAt ??= move.timeStamp;
      }
    }, options);
    view.addEventListener("pointerup", (up) => {
      if (up.pointerId !== pointerId) return;
      const direction = blocked ? null : swipeDirection(up.clientX - clientX, up.clientY - clientY);
      stop();
      if (!direction) return;
      suppressSwipeClick(view, up);
      const heldFor = (dragStartedAt ?? up.timeStamp) - event.timeStamp;
      const action = hold && heldFor >= hold.ms ? hold.onSwipe : onSwipe;
      action(direction);
    }, options);
    const cancel = (interrupted: PointerEvent) => {
      if (interrupted.pointerId === pointerId) stop();
    };
    view.addEventListener("pointercancel", cancel, options);
    el.addEventListener("lostpointercapture", cancel, options);
    // Let the button keep implicit capture so a stationary touch still clicks it.
    if (onButton) return;
    // Browsers can reject capture for synthetic events. Window listeners still follow the ID.
    try {
      el.setPointerCapture?.(pointerId);
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") {
        stop();
        throw error;
      }
    }
  };

  el.addEventListener("pointerdown", start, true);
  return () => {
    el.removeEventListener("pointerdown", start, true);
    stopTracking?.();
  };
}
