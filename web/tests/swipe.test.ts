import { describe, expect, it, vi } from "vitest";
import { bindSwipeSurface, swipeDirection } from "../src/panel/swipe";

describe("swipeDirection", () => {
  it.each([
    [-48, 32, "left"], [48, 32, "right"], [47, 0, null], [48, 33, null], [0, 80, null],
  ] as const)("classifies (%s, %s) as %s", (dx, dy, direction) => {
    expect(swipeDirection(dx, dy)).toBe(direction);
  });
});

type TestPointer = {
  pointerId: number;
  pointerType: string;
  isPrimary: boolean;
  clientX: number;
  clientY: number;
};

function event(type: string, fields: Partial<TestPointer> & { detail?: number } = {}): Event {
  return Object.assign(new Event(type, { cancelable: true }), {
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    clientX: 140,
    clientY: 110,
    ...fields,
  });
}

function fixture(visualViewport?: { offsetLeft: number; width: number }, options?: Parameters<typeof bindSwipeSurface>[2]) {
  const view = Object.assign(new EventTarget(), {
    innerWidth: 320,
    visualViewport,
    setTimeout,
    clearTimeout,
  });
  const surface = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: view },
    closest: vi.fn().mockReturnValue(null),
    contains: vi.fn().mockReturnValue(true),
    setPointerCapture: vi.fn(),
    hasPointerCapture: vi.fn().mockReturnValue(true),
    releasePointerCapture: vi.fn(),
  });
  const onSwipe = vi.fn();
  const unbind = bindSwipeSurface(surface as unknown as HTMLElement, onSwipe, options);
  return {
    surface, onSwipe, unbind,
    start: (fields?: Partial<TestPointer>) => surface.dispatchEvent(event("pointerdown", fields)),
    move: (x: number, y: number, timeStamp?: number) => view.dispatchEvent(timedEvent("pointermove", x, y, timeStamp)),
    end: (x: number, y: number, timeStamp?: number) => view.dispatchEvent(timedEvent("pointerup", x, y, timeStamp)),
    cancel: () => view.dispatchEvent(event("pointercancel")),
    lose: () => surface.dispatchEvent(event("lostpointercapture")),
    outsideStart: (fields?: Partial<TestPointer>) => view.dispatchEvent(event("pointerdown", fields)),
    click: (fields?: Partial<TestPointer> & { detail?: number }) =>
      view.dispatchEvent(event("click", { clientX: 220, detail: 1, ...fields })),
  };
}

function timedEvent(type: string, clientX: number, clientY: number, timeStamp?: number) {
  const e = event(type, { clientX, clientY });
  return timeStamp === undefined ? e : Object.defineProperty(e, "timeStamp", { value: timeStamp });
}

describe("bindSwipeSurface", () => {
  it.each([
    [499, "short"],
    [500, "long"],
  ])("routes a swipe after holding for %s ms as %s", (delay, expected) => {
    const onLongSwipe = vi.fn();
    const f = fixture(undefined, { hold: { ms: 500, onSwipe: onLongSwipe } });
    const down = timedEvent("pointerdown", 140, 110, 100);
    f.surface.dispatchEvent(down);
    f.move(144, 110, 150); // Small movement during the hold.
    f.move(160, 111, 100 + delay);
    f.end(220, 110, 900); // A slow drag still uses the hold before movement.
    expect(f.onSwipe.mock.calls).toEqual(expected === "short" ? [["right"]] : []);
    expect(onLongSwipe.mock.calls).toEqual(expected === "long" ? [["right"]] : []);
    f.unbind();
  });

  it("follows the pointer outside the surface and recognizes successive gestures on release", () => {
    const f = fixture();
    f.start();
    f.move(220, 130);
    expect(f.onSwipe).not.toHaveBeenCalled();
    f.end(220, 130);
    expect(f.click({ clientY: 130 })).toBe(false);
    f.start();
    f.end(70, 110);
    expect(f.click({ clientX: 70 })).toBe(false);
    expect(f.onSwipe.mock.calls).toEqual([["right"], ["left"]]);
    expect(f.surface.releasePointerCapture.mock.calls).toEqual([[1], [1]]);
    f.unbind();
  });

  it("cedes the whole gesture to scroll after vertical motion dominates", () => {
    const f = fixture();
    f.start();
    f.move(145, 123);
    f.move(220, 110);
    f.end(220, 110);
    expect(f.onSwipe).not.toHaveBeenCalled();
    f.unbind();
  });

  it.each([
    { clientX: 23 }, { clientX: 297 }, { pointerType: "mouse" }, { pointerType: "pen" }, { isPrimary: false },
  ])("rejects starts outside the single primary touch area (%j)", (fields) => {
    const f = fixture();
    f.start(fields);
    f.end(220, 110);
    expect(f.surface.setPointerCapture).not.toHaveBeenCalled();
    expect(f.onSwipe).not.toHaveBeenCalled();
    f.unbind();
  });

  it("does not capture an interactive descendant", () => {
    const f = fixture();
    f.surface.closest.mockReturnValue({ tagName: "BUTTON" });
    f.start();
    f.end(220, 110);
    expect(f.surface.setPointerCapture).not.toHaveBeenCalled();
    expect(f.onSwipe).not.toHaveBeenCalled();
    f.unbind();
  });

  it("keeps taps on an opted-in command button and consumes horizontal drags", () => {
    const button = { tagName: "BUTTON" };
    const f = fixture(undefined, { allowButton: (el) => Object.is(el, button) });
    f.surface.closest.mockReturnValue(button);
    f.surface.hasPointerCapture.mockReturnValue(false);
    f.start();
    f.end(141, 110);
    expect(f.click({ clientX: 141 })).toBe(true);
    f.start();
    f.move(220, 110);
    f.end(220, 110);
    expect(f.surface.setPointerCapture).not.toHaveBeenCalled();
    expect(f.onSwipe).toHaveBeenCalledExactlyOnceWith("right");
    expect(f.click()).toBe(false);
    f.unbind();
  });

  it("starts only where the optional filter accepts, such as below the transport bar", () => {
    const f = fixture(undefined, { accept: (e) => e.clientY >= 100 });
    f.start({ clientY: 99 });
    f.end(220, 99);
    expect(f.surface.setPointerCapture).not.toHaveBeenCalled();
    expect(f.onSwipe).not.toHaveBeenCalled();
    f.start({ clientY: 100 });
    f.end(220, 100);
    expect(f.onSwipe).toHaveBeenCalledExactlyOnceWith("right");
    f.unbind();
  });

  it("measures the edge inset against the visible viewport under zoom", () => {
    const f = fixture({ offsetLeft: 80, width: 120 });
    f.start({ clientX: 103 });
    f.end(180, 110);
    f.start({ clientX: 177 });
    f.end(105, 110);
    expect(f.surface.setPointerCapture).not.toHaveBeenCalled();
    expect(f.onSwipe).not.toHaveBeenCalled();

    f.start({ clientX: 104 });
    f.end(160, 110);
    expect(f.onSwipe).toHaveBeenCalledExactlyOnceWith("right");
    expect(f.click({ clientX: 160 })).toBe(false);
    f.unbind();
  });

  it("allows free surfaces mounted inside a focusable dialog", () => {
    const f = fixture();
    f.surface.closest.mockReturnValue({ tagName: "SECTION" });
    f.surface.contains.mockReturnValue(false);
    f.start();
    f.end(220, 110);
    expect(f.onSwipe).toHaveBeenCalledExactlyOnceWith("right");
    expect(f.click()).toBe(false);
    f.unbind();
  });

  it.each(["cancel", "lose", "unbind", "another finger"] as const)("discards an interrupted swipe on %s", (action) => {
    const f = fixture();
    f.start();
    f.move(220, 110);
    if (action === "another finger") f.outsideStart({ pointerId: 2, isPrimary: false });
    else f[action]();
    f.end(220, 110);
    expect(f.onSwipe).not.toHaveBeenCalled();
    f.unbind();
  });

  it("suppresses only the consumed swipe's click, including after the surface unmounts", () => {
    const f = fixture();
    f.start();
    f.end(220, 110);
    f.unbind();
    expect(f.click({ pointerId: 3 })).toBe(true);
    expect(f.click({ detail: 0 })).toBe(true);
    expect(f.click()).toBe(false);
    expect(f.click()).toBe(true);
  });

  it("allows the next tap when the browser omitted the swipe's click", () => {
    const f = fixture();
    f.start();
    f.end(220, 110);
    f.outsideStart({ clientX: 220 });
    expect(f.click()).toBe(true);
    f.unbind();
  });
});
