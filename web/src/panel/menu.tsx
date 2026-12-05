import type { ComponentChildren, RefObject, TargetedKeyboardEvent, TargetedMouseEvent } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { MenuFocus, Route } from "./navigation";
import { bindSwipeSurface, type SwipeDirection } from "./swipe";

interface ShellProps {
  route: Route;
  title: string;
  footer: string;
  onBack: () => void;
  onClose: () => void;
  onEscape: () => void;
  bodyRef: RefObject<HTMLDivElement | null>;
  focus?: MenuFocus | undefined;
  notice?: ComponentChildren;
  navigationBlocked?: boolean;
  covered?: boolean;
  pager?: { label: string; previous: boolean; next: boolean; swipe: boolean; onPage: (direction: SwipeDirection) => void } | undefined;
  children: ComponentChildren;
}

const FOCUSABLE = "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], details > summary:first-of-type, [tabindex='0']";

export function trapDialogTab(event: TargetedKeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab") return;
  const root = event.currentTarget;
  const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter((item) => (!item.hasAttribute("tabindex") || item.tabIndex >= 0) &&
      !item.closest("[inert], [hidden]") && item.getClientRects().length > 0);
  const first = items[0];
  const last = items.at(-1);
  const active = root.ownerDocument.activeElement;
  if (!first) {
    event.preventDefault();
    return;
  }
  if (!active || !items.includes(active as HTMLElement) || active === (event.shiftKey ? first : last)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

function bindMenuSwipe(surface: HTMLElement, onSwipe: (direction: SwipeDirection) => void, accept?: (event: PointerEvent) => boolean) {
  let frame = 0;
  const unbind = bindSwipeSurface(surface, (direction) => {
    // Dejá que Chrome entregue touchend antes de desmontar el objetivo del gesto.
    frame = requestAnimationFrame(() => onSwipe(direction));
  }, accept);
  return () => {
    cancelAnimationFrame(frame);
    unbind();
  };
}

/** Pantalla aparte del aparato. Sólo el paginador inferior y lo que queda debajo (el pie) aceptan deslizamiento,
 *  y no en todas las secciones. */
export function MenuShell({ route, title, footer, onBack, onClose, onEscape, bodyRef, focus, navigationBlocked, covered, pager, notice, children }: ShellProps) {
  const root = useRef<HTMLDivElement>(null);
  const paging = useRef<HTMLSpanElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const callbacks = useRef(pager);
  callbacks.current = pager;
  const pagerSwipe = !!pager?.swipe;
  const focusedRoute = useRef<Route | null>(null);
  const restoredFocus = useRef<MenuFocus | undefined>(undefined);

  // El paginador no se desmonta al cambiar de sección: pagerSwipe re-evalúa el enlace en cada una.
  useLayoutEffect(() => {
    if (!paging.current || !root.current || !pagerSwipe || navigationBlocked || covered) return;
    const page = (direction: SwipeDirection) => callbacks.current?.onPage(direction);
    const unbindPager = bindMenuSwipe(paging.current, page);
    // El pie y el margen inferior del menú: todo lo que queda debajo del paginador.
    const unbindFoot = bindMenuSwipe(root.current, page,
      (event) => !!foot.current && event.clientY >= foot.current.getBoundingClientRect().top);
    return () => {
      unbindPager();
      unbindFoot();
    };
  }, [pagerSwipe, navigationBlocked, covered]);

  useLayoutEffect(() => {
    if (!root.current || !bodyRef.current) return;
    if (navigationBlocked) {
      root.current.focus({ preventScroll: true });
      return;
    }
    if (focusedRoute.current === route && restoredFocus.current === focus) return;
    focusedRoute.current = route;
    restoredFocus.current = focus;
    const invoker = focus?.id ? document.getElementById(focus.id) : null;
    const details = invoker?.closest("details");
    if (details && root.current.contains(details)) details.open = true;
    bodyRef.current.scrollTop = focus?.scrollTop ?? 0;
    if (invoker instanceof HTMLElement && root.current.contains(invoker)) {
      invoker.focus({ preventScroll: true });
      if (document.activeElement === invoker) return;
    }
    (root.current.querySelector<HTMLElement>("[autofocus]") ?? root.current).focus({ preventScroll: true });
  }, [route, focus, bodyRef, navigationBlocked]);

  return (
    <div class="menu" role="dialog" aria-modal={covered ? undefined : "true"} aria-label={title} tabIndex={-1} ref={root} inert={covered}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onEscape();
          return;
        }
        trapDialogTab(e);
      }}>
      <div class="m-head">
        <button class="m-icon m-back" aria-label="Volver" disabled={navigationBlocked} onClick={onBack}>‹ Volver</button>
        <span class="m-title">{title}</span>
        <button class="m-icon" aria-label="Cerrar menú" disabled={navigationBlocked} onClick={onClose}>✕</button>
      </div>
      <div class="m-body" ref={bodyRef} inert={navigationBlocked}>{children}</div>
      {pager && <nav class="m-page" aria-label="Secciones del menú">
        <button class="m-icon" aria-label="Sección anterior" disabled={navigationBlocked || !pager.previous} onClick={() => pager.onPage("right")}>‹</button>
        <span class={pager.swipe ? "m-page-swipe swipe-strip" : "m-page-label"} ref={paging}>{pager.label}</span>
        <button class="m-icon" aria-label="Sección siguiente" disabled={navigationBlocked || !pager.next} onClick={() => pager.onPage("left")}>›</button>
      </nav>}
      <div class="m-foot" ref={foot}><span>ACIDLAB 303</span><span class="m-foot-name">{footer}</span></div>
      {notice}
    </div>
  );
}

/** Entrada del menú raíz: título, subtítulo y ›, o un valor a la derecha. */
export function MenuItem({ id, label, sub, value, badge = 0, onClick }: { id?: string; label: string; sub: string; value?: string | undefined; badge?: number; onClick: (e: TargetedMouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button class="m-item" id={id} onClick={onClick}>
      <span class="m-item-text"><span class="m-item-label">{label}</span><span class="m-sub">{sub}</span></span>
      {badge > 0 && <span class="menu-badge inline" aria-label={`${badge} sin ver`}>{badge}</span>}
      {value ? <span class="m-value">{value}</span> : <span class="m-chev" aria-hidden="true">›</span>}
    </button>
  );
}

export function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button class="m-row m-switch" type="button" role="switch" aria-label={label} aria-checked={checked}
      onClick={() => onChange(!checked)}>
      <span class="m-row-label">{label}</span>
      <span class="m-row-value" aria-hidden="true">{checked ? "ENCENDIDO" : "APAGADO"}</span>
    </button>
  );
}

/** Acción de archivo: título y detalle en dos líneas. */
export function ActionRow({ id, label, sub, onClick, disabled }: { id?: string; label: string; sub?: string; onClick: (e: TargetedMouseEvent<HTMLButtonElement>) => void; disabled?: boolean }) {
  return (
    <button type="button" class="m-action" id={id} disabled={disabled} onClick={onClick}>
      <span class="m-item-text">
        <span class="m-action-label">{label}</span>
        {sub && <span class="m-sub">{sub}</span>}
      </span>
      <span class="m-chev" aria-hidden="true">›</span>
    </button>
  );
}

/** Dato de solo lectura: etiqueta y valor, sin acción. */
export function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div class="m-row static">
      <span class="m-row-label">{label}</span>
      <span class="m-row-value plain">{value}</span>
    </div>
  );
}

export function MenuNote({ children, warn }: { children: ComponentChildren; warn?: boolean }) {
  return <p class={warn ? "m-note warn" : "m-note"}>{children}</p>;
}

export function PrimaryButton({ id, children, onClick, disabled, type = "button" }: {
  id?: string; children: ComponentChildren; onClick?: (e: TargetedMouseEvent<HTMLButtonElement>) => void; disabled?: boolean; type?: "button" | "submit";
}) {
  return <button id={id} class="m-primary" type={type} disabled={disabled} onClick={onClick}>{children}</button>;
}

export function MenuConfirmation({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const stay = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    stay.current?.focus({ preventScroll: true });
  }, []);

  return <div class="m-menu-confirm">
    <div class="m-menu-confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="mutate-exit-title"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        } else trapDialogTab(e);
      }}>
      <h2 id="mutate-exit-title" class="m-title">¿Salir de MUTATE?</h2>
      <button class="m-secondary" ref={stay} onClick={onCancel}>Seguir explorando</button>
      <PrimaryButton onClick={onConfirm}>Salir de MUTATE</PrimaryButton>
    </div>
  </div>;
}
