import { RADAR } from '../core/data';
import type { Game } from '../core/game';
import { CHUNK, chunkKey, chunkOf } from '../core/world';
import { entityColor, tileRgb } from './minimap';
import type { Camera } from './renderer';

const MIN_SCALE = 0.5;
const MAX_SCALE = 8;

/**
 * Full-screen map of everything charted (fog elsewhere). Drag to pan, pinch / wheel to zoom,
 * tap to jump the camera there.
 */
export class BigMap {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  /** CSS pixels per tile. */
  private scale = 2;
  private cx = 0;
  private cy = 0;
  private chunks = new Map<string, HTMLCanvasElement>();
  private pointers = new Map<number, { x: number; y: number }>();
  private dragged = false;
  private pinch: { dist: number; scale: number } | null = null;

  constructor(
    root: HTMLElement,
    private game: () => Game,
    private cam: Camera,
    private actions: { toggleMinimap(): boolean; minimapOn(): boolean },
  ) {
    this.el = document.createElement('div');
    this.el.className = 'bigmap';
    this.el.hidden = true;
    this.el.innerHTML = `<div class="bigmap-head"><b>🗺 地图</b><span class="dim">拖动平移 · 双指缩放 · 点击跳转</span><span class="sp"></span>
      <button data-map="spawn">出生点</button><button data-map="mini"></button><button class="round" data-map="close" aria-label="关闭">✕</button></div>
      <canvas></canvas>`;
    root.appendChild(this.el);
    this.canvas = this.el.querySelector('canvas')!;
    this.ctx = this.canvas.getContext('2d')!;
    this.el.querySelector('.bigmap-head')!.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-map]')?.dataset.map;
      if (act === 'close') this.close();
      else if (act === 'spawn') {
        this.cx = 0;
        this.cy = 0;
        this.draw();
      } else if (act === 'mini') {
        this.actions.toggleMinimap();
        this.updateButtons();
      }
    });
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture?.(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 1) this.dragged = false;
      if (this.pointers.size === 2) this.pinch = { dist: this.pinchDist(), scale: this.scale };
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.pointers.size === 2 && this.pinch) {
        this.scale = clamp((this.pinch.scale * this.pinchDist()) / this.pinch.dist);
        this.dragged = true;
      } else if (this.pointers.size === 1) {
        if (Math.abs(dx) + Math.abs(dy) > 0) this.dragged ||= Math.hypot(dx, dy) > 3;
        this.cx -= dx / this.scale;
        this.cy -= dy / this.scale;
      }
      this.draw();
    });
    const up = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId)) return;
      if (this.pointers.size < 2) this.pinch = null;
      if (this.pointers.size === 0 && !this.dragged && e.type === 'pointerup') {
        const [tx, ty] = this.toTile(e.clientX, e.clientY);
        this.cam.x = tx;
        this.cam.y = ty;
        this.close();
      }
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const [tx, ty] = this.toTile(e.clientX, e.clientY);
        this.scale = clamp(this.scale * (e.deltaY < 0 ? 1.2 : 1 / 1.2));
        // Keep the tile under the cursor in place.
        const [nx, ny] = this.toTile(e.clientX, e.clientY);
        this.cx += tx - nx;
        this.cy += ty - ny;
        this.draw();
      },
      { passive: false },
    );
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  open() {
    this.cx = this.cam.x;
    this.cy = this.cam.y;
    this.chunks.clear();
    this.el.hidden = false;
    this.updateButtons();
    this.draw();
  }

  close() {
    this.el.hidden = true;
    this.pointers.clear();
  }

  private updateButtons() {
    this.el.querySelector<HTMLElement>('[data-map="mini"]')!.textContent = this.actions.minimapOn() ? '小地图：开' : '小地图：关';
  }

  private pinchDist(): number {
    const [a, b] = [...this.pointers.values()];
    return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  }

  private toTile(clientX: number, clientY: number): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [this.cx + (clientX - r.left - r.width / 2) / this.scale, this.cy + (clientY - r.top - r.height / 2) / this.scale];
  }

  /** 1 px per tile bitmap of a charted chunk (cached while the map is open). */
  private chunkImage(cx: number, cy: number): HTMLCanvasElement {
    const key = chunkKey(cx, cy);
    let c = this.chunks.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = CHUNK;
    c.height = CHUNK;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(CHUNK, CHUNK);
    const w = this.game().world;
    for (let y = 0; y < CHUNK; y++) {
      for (let x = 0; x < CHUNK; x++) {
        const [r, g, b] = tileRgb(w, cx * CHUNK + x, cy * CHUNK + y);
        const i = (y * CHUNK + x) * 4;
        img.data[i] = r;
        img.data[i + 1] = g;
        img.data[i + 2] = b;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    this.chunks.set(key, c);
    return c;
  }

  draw() {
    if (!this.isOpen) return;
    const g = this.game();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = this.canvas.clientWidth;
    const ch = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(cw * dpr) || this.canvas.height !== Math.round(ch * dpr)) {
      this.canvas.width = Math.round(cw * dpr);
      this.canvas.height = Math.round(ch * dpr);
    }
    const ctx = this.ctx;
    const s = this.scale;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0c0b09';
    ctx.fillRect(0, 0, cw, ch);
    ctx.imageSmoothingEnabled = false;
    // World → screen: sx = (x - cx) * s + cw / 2
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (cw / 2 - this.cx * s), dpr * (ch / 2 - this.cy * s));
    const x0 = this.cx - cw / 2 / s;
    const y0 = this.cy - ch / 2 / s;
    const x1 = this.cx + cw / 2 / s;
    const y1 = this.cy + ch / 2 / s;
    for (let cy = chunkOf(Math.floor(y0)); cy <= chunkOf(Math.ceil(y1)); cy++) {
      for (let cx = chunkOf(Math.floor(x0)); cx <= chunkOf(Math.ceil(x1)); cx++) {
        if (!g.charted.has(chunkKey(cx, cy))) continue;
        ctx.drawImage(this.chunkImage(cx, cy), cx * CHUNK, cy * CHUNK);
      }
    }
    for (const e of g.entities.values()) {
      if (e.x + e.size < x0 || e.y + e.size < y0 || e.x > x1 || e.y > y1) continue;
      const [r, gg, b] = entityColor(e.type);
      ctx.fillStyle = `rgb(${r},${gg},${b})`;
      ctx.fillRect(e.x, e.y, e.size, e.size);
      if (e.type === 'radar') {
        // Area the radar keeps charted.
        const rc = RADAR.nearby;
        const rx = (chunkOf(e.x + 1) - rc) * CHUNK;
        const ry = (chunkOf(e.y + 1) - rc) * CHUNK;
        ctx.strokeStyle = 'rgba(120,220,140,0.6)';
        ctx.lineWidth = 1.5 / s;
        ctx.strokeRect(rx, ry, (2 * rc + 1) * CHUNK, (2 * rc + 1) * CHUNK);
      }
    }
    // Spawn marker and the main camera's view.
    ctx.fillStyle = '#ffd24d';
    ctx.beginPath();
    ctx.arc(0, 0, 3 / s, 0, Math.PI * 2);
    ctx.fill();
    const vw = this.cam.w / this.cam.zoom;
    const vh = this.cam.h / this.cam.zoom;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1.5 / s;
    ctx.strokeRect(this.cam.x - vw / 2, this.cam.y - vh / 2, vw, vh);
  }
}

function clamp(s: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
}
