import { BALANCE, DX, DY, ENTITIES, ITEMS, RECIPES, RESOURCE_COLORS } from '../core/data';
import type { Dir, EntityType } from '../core/data';
import { Assembler, Belt, BurnerDrill, Entity, Furnace, Generator, Inserter, Lab, MiningDrill } from '../core/entities';
import type { Game } from '../core/game';
import { hash2 } from '../core/noise';

export const MIN_ZOOM = 12;
export const MAX_ZOOM = 96;

export class Camera {
  x = 0;
  y = 0;
  zoom = 36; // CSS pixels per tile
  w = 0;
  h = 0;

  toWorld(sx: number, sy: number): [number, number] {
    return [(sx - this.w / 2) / this.zoom + this.x, (sy - this.h / 2) / this.zoom + this.y];
  }

  toScreen(wx: number, wy: number): [number, number] {
    return [(wx - this.x) * this.zoom + this.w / 2, (wy - this.y) * this.zoom + this.h / 2];
  }

  setZoom(z: number) {
    this.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
  }
}

export interface Overlay {
  ghost: { type: EntityType; x: number; y: number; dir: Dir; ok: boolean } | null;
  selected: Entity | null;
  deleteMode: boolean;
  /** Show pole supply areas (while placing electric buildings). */
  showPower: boolean;
}

const STATUS_COLOR: Record<string, string> = {
  'no-fuel': '#ff4d4d',
  blocked: '#ffb020',
  depleted: '#888',
  'no-recipe': '#ffb020',
  'no-research': '#ffb020',
};
const POWER_WARN = new Set(['no-power', 'disconnected']);

export class Renderer {
  readonly camera = new Camera();
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;

  constructor(
    private canvas: HTMLCanvasElement,
    private game: () => Game,
  ) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.resize();
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    const r = this.canvas.getBoundingClientRect();
    this.camera.w = r.width;
    this.camera.h = r.height;
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
  }

  draw(overlay: Overlay) {
    const g = this.game();
    const { ctx, camera: cam } = this;
    const z = cam.zoom;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#2b261d';
    ctx.fillRect(0, 0, cam.w, cam.h);

    const [wx0, wy0] = cam.toWorld(0, 0);
    const [wx1, wy1] = cam.toWorld(cam.w, cam.h);
    const x0 = Math.floor(wx0) - 1;
    const y0 = Math.floor(wy0) - 1;
    const x1 = Math.ceil(wx1) + 1;
    const y1 = Math.ceil(wy1) + 1;

    // World transform: 1 unit = 1 tile.
    ctx.setTransform(this.dpr * z, 0, 0, this.dpr * z, this.dpr * (cam.w / 2 - cam.x * z), this.dpr * (cam.h / 2 - cam.y * z));

    this.drawGround(g, x0, y0, x1, y1);

    const visible: Entity[] = [];
    for (const e of g.entities.values()) {
      if (e.x + e.size >= x0 && e.x <= x1 && e.y + e.size >= y0 && e.y <= y1) visible.push(e);
    }
    if (overlay.showPower) this.drawCoverage(visible, overlay);
    for (const e of visible) if (e instanceof Belt) this.drawBelt(e, g.tick);
    for (const e of visible) if (e instanceof Belt) this.drawBeltItems(e);
    for (const e of visible) if (!(e instanceof Belt) && !(e instanceof Inserter) && e.type !== 'pole') this.drawMachine(e, g.tick);
    for (const e of visible) if (e instanceof Inserter) this.drawInserter(e);
    for (const e of visible) if (e.type === 'pole') this.drawPole(e);
    this.drawWires(g, x0, y0, x1, y1);

    if (g.manual) {
      ctx.strokeStyle = '#ffd24d';
      ctx.lineWidth = 0.08;
      ctx.strokeRect(g.manual.x + 0.04, g.manual.y + 0.04, 0.92, 0.92);
      ctx.fillStyle = '#ffd24d';
      ctx.fillRect(g.manual.x + 0.1, g.manual.y + 0.82, 0.8 * g.manual.progress, 0.1);
    }

    if (overlay.selected && g.entities.has(overlay.selected.id)) {
      const e = overlay.selected;
      ctx.strokeStyle = '#4dd2ff';
      ctx.lineWidth = 0.08;
      ctx.strokeRect(e.x + 0.02, e.y + 0.02, e.size - 0.04, e.size - 0.04);
      if (e instanceof MiningDrill) {
        const [ox, oy] = e.outputTile();
        ctx.strokeStyle = 'rgba(77,210,255,0.6)';
        ctx.setLineDash([0.15, 0.1]);
        ctx.strokeRect(ox + 0.1, oy + 0.1, 0.8, 0.8);
        if (e.area > e.size) {
          const [ax, ay] = e.areaOrigin();
          ctx.strokeStyle = 'rgba(255,210,77,0.5)';
          ctx.strokeRect(ax + 0.05, ay + 0.05, e.area - 0.1, e.area - 0.1);
        }
        ctx.setLineDash([]);
      }
      if (e.type === 'pole') this.drawSupplyArea(e.x, e.y, 'rgba(77,210,255,0.18)');
    }

    if (overlay.ghost) this.drawGhost(overlay.ghost);
  }

  // ---------------------------------------------------------------- power

  private drawSupplyArea(px: number, py: number, color: string) {
    const r = BALANCE.poleSupply;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(px - r, py - r, 2 * r + 1, 2 * r + 1);
  }

  private drawCoverage(visible: Entity[], overlay: Overlay) {
    for (const e of visible) if (e.type === 'pole') this.drawSupplyArea(e.x, e.y, 'rgba(77,210,255,0.12)');
    const gh = overlay.ghost;
    if (gh?.type === 'pole') {
      this.drawSupplyArea(gh.x, gh.y, 'rgba(77,210,255,0.22)');
      this.ctx.strokeStyle = 'rgba(77,210,255,0.35)';
      this.ctx.lineWidth = 0.04;
      this.ctx.beginPath();
      this.ctx.arc(gh.x + 0.5, gh.y + 0.5, BALANCE.poleReach, 0, Math.PI * 2);
      this.ctx.stroke();
    }
  }

  private drawPole(e: Entity) {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fillRect(e.x + 0.42, e.y + 0.45, 0.24, 0.45);
    ctx.fillStyle = '#7a5a34';
    ctx.fillRect(e.x + 0.4, e.y + 0.2, 0.2, 0.7);
    ctx.fillStyle = '#5a4026';
    ctx.fillRect(e.x + 0.18, e.y + 0.18, 0.64, 0.12);
    const powered = e.net && e.net.capacity > 0;
    ctx.fillStyle = powered ? '#ffd24d' : '#777';
    ctx.fillRect(e.x + 0.2, e.y + 0.14, 0.1, 0.06);
    ctx.fillRect(e.x + 0.7, e.y + 0.14, 0.1, 0.06);
  }

  private drawWires(g: Game, x0: number, y0: number, x1: number, y1: number) {
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(40,30,20,0.85)';
    ctx.lineWidth = 0.04;
    ctx.beginPath();
    for (const [a, b] of g.power.wires) {
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      if (maxX < x0 || minX > x1 || maxY < y0 || minY > y1) continue;
      const ax = a.x + 0.5;
      const ay = a.y + 0.2;
      const bx = b.x + 0.5;
      const by = b.y + 0.2;
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 + 0.6, bx, by);
    }
    ctx.stroke();
  }

  private bolt(cx: number, cy: number, color: string) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 0.03;
    ctx.beginPath();
    ctx.moveTo(cx + 0.06, cy - 0.22);
    ctx.lineTo(cx - 0.12, cy + 0.03);
    ctx.lineTo(cx, cy + 0.03);
    ctx.lineTo(cx - 0.06, cy + 0.22);
    ctx.lineTo(cx + 0.12, cy - 0.04);
    ctx.lineTo(cx, cy - 0.04);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // ---------------------------------------------------------------- ground

  private drawGround(g: Game, x0: number, y0: number, x1: number, y1: number) {
    const ctx = this.ctx;
    const w = g.world;
    const detail = this.camera.zoom >= 20;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const h = hash2(x, y, 7);
        const code = w.resourceCode(x, y);
        if (code) {
          ctx.fillStyle = RESOURCE_COLORS[code];
          ctx.fillRect(x, y, 1.02, 1.02);
          if (detail) {
            const amount = w.resourceAmount(x, y);
            const dots = amount > 600 ? 3 : amount > 200 ? 2 : 1;
            ctx.fillStyle = code === 3 ? '#3a3a40' : 'rgba(255,255,255,0.22)';
            for (let i = 0; i < dots; i++) {
              const px = x + 0.2 + 0.6 * hash2(x, y, 11 + i);
              const py = y + 0.2 + 0.6 * hash2(x, y, 23 + i);
              ctx.beginPath();
              ctx.arc(px, py, 0.1 + 0.06 * hash2(x, y, 31 + i), 0, Math.PI * 2);
              ctx.fill();
            }
          }
        } else if (h > 0.55) {
          ctx.fillStyle = h > 0.85 ? '#332c21' : '#2f291f';
          ctx.fillRect(x, y, 1.02, 1.02);
        }
      }
    }
    if (this.camera.zoom >= 28) {
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.lineWidth = 0.03;
      ctx.beginPath();
      for (let x = x0; x <= x1; x++) {
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y1);
      }
      for (let y = y0; y <= y1; y++) {
        ctx.moveTo(x0, y);
        ctx.lineTo(x1, y);
      }
      ctx.stroke();
    }
  }

  // ---------------------------------------------------------------- belts

  private drawBelt(b: Belt, tick: number) {
    const ctx = this.ctx;
    ctx.fillStyle = '#3a3a3e';
    ctx.fillRect(b.x + 0.05, b.y + 0.05, 0.9, 0.9);
    ctx.save();
    ctx.translate(b.x + 0.5, b.y + 0.5);
    ctx.rotate((b.dir * Math.PI) / 2);
    // Local frame: belt moves toward -y.
    ctx.fillStyle = '#d4ad2e';
    ctx.fillRect(-0.45, -0.5, 0.08, 1);
    ctx.fillRect(0.37, -0.5, 0.08, 1);
    const offset = ((tick * 1.875) / 60) % 0.5;
    ctx.strokeStyle = 'rgba(230,193,58,0.55)';
    ctx.lineWidth = 0.06;
    ctx.beginPath();
    for (let k = -1; k < 2; k++) {
      const cy = 0.25 - k * 0.5 - offset;
      if (cy < -0.45 || cy > 0.45) continue;
      ctx.moveTo(-0.22, cy + 0.12);
      ctx.lineTo(0, cy - 0.05);
      ctx.lineTo(0.22, cy + 0.12);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawBeltItems(b: Belt) {
    for (const it of b.items) {
      const px = b.x + 0.5 + DX[b.dir] * (it.pos - 0.5);
      const py = b.y + 0.5 + DY[b.dir] * (it.pos - 0.5);
      this.drawItem(it.item, px, py, 0.17);
    }
  }

  drawItem(id: string, cx: number, cy: number, r: number) {
    const ctx = this.ctx;
    const def = ITEMS[id];
    ctx.fillStyle = def?.color ?? '#f0f';
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 0.03;
    ctx.beginPath();
    if (!def || def.shape === 'ore') {
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    } else if (def.shape === 'plate') {
      ctx.rect(cx - r, cy - r * 0.75, r * 2, r * 1.5);
    } else {
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
  }

  // ---------------------------------------------------------------- inserters

  private drawInserter(e: Inserter) {
    const ctx = this.ctx;
    const cx = e.x + 0.5;
    const cy = e.y + 0.5;
    ctx.fillStyle = '#4a4a4f';
    ctx.fillRect(e.x + 0.25, e.y + 0.25, 0.5, 0.5);
    const p = e.armProgress();
    // Arm swings from back (-0.7) to front (+0.7) through a half circle.
    const angle = Math.PI * p;
    const back = (e.dir + 2) % 4;
    const bx = DX[back];
    const by = DY[back];
    const len = 0.7;
    const ex = cx + (bx * Math.cos(angle) + -by * Math.sin(angle)) * len;
    const ey = cy + (by * Math.cos(angle) + bx * Math.sin(angle)) * len;
    ctx.strokeStyle = e.type === 'fast-inserter' ? '#3a8ee0' : '#e0a030';
    ctx.lineWidth = 0.12;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.fillStyle = '#222';
    ctx.beginPath();
    ctx.arc(cx, cy, 0.12, 0, Math.PI * 2);
    ctx.fill();
    if (e.held) this.drawItem(e.held, ex, ey, 0.14);
    // Direction marker
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.beginPath();
    ctx.arc(cx + DX[e.dir] * 0.3, cy + DY[e.dir] * 0.3, 0.05, 0, Math.PI * 2);
    ctx.fill();
    if (POWER_WARN.has(e.status)) this.bolt(e.x + 0.78, e.y + 0.24, '#ffd24d');
  }

  // ---------------------------------------------------------------- machines

  private drawMachine(e: Entity, tick: number) {
    const ctx = this.ctx;
    const s = e.size;
    const working = e.status === 'working';
    switch (e.type) {
      case 'chest':
      case 'steel-chest': {
        const steel = e.type === 'steel-chest';
        ctx.fillStyle = steel ? '#55606b' : '#7d8288';
        ctx.fillRect(e.x + 0.1, e.y + 0.12, 0.8, 0.76);
        ctx.fillStyle = steel ? '#3a434c' : '#5c6066';
        ctx.fillRect(e.x + 0.1, e.y + 0.42, 0.8, 0.1);
        ctx.fillStyle = steel ? '#e0c060' : '#c9cdd2';
        ctx.fillRect(e.x + 0.45, e.y + 0.4, 0.1, 0.14);
        break;
      }
      case 'burner-drill':
      case 'electric-drill': {
        const d = e as MiningDrill;
        const electric = e.type === 'electric-drill';
        if (electric) this.box(e.x, e.y, s, '#2f5878', '#4a7ea6');
        else this.box(e.x, e.y, s, '#6b5a34', '#8f7a45');
        ctx.save();
        ctx.translate(e.x + s / 2, e.y + s / 2);
        ctx.rotate(working ? tick * (electric ? 0.25 : 0.15) : 0);
        ctx.strokeStyle = '#1e1a14';
        ctx.lineWidth = 0.14;
        ctx.beginPath();
        for (let k = 0; k < 3; k++) {
          const a = (k * Math.PI * 2) / 3;
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * s * 0.25, Math.sin(a) * s * 0.25);
        }
        ctx.stroke();
        ctx.restore();
        const [ox, oy] = d.outputTile();
        this.arrow(ox + 0.5 - DX[d.dir] * 0.55, oy + 0.5 - DY[d.dir] * 0.55, d.dir, '#ffd24d');
        if (d instanceof BurnerDrill && d.burner.energy > 0 && working) this.flame(e.x + 0.35, e.y + 1.6, tick);
        break;
      }
      case 'furnace': {
        const f = e as Furnace;
        this.box(e.x, e.y, s, '#6e5f4d', '#8a7862');
        ctx.fillStyle = working ? `rgba(255,${120 + 40 * Math.sin(tick * 0.2)},30,0.95)` : '#2a241d';
        ctx.fillRect(e.x + 0.6, e.y + 0.9, 0.8, 0.6);
        if (f.output.item) this.drawItem(f.output.item, e.x + 1, e.y + 0.5, 0.18);
        break;
      }
      case 'assembler':
      case 'assembler-2': {
        const a = e as Assembler;
        if (e.type === 'assembler-2') this.box(e.x, e.y, s, '#3d6e6a', '#56968f');
        else this.box(e.x, e.y, s, '#4a5f7c', '#6683a8');
        ctx.fillStyle = '#2c3a4d';
        ctx.fillRect(e.x + 0.6, e.y + 0.6, 1.8, 1.8);
        if (a.recipe) {
          const outId = Object.keys(RECIPES[a.recipe].out)[0];
          this.drawItem(outId, e.x + 1.5, e.y + 1.4, 0.45);
          ctx.fillStyle = '#4dd2ff';
          ctx.fillRect(e.x + 0.7, e.y + 2.15, 1.6 * a.progress, 0.12);
        }
        if (working) this.spinner(e.x + 2.5, e.y + 0.5, tick, '#a9c3e6');
        break;
      }
      case 'generator': {
        const gen = e as Generator;
        this.box(e.x, e.y, s, '#5a3d2a', '#7d5a3e');
        ctx.fillStyle = '#2b1f17';
        ctx.beginPath();
        ctx.arc(e.x + 1.5, e.y + 1.5, 0.9, 0, Math.PI * 2);
        ctx.fill();
        ctx.save();
        ctx.translate(e.x + 1.5, e.y + 1.5);
        ctx.rotate(gen.output > 0 ? tick * 0.3 : 0);
        ctx.fillStyle = '#c9a36a';
        for (let k = 0; k < 6; k++) {
          ctx.rotate(Math.PI / 3);
          ctx.fillRect(-0.07, 0.1, 0.14, 0.65);
        }
        ctx.restore();
        if (gen.output > 0) {
          ctx.fillStyle = 'rgba(200,200,200,0.35)';
          const p = (tick % 60) / 60;
          ctx.beginPath();
          ctx.arc(e.x + 2.6, e.y + 0.4 - p * 0.5, 0.15 + p * 0.25, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'lab': {
        const lab = e as Lab;
        this.box(e.x, e.y, s, '#2e5d80', '#4b88b4');
        const glow = working ? 0.6 + 0.4 * Math.sin(tick * 0.1) : 0.2;
        ctx.fillStyle = `rgba(140,220,255,${glow})`;
        ctx.beginPath();
        ctx.arc(e.x + 1.5, e.y + 1.5, 0.75, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1e3a52';
        ctx.beginPath();
        ctx.moveTo(e.x + 1.35, e.y + 0.95);
        ctx.lineTo(e.x + 1.65, e.y + 0.95);
        ctx.lineTo(e.x + 1.65, e.y + 1.3);
        ctx.lineTo(e.x + 1.95, e.y + 1.95);
        ctx.lineTo(e.x + 1.05, e.y + 1.95);
        ctx.lineTo(e.x + 1.35, e.y + 1.3);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#4dd2ff';
        ctx.fillRect(e.x + 0.6, e.y + 2.45, 1.8 * lab.progress, 0.12);
        break;
      }
      default:
        break;
    }
    const pulse = 0.5 + 0.5 * ((Math.sin(tick * 0.12) + 1) / 2);
    if (POWER_WARN.has(e.status)) {
      ctx.globalAlpha = pulse;
      this.bolt(e.x + s - 0.25, e.y + 0.28, e.status === 'disconnected' ? '#ff8a3d' : '#ffd24d');
      ctx.globalAlpha = 1;
      return;
    }
    const warn = STATUS_COLOR[e.status];
    if (warn && e.type !== 'chest' && e.type !== 'steel-chest') {
      ctx.globalAlpha = pulse;
      ctx.fillStyle = warn;
      ctx.beginPath();
      ctx.arc(e.x + s - 0.25, e.y + 0.25, 0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#000';
      ctx.fillRect(e.x + s - 0.27, e.y + 0.14, 0.04, 0.14);
      ctx.fillRect(e.x + s - 0.27, e.y + 0.31, 0.04, 0.04);
      ctx.globalAlpha = 1;
    }
  }

  private spinner(cx: number, cy: number, tick: number, color: string) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tick * 0.08);
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.08;
    ctx.strokeRect(-0.2, -0.2, 0.4, 0.4);
    ctx.restore();
  }

  private box(x: number, y: number, s: number, dark: string, light: string) {
    const ctx = this.ctx;
    ctx.fillStyle = dark;
    ctx.fillRect(x + 0.06, y + 0.06, s - 0.12, s - 0.12);
    ctx.fillStyle = light;
    ctx.fillRect(x + 0.14, y + 0.14, s - 0.28, s - 0.28);
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 0.05;
    ctx.strokeRect(x + 0.06, y + 0.06, s - 0.12, s - 0.12);
  }

  private arrow(cx: number, cy: number, dir: Dir, color: string) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((dir * Math.PI) / 2);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -0.18);
    ctx.lineTo(0.16, 0.06);
    ctx.lineTo(-0.16, 0.06);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private flame(x: number, y: number, tick: number) {
    const ctx = this.ctx;
    const f = 0.12 + 0.04 * Math.sin(tick * 0.4);
    ctx.fillStyle = '#ff8a1f';
    ctx.beginPath();
    ctx.arc(x, y, f, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawGhost(gh: NonNullable<Overlay['ghost']>) {
    const ctx = this.ctx;
    const s = ENTITIES[gh.type].size;
    ctx.fillStyle = gh.ok ? 'rgba(77,210,255,0.28)' : 'rgba(255,77,77,0.3)';
    ctx.fillRect(gh.x, gh.y, s, s);
    ctx.strokeStyle = gh.ok ? '#4dd2ff' : '#ff4d4d';
    ctx.lineWidth = 0.06;
    ctx.strokeRect(gh.x + 0.03, gh.y + 0.03, s - 0.06, s - 0.06);
    if (ENTITIES[gh.type].rotatable) this.arrow(gh.x + s / 2, gh.y + s / 2, gh.dir, gh.ok ? '#4dd2ff' : '#ff4d4d');
  }
}
