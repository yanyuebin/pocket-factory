import { ENTITIES, RESOURCE_COLORS } from '../core/data';
import type { EntityType } from '../core/data';
import type { Game } from '../core/game';
import { chunkKey, chunkOf, Terrain } from '../core/world';
import type { World } from '../core/world';
import type { Camera } from './renderer';

/** Tiles shown across the minimap (1 tile = 1 pixel). */
const SPAN = 160;

export type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const GROUND: Rgb = [43, 38, 29];
const RESOURCE_RGB = RESOURCE_COLORS.map((c) => (c ? hexToRgb(c) : GROUND));
const OIL_RGB: Rgb = [150, 90, 200];
export const FOG_RGB: Rgb = [12, 11, 9];
const TERRAIN_RGB: Record<number, Rgb> = {
  [Terrain.Water]: [36, 80, 120],
  [Terrain.Tree]: [42, 78, 38],
  [Terrain.Rock]: [110, 106, 100],
  [Terrain.HugeRock]: [110, 106, 100],
  [Terrain.Cliff]: [88, 62, 40],
};

/** Map colour of a (charted) tile. */
export function tileRgb(w: World, x: number, y: number): Rgb {
  const ter = w.terrain(x, y);
  if (ter !== Terrain.Land) return TERRAIN_RGB[ter];
  const code = w.resourceCode(x, y);
  return code === 5 ? OIL_RGB : RESOURCE_RGB[code];
}

export function entityColor(type: EntityType): Rgb {
  const def = ENTITIES[type];
  if (type.includes('belt') || type.includes('underground') || type === 'splitter') return [230, 190, 60];
  if (type.includes('inserter')) return [220, 140, 50];
  if (def.power === 'pole') return [120, 200, 255];
  if (type === 'solar-panel') return [70, 110, 200];
  if (type === 'radar') return [120, 220, 140];
  if (type === 'rail' || type === 'train-stop') return [150, 130, 110];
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
      let lastCx = NaN;
      let charted = false;
      for (let px = 0; px < SPAN; px++) {
        const cx = chunkOf(x0 + px);
        if (cx !== lastCx) {
          lastCx = cx;
          charted = g.charted.has(chunkKey(cx, chunkOf(y0 + py)));
        }
        set(px, py, charted ? tileRgb(w, x0 + px, y0 + py) : FOG_RGB);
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
