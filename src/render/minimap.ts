import { ENTITIES, RESOURCE_COLORS } from '../core/data';
import type { EntityType } from '../core/data';
import type { Game } from '../core/game';
import { Terrain } from '../core/world';
import type { Camera } from './renderer';

/** Tiles shown across the minimap (1 tile = 1 pixel). */
const SPAN = 160;

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const GROUND: [number, number, number] = [43, 38, 29];
const RESOURCE_RGB = RESOURCE_COLORS.map((c) => (c ? hexToRgb(c) : GROUND));
const OIL_RGB: [number, number, number] = [150, 90, 200];
const TERRAIN_RGB: Record<number, [number, number, number]> = {
  [Terrain.Water]: [36, 80, 120],
  [Terrain.Tree]: [42, 78, 38],
  [Terrain.Rock]: [110, 106, 100],
  [Terrain.HugeRock]: [110, 106, 100],
};

function entityColor(type: EntityType): [number, number, number] {
  const def = ENTITIES[type];
  if (type.includes('belt') || type.includes('underground') || type === 'splitter') return [230, 190, 60];
  if (type.includes('inserter')) return [220, 140, 50];
  if (def.power === 'pole') return [120, 200, 255];
  if (type === 'solar-panel') return [70, 110, 200];
  if (type.includes('chest')) return [150, 150, 160];
  return [170, 175, 190];
}

/** Small overview map around the camera; tap to jump there. */
export class Minimap {
  private ctx: CanvasRenderingContext2D;
  private image: ImageData;
  private cx = 0;
  private cy = 0;

  constructor(
    canvas: HTMLCanvasElement,
    private game: () => Game,
    private cam: Camera,
  ) {
    canvas.width = SPAN;
    canvas.height = SPAN;
    this.ctx = canvas.getContext('2d')!;
    this.image = this.ctx.createImageData(SPAN, SPAN);
    canvas.addEventListener('pointerup', (e) => {
      const r = canvas.getBoundingClientRect();
      this.cam.x = this.cx - SPAN / 2 + ((e.clientX - r.left) / r.width) * SPAN;
      this.cam.y = this.cy - SPAN / 2 + ((e.clientY - r.top) / r.height) * SPAN;
    });
  }

  draw() {
    const g = this.game();
    const w = g.world;
    this.cx = Math.round(this.cam.x);
    this.cy = Math.round(this.cam.y);
    const x0 = this.cx - SPAN / 2;
    const y0 = this.cy - SPAN / 2;
    const d = this.image.data;
    const set = (px: number, py: number, [r, gg, b]: [number, number, number]) => {
      if (px < 0 || py < 0 || px >= SPAN || py >= SPAN) return;
      const i = (py * SPAN + px) * 4;
      d[i] = r;
      d[i + 1] = gg;
      d[i + 2] = b;
      d[i + 3] = 255;
    };
    for (let py = 0; py < SPAN; py++) {
      for (let px = 0; px < SPAN; px++) {
        const ter = w.terrain(x0 + px, y0 + py);
        if (ter !== Terrain.Land) {
          set(px, py, TERRAIN_RGB[ter]);
          continue;
        }
        const code = w.resourceCode(x0 + px, y0 + py);
        set(px, py, code === 5 ? OIL_RGB : RESOURCE_RGB[code]);
      }
    }
    for (const e of g.entities.values()) {
      if (e.x + e.size < x0 || e.y + e.size < y0 || e.x > x0 + SPAN || e.y > y0 + SPAN) continue;
      const c = entityColor(e.type);
      for (let dy = 0; dy < e.size; dy++) for (let dx = 0; dx < e.size; dx++) set(e.x + dx - x0, e.y + dy - y0, c);
    }
    this.ctx.putImageData(this.image, 0, 0);
    // Camera viewport
    const vw = this.cam.w / this.cam.zoom;
    const vh = this.cam.h / this.cam.zoom;
    this.ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    this.ctx.lineWidth = 1;
    this.ctx.strokeRect(this.cam.x - vw / 2 - x0, this.cam.y - vh / 2 - y0, vw, vh);
  }
}
