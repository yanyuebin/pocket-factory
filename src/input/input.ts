import type { Camera } from '../render/renderer';

export interface InputHandlers {
  /** Single tap at a world position. */
  onTap(wx: number, wy: number): void;
  /** A one-finger drag started. Return true to consume it as a build/delete drag instead of panning. */
  onDragStart(wx: number, wy: number): boolean;
  onDragMove(wx: number, wy: number): void;
  onDragEnd(): void;
  /** A second finger landed mid-drag: abandon it (e.g. don't apply a half-drawn selection box). */
  onDragCancel?(): void;
  /** Pointer pressed (used for build previews). */
  onPress?(wx: number, wy: number): void;
  onRelease?(): void;
  onCameraChange?(): void;
  /** Finger held still for a moment (pipette). */
  onLongPress?(wx: number, wy: number): void;
}

interface Ptr {
  x: number;
  y: number;
  sx: number;
  sy: number;
  t: number;
}

const TAP_SLOP = 10;
const LONG_PRESS_MS = 550;

/** Unified pointer handling for touch (iPhone) and mouse (desktop debugging). */
export class Input {
  private ptrs = new Map<number, Ptr>();
  private mode: 'none' | 'pending' | 'pan' | 'drag' | 'pinch' | 'cooldown' = 'none';
  private pinch = { d0: 1, z0: 1, wx: 0, wy: 0 };

  constructor(
    private el: HTMLElement,
    private cam: Camera,
    private h: InputHandlers,
  ) {
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.cancel);
    el.addEventListener('wheel', this.wheel, { passive: false });
    // Block iOS Safari page zoom / context menus on the game surface.
    for (const ev of ['gesturestart', 'gesturechange', 'contextmenu']) el.addEventListener(ev, (e) => e.preventDefault());
  }

  private local(e: PointerEvent): [number, number] {
    const r = this.el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private down = (e: PointerEvent) => {
    e.preventDefault();
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // Capture is best-effort; some synthetic or already-released pointers can't be captured.
    }
    const [x, y] = this.local(e);
    this.ptrs.set(e.pointerId, { x, y, sx: x, sy: y, t: performance.now() });
    if (this.ptrs.size === 1) {
      this.mode = 'pending';
      this.h.onPress?.(...this.cam.toWorld(x, y));
      this.armLongPress(e.pointerId);
    } else if (this.ptrs.size === 2) {
      this.clearLongPress();
      if (this.mode === 'drag') (this.h.onDragCancel ?? this.h.onDragEnd)();
      this.h.onRelease?.();
      this.mode = 'pinch';
      this.startPinch();
    }
  };

  private longPressTimer: ReturnType<typeof setTimeout> | null = null;

  private armLongPress(id: number) {
    this.clearLongPress();
    if (!this.h.onLongPress) return;
    this.longPressTimer = setTimeout(() => {
      this.longPressTimer = null;
      const p = this.ptrs.get(id);
      if (!p || this.mode !== 'pending' || this.ptrs.size !== 1) return;
      // Swallow the rest of this touch so releasing doesn't also tap.
      this.mode = 'cooldown';
      this.h.onRelease?.();
      this.h.onLongPress!(...this.cam.toWorld(p.sx, p.sy));
    }, LONG_PRESS_MS);
  }

  private clearLongPress() {
    if (this.longPressTimer) clearTimeout(this.longPressTimer);
    this.longPressTimer = null;
  }

  private startPinch() {
    const [a, b] = [...this.ptrs.values()];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const [wx, wy] = this.cam.toWorld(mx, my);
    this.pinch = { d0: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), z0: this.cam.zoom, wx, wy };
  }

  private move = (e: PointerEvent) => {
    const p = this.ptrs.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    const [x, y] = this.local(e);
    const dx = x - p.x;
    const dy = y - p.y;
    p.x = x;
    p.y = y;

    if (this.mode === 'pending') {
      if (Math.hypot(x - p.sx, y - p.sy) < TAP_SLOP) return;
      this.clearLongPress();
      const [wx, wy] = this.cam.toWorld(p.sx, p.sy);
      if (this.h.onDragStart(wx, wy)) {
        this.mode = 'drag';
        this.h.onDragMove(...this.cam.toWorld(x, y));
      } else {
        this.mode = 'pan';
        this.h.onRelease?.();
        this.pan(x - p.sx, y - p.sy);
      }
    } else if (this.mode === 'pan') {
      this.pan(dx, dy);
    } else if (this.mode === 'drag') {
      this.h.onDragMove(...this.cam.toWorld(x, y));
    } else if (this.mode === 'pinch' && this.ptrs.size >= 2) {
      const [a, b] = [...this.ptrs.values()];
      const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      this.cam.setZoom((this.pinch.z0 * d) / this.pinch.d0);
      // Keep the world point under the fingers' midpoint fixed (this also pans).
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      this.cam.x = this.pinch.wx - (mx - this.cam.w / 2) / this.cam.zoom;
      this.cam.y = this.pinch.wy - (my - this.cam.h / 2) / this.cam.zoom;
      this.h.onCameraChange?.();
    }
  };

  private pan(dx: number, dy: number) {
    this.cam.x -= dx / this.cam.zoom;
    this.cam.y -= dy / this.cam.zoom;
    this.h.onCameraChange?.();
  }

  private up = (e: PointerEvent) => {
    const p = this.ptrs.get(e.pointerId);
    if (!p) return;
    this.ptrs.delete(e.pointerId);
    this.clearLongPress();
    // Any release before the long-press fired (and without moving) is a tap, however slow.
    if (this.mode === 'pending') {
      this.h.onRelease?.();
      this.h.onTap(...this.cam.toWorld(p.sx, p.sy));
    } else if (this.mode === 'drag') {
      this.h.onDragEnd();
    } else {
      this.h.onRelease?.();
    }
    if (this.ptrs.size === 0) this.mode = 'none';
    else if (this.mode === 'pinch') this.mode = 'cooldown'; // ignore the remaining finger until all lift
  };

  private cancel = (e: PointerEvent) => {
    this.ptrs.delete(e.pointerId);
    this.clearLongPress();
    if (this.mode === 'drag') this.h.onDragEnd();
    this.h.onRelease?.();
    if (this.ptrs.size === 0) this.mode = 'none';
  };

  private wheel = (e: WheelEvent) => {
    e.preventDefault();
    const r = this.el.getBoundingClientRect();
    const sx = e.clientX - r.left;
    const sy = e.clientY - r.top;
    const [wx, wy] = this.cam.toWorld(sx, sy);
    this.cam.setZoom(this.cam.zoom * Math.exp(-e.deltaY * 0.0015));
    this.cam.x = wx - (sx - this.cam.w / 2) / this.cam.zoom;
    this.cam.y = wy - (sy - this.cam.h / 2) / this.cam.zoom;
    this.h.onCameraChange?.();
  };
}
