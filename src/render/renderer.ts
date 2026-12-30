import { ACCUMULATOR, BALANCE, BEACON, BELT_TIERS, DX, DY, ENTITIES, ITEMS, NUCLEAR, OIL_CODE, POLE_SPECS, RECIPES, RESOURCE_COLORS, ROBOPORT, URANIUM_CODE } from '../core/data';
import type { Dir, EntityType } from '../core/data';
import type { Blueprint } from '../core/blueprint';
import {
  Accumulator,
  Assembler,
  Beacon,
  Belt,
  Boiler,
  BurnerDrill,
  ConstantCombinator,
  Entity,
  Furnace,
  Generator,
  HeatEntity,
  HeatExchanger,
  Inserter,
  Lab,
  MiningDrill,
  NuclearReactor,
  OffshorePump,
  Rail,
  Roboport,
  RocketSilo,
  SmallLamp,
  SolarPanel,
  Splitter,
  SteamEngine,
  TrainStop,
  Underground,
} from '../core/entities';
import type { Game } from '../core/game';
import type { Train } from '../core/trains';
import { hash2 } from '../core/noise';
import { chunkKey, chunkOf, Terrain } from '../core/world';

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
  /** Blueprint being positioned for pasting (top-left in tiles). */
  bpPreview: { bp: Blueprint; x: number; y: number } | null;
  /** Rectangle being dragged out to create a blueprint, deconstruct or upgrade an area. */
  selectRect: { x0: number; y0: number; x1: number; y1: number; mode: 'copy' | 'decon' | 'upgrade' } | null;
  /** Train whose panel is open (outlined). */
  train: Train | null;
  /** Building a circuit wire is being drawn from. */
  wireFrom: Entity | null;
}

const STATUS_COLOR: Record<string, string> = {
  'no-fuel': '#ff4d4d',
  blocked: '#ffb020',
  depleted: '#888',
  'no-recipe': '#ffb020',
  'no-research': '#ffb020',
  'no-water': '#4da3ff',
  cold: '#4da3ff',
};
const POWER_WARN = new Set(['no-power', 'disconnected']);
const isPole = (e: Entity) => ENTITIES[e.type].power === 'pole';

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
    this.drawRails(visible.filter((e): e is Rail => e instanceof Rail));
    const belts = visible.filter((e): e is Belt => e instanceof Belt);
    this.drawBelts(belts, g.tick);
    for (const e of visible) if (e instanceof Splitter) this.drawSplitter(e, g.tick);
    for (const e of visible) if (e instanceof Underground) this.drawUnderground(e, g, g.tick);
    this.drawBeltItems(belts);
    for (const e of visible) if (!(e instanceof Belt) && !(e instanceof Inserter) && !(e instanceof Splitter) && !(e instanceof Underground) && !(e instanceof Rail) && !isPole(e)) this.drawMachine(e, g.tick);
    this.drawTrains(g, x0, y0, x1, y1, overlay.train);
    for (const e of visible) if (e instanceof Inserter) this.drawInserter(e);
    for (const e of visible) if (isPole(e)) this.drawPole(e);
    this.drawWires(g, x0, y0, x1, y1);
    this.drawCircuitWires(g, x0, y0, x1, y1, overlay.wireFrom);
    this.drawRobots(g, x0, y0, x1, y1);
    this.drawNight(g, visible);
    this.drawGhosts(g, x0, y0, x1, y1);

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
      if (isPole(e)) this.drawSupplyArea(e.type, e.x, e.y, 'rgba(77,210,255,0.18)');
      if (e instanceof Beacon) this.drawBeaconArea(e.x, e.y, 0.14);
      if (e instanceof Roboport) this.drawRoboportArea(e.x, e.y);
      if (e instanceof Underground) {
        const p = e.partnerEntity(g);
        if (p) {
          ctx.strokeStyle = 'rgba(77,210,255,0.8)';
          ctx.setLineDash([0.15, 0.1]);
          ctx.strokeRect(p.x + 0.04, p.y + 0.04, 0.92, 0.92);
          ctx.beginPath();
          ctx.moveTo(e.x + 0.5, e.y + 0.5);
          ctx.lineTo(p.x + 0.5, p.y + 0.5);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }

    if (overlay.ghost) this.drawGhost(overlay.ghost);
    if (overlay.bpPreview) this.drawBlueprintPreview(g, overlay.bpPreview);
    if (overlay.selectRect) this.drawSelectRect(overlay.selectRect);
  }

  // ---------------------------------------------------------------- power

  private drawSupplyArea(type: EntityType, px: number, py: number, color: string) {
    const r = POLE_SPECS[type]?.supply ?? 2;
    const s = ENTITIES[type].size;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(px - r, py - r, 2 * r + s, 2 * r + s);
  }

  private drawCoverage(visible: Entity[], overlay: Overlay) {
    for (const e of visible) if (isPole(e)) this.drawSupplyArea(e.type, e.x, e.y, 'rgba(77,210,255,0.12)');
    const gh = overlay.ghost;
    if (gh?.type === 'beacon') this.drawBeaconArea(gh.x, gh.y, 0.2);
    if (gh?.type === 'roboport') this.drawRoboportArea(gh.x, gh.y);
    if (gh && POLE_SPECS[gh.type]) {
      const s = ENTITIES[gh.type].size;
      this.drawSupplyArea(gh.type, gh.x, gh.y, 'rgba(77,210,255,0.22)');
      this.ctx.strokeStyle = 'rgba(77,210,255,0.35)';
      this.ctx.lineWidth = 0.04;
      this.ctx.beginPath();
      this.ctx.arc(gh.x + s / 2, gh.y + s / 2, POLE_SPECS[gh.type].reach, 0, Math.PI * 2);
      this.ctx.stroke();
    }
  }

  /**
   * Rails, batched: ballast, sleepers and two steel rails per connection. Two perpendicular links form
   * a curve; three or four make a junction. Train stops get a platform and their name.
   */
  private drawRails(rails: Rail[]) {
    if (!rails.length) return;
    const ctx = this.ctx;
    const ballast = new Path2D();
    const sleepers = new Path2D();
    const steel = new Path2D();
    const G = 0.22; // half gauge
    for (const r of rails) {
      ballast.rect(r.x + 0.08, r.y + 0.08, 0.84, 0.84);
      const cx = r.x + 0.5;
      const cy = r.y + 0.5;
      const dirs = [0, 1, 2, 3].filter((d) => r.linked(d));
      if (dirs.length === 2 && (dirs[0] + dirs[1]) % 2 === 1) {
        // Curve around the tile corner shared by both directions.
        const [a, b] = dirs;
        const kx = cx + (DX[a] + DX[b]) * 0.5;
        const ky = cy + (DY[a] + DY[b]) * 0.5;
        const a0 = Math.atan2(cy + DY[a] * 0.5 - ky, cx + DX[a] * 0.5 - kx);
        let a1 = Math.atan2(cy + DY[b] * 0.5 - ky, cx + DX[b] * 0.5 - kx);
        let delta = a1 - a0;
        while (delta > Math.PI) delta -= 2 * Math.PI;
        while (delta < -Math.PI) delta += 2 * Math.PI;
        a1 = a0 + delta;
        for (const rad of [0.5 - G, 0.5 + G]) {
          steel.moveTo(kx + Math.cos(a0) * rad, ky + Math.sin(a0) * rad);
          steel.arc(kx, ky, rad, a0, a1, delta < 0);
        }
        for (let k = 1; k <= 2; k++) {
          const ang = a0 + (delta * k) / 3;
          sleepers.moveTo(kx + Math.cos(ang) * 0.18, ky + Math.sin(ang) * 0.18);
          sleepers.lineTo(kx + Math.cos(ang) * 0.82, ky + Math.sin(ang) * 0.82);
        }
        continue;
      }
      const segs = dirs.length ? dirs : [1, 3];
      for (const d of segs) {
        const px = -DY[d];
        const py = DX[d];
        for (const off of [-G, G]) {
          steel.moveTo(cx + px * off, cy + py * off);
          steel.lineTo(cx + DX[d] * 0.5 + px * off, cy + DY[d] * 0.5 + py * off);
        }
        for (const t of [0.17, 0.42]) {
          const sx = cx + DX[d] * t;
          const sy = cy + DY[d] * t;
          sleepers.moveTo(sx - px * 0.34, sy - py * 0.34);
          sleepers.lineTo(sx + px * 0.34, sy + py * 0.34);
        }
      }
    }
    ctx.fillStyle = '#4a4238';
    ctx.fill(ballast);
    ctx.strokeStyle = '#6b4a2e';
    ctx.lineWidth = 0.09;
    ctx.stroke(sleepers);
    ctx.strokeStyle = '#b8bcc4';
    ctx.lineWidth = 0.06;
    ctx.stroke(steel);
    for (const r of rails) {
      if (!(r instanceof TrainStop)) continue;
      ctx.fillStyle = '#d05a3a';
      ctx.fillRect(r.x + 0.02, r.y + 0.02, 0.22, 0.22);
      ctx.fillStyle = '#fff';
      ctx.fillRect(r.x + 0.08, r.y + 0.08, 0.1, 0.1);
      if (this.camera.zoom >= 18 && r.name) {
        ctx.save();
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        const [sx, sy] = this.camera.toScreen(r.x + 0.5, r.y);
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        const w = ctx.measureText(r.name).width + 8;
        ctx.fillRect(sx - w / 2, sy - 18, w, 16);
        ctx.fillStyle = '#ffd0b0';
        ctx.fillText(r.name, sx, sy - 6);
        ctx.restore();
      }
    }
  }

  /** Locomotives (red) and cargo wagons (grey, with a fill gauge), interpolated between tiles. */
  private drawTrains(g: Game, x0: number, y0: number, x1: number, y1: number, selected: Train | null) {
    const ctx = this.ctx;
    for (const t of g.trains.trains) {
      t.cars.forEach((car, i) => {
        const p = g.trains.carPose(t, i);
        if (p.x < x0 - 1 || p.x > x1 + 1 || p.y < y0 - 1 || p.y > y1 + 1) return;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        // Local frame: +x is the direction of travel.
        ctx.fillStyle = 'rgba(0,0,0,0.3)';
        ctx.fillRect(-0.44, -0.3, 0.92, 0.66);
        if (car.kind === 'locomotive') {
          ctx.fillStyle = '#b83a30';
          ctx.fillRect(-0.46, -0.32, 0.92, 0.64);
          ctx.fillStyle = '#2a2a30';
          ctx.fillRect(-0.36, -0.22, 0.3, 0.44);
          ctx.fillStyle = '#ffd24d';
          ctx.beginPath();
          ctx.moveTo(0.46, 0);
          ctx.lineTo(0.3, -0.12);
          ctx.lineTo(0.3, 0.12);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.fillStyle = '#7a8088';
          ctx.fillRect(-0.46, -0.32, 0.92, 0.64);
          const fill = car.inv!.usedSlots() / car.inv!.slots;
          ctx.fillStyle = '#3a3e44';
          ctx.fillRect(-0.38, -0.22, 0.76, 0.44);
          if (fill > 0) {
            ctx.fillStyle = '#d8b040';
            ctx.fillRect(-0.38, -0.22, 0.76 * fill, 0.44);
          }
        }
        if (t === selected) {
          ctx.strokeStyle = '#4dd2ff';
          ctx.lineWidth = 0.08;
          ctx.strokeRect(-0.5, -0.36, 1, 0.72);
        }
        ctx.restore();
      });
    }
  }

  /** Robots in flight: small drones with a shadow, carrying their cargo. */
  private drawRobots(g: Game, x0: number, y0: number, x1: number, y1: number) {
    const ctx = this.ctx;
    for (const t of g.logistics.tasks) {
      if (t.x < x0 || t.x > x1 || t.y < y0 || t.y > y1) continue;
      const bob = Math.sin((g.tick + t.home * 7) * 0.15) * 0.05;
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.ellipse(t.x + 0.25, t.y + 0.35, 0.2, 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = t.kind === 'logistic' ? '#e0a040' : '#60c070';
      ctx.beginPath();
      ctx.arc(t.x, t.y - 0.25 + bob, 0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2a2a2a';
      ctx.fillRect(t.x - 0.26, t.y - 0.29 + bob, 0.52, 0.06);
      if (t.cargo > 0) this.drawItem(t.item, t.x, t.y - 0.02 + bob, 0.11);
    }
  }

  /** Logistic (orange) and construction (green) areas of a roboport with top-left (x, y). */
  private drawRoboportArea(x: number, y: number) {
    const ctx = this.ctx;
    const cx = x + 2;
    const cy = y + 2;
    ctx.fillStyle = 'rgba(255,170,60,0.12)';
    ctx.fillRect(cx - ROBOPORT.logistic, cy - ROBOPORT.logistic, 2 * ROBOPORT.logistic, 2 * ROBOPORT.logistic);
    ctx.strokeStyle = 'rgba(120,220,120,0.6)';
    ctx.lineWidth = 0.08;
    ctx.setLineDash([0.4, 0.3]);
    ctx.strokeRect(cx - ROBOPORT.construction, cy - ROBOPORT.construction, 2 * ROBOPORT.construction, 2 * ROBOPORT.construction);
    ctx.setLineDash([]);
  }

  /** Area a beacon (top-left x, y) affects. */
  private drawBeaconArea(x: number, y: number, alpha: number) {
    const r = BEACON.range;
    const side = ENTITIES.beacon.size + 2 * r;
    this.ctx.fillStyle = `rgba(170,140,255,${alpha})`;
    this.ctx.fillRect(x - r, y - r, side, side);
    this.ctx.strokeStyle = 'rgba(190,170,255,0.8)';
    this.ctx.lineWidth = 0.05;
    this.ctx.strokeRect(x - r, y - r, side, side);
  }

  /** Darken the world at night; lit lamps glow through it. */
  private drawNight(g: Game, visible: Entity[]) {
    const dark = 1 - g.daylight();
    if (dark <= 0.01) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = `rgba(8,12,40,${(dark * 0.55).toFixed(3)})`;
    ctx.fillRect(0, 0, this.camera.w, this.camera.h);
    ctx.restore();
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const e of visible) {
      if (!(e instanceof SmallLamp) || !e.lit) continue;
      const grad = ctx.createRadialGradient(e.x + 0.5, e.y + 0.5, 0.2, e.x + 0.5, e.y + 0.5, 4);
      grad.addColorStop(0, `rgba(255,230,160,${(0.45 * dark).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(255,230,160,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(e.x - 3.5, e.y - 3.5, 8, 8);
    }
    ctx.restore();
  }

  /** Red circuit wires between building centres, and the building a new wire starts from. */
  private drawCircuitWires(g: Game, x0: number, y0: number, x1: number, y1: number, from: Entity | null) {
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(230,60,60,0.9)';
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    for (const [ia, ib] of g.circuit.wires) {
      const a = g.entities.get(ia);
      const b = g.entities.get(ib);
      if (!a || !b) continue;
      if (Math.max(a.x, b.x) < x0 || Math.min(a.x, b.x) > x1 || Math.max(a.y, b.y) < y0 || Math.min(a.y, b.y) > y1) continue;
      const ax = a.x + a.size / 2;
      const ay = a.y + a.size / 2 - 0.15;
      const bx = b.x + b.size / 2;
      const by = b.y + b.size / 2 - 0.15;
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 + Math.min(1, 0.2 + Math.hypot(bx - ax, by - ay) * 0.05), bx, by);
    }
    ctx.stroke();
    if (from && g.entities.has(from.id)) {
      ctx.strokeStyle = '#ff5a5a';
      ctx.lineWidth = 0.08;
      ctx.setLineDash([0.15, 0.1]);
      ctx.strokeRect(from.x + 0.04, from.y + 0.04, from.size - 0.08, from.size - 0.08);
      ctx.setLineDash([]);
    }
  }

  /** Point where wires attach to a pole. */
  private wireAnchor(p: Entity): [number, number] {
    return [p.x + p.size / 2, p.y + (p.size > 1 ? 0.35 : 0.2)];
  }

  private drawPole(e: Entity) {
    const ctx = this.ctx;
    const powered = e.net && e.net.capacity > 0;
    const lamp = powered ? '#ffd24d' : '#777';
    if (e.type === 'pole' || e.type === 'medium-pole') {
      const wood = e.type === 'pole';
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(e.x + 0.42, e.y + 0.45, 0.24, 0.45);
      ctx.fillStyle = wood ? '#7a5a34' : '#8a8f98';
      ctx.fillRect(e.x + 0.4, e.y + 0.2, 0.2, 0.7);
      ctx.fillStyle = wood ? '#5a4026' : '#5c626c';
      ctx.fillRect(e.x + 0.18, e.y + 0.18, 0.64, 0.12);
      ctx.fillStyle = lamp;
      ctx.fillRect(e.x + 0.2, e.y + 0.14, 0.1, 0.06);
      ctx.fillRect(e.x + 0.7, e.y + 0.14, 0.1, 0.06);
      return;
    }
    if (e.type === 'big-pole') {
      // Lattice tower
      ctx.strokeStyle = '#6a7080';
      ctx.lineWidth = 0.08;
      ctx.beginPath();
      ctx.moveTo(e.x + 0.3, e.y + 1.9);
      ctx.lineTo(e.x + 1, e.y + 0.3);
      ctx.lineTo(e.x + 1.7, e.y + 1.9);
      ctx.moveTo(e.x + 0.55, e.y + 1.3);
      ctx.lineTo(e.x + 1.45, e.y + 1.3);
      ctx.moveTo(e.x + 0.3, e.y + 0.45);
      ctx.lineTo(e.x + 1.7, e.y + 0.45);
      ctx.stroke();
      ctx.fillStyle = lamp;
      ctx.fillRect(e.x + 0.25, e.y + 0.38, 0.14, 0.1);
      ctx.fillRect(e.x + 1.61, e.y + 0.38, 0.14, 0.1);
      return;
    }
    // Substation
    this.box(e.x, e.y, 2, '#3e4a3e', '#5a6a5a');
    ctx.fillStyle = '#2a322a';
    ctx.fillRect(e.x + 0.6, e.y + 0.6, 0.8, 0.8);
    ctx.fillStyle = lamp;
    for (const [dx, dy] of [[0.3, 0.3], [1.7, 0.3], [0.3, 1.7], [1.7, 1.7]]) {
      ctx.beginPath();
      ctx.arc(e.x + dx, e.y + dy, 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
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
      const [ax, ay] = this.wireAnchor(a);
      const [bx, by] = this.wireAnchor(b);
      const sag = Math.min(1.5, 0.3 + Math.hypot(bx - ax, by - ay) * 0.05);
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 + sag, bx, by);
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
    const chartMemo = new Map<number, boolean>();
    const charted = (x: number, y: number) => {
      const cx = chunkOf(x);
      const cy = chunkOf(y);
      const k = cx * 100003 + cy;
      let v = chartMemo.get(k);
      if (v === undefined) chartMemo.set(k, (v = g.charted.has(chunkKey(cx, cy))));
      return v;
    };
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        if (!charted(x, y)) {
          ctx.fillStyle = '#0e0d0b';
          ctx.fillRect(x, y, 1.02, 1.02);
          continue;
        }
        const h = hash2(x, y, 7);
        const ter = w.terrain(x, y);
        if (ter === Terrain.Water) {
          ctx.fillStyle = '#1d4767';
          ctx.fillRect(x, y, 1.02, 1.02);
          if (detail && h > 0.6) {
            const phase = (g.tick * 0.02 + h * 6) % (Math.PI * 2);
            ctx.strokeStyle = `rgba(150,200,240,${(0.15 + 0.12 * Math.sin(phase)).toFixed(2)})`;
            ctx.lineWidth = 0.05;
            ctx.beginPath();
            ctx.moveTo(x + 0.2, y + 0.5);
            ctx.quadraticCurveTo(x + 0.5, y + 0.35, x + 0.8, y + 0.5);
            ctx.stroke();
          }
          continue;
        }
        const code = w.resourceCode(x, y);
        if (code === OIL_CODE) {
          // Oil well: dark stain with a ring so single tiles are easy to spot.
          ctx.fillStyle = 'rgba(58,42,72,0.9)';
          ctx.beginPath();
          ctx.arc(x + 0.5, y + 0.5, 0.6, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#7a5a98';
          ctx.lineWidth = 0.08;
          ctx.beginPath();
          ctx.arc(x + 0.5, y + 0.5, 0.3, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#120a18';
          ctx.beginPath();
          ctx.arc(x + 0.5, y + 0.5, 0.18, 0, Math.PI * 2);
          ctx.fill();
        } else if (code) {
          ctx.fillStyle = RESOURCE_COLORS[code];
          ctx.fillRect(x, y, 1.02, 1.02);
          if (detail) {
            const amount = w.resourceAmount(x, y);
            const dots = amount > 600 ? 3 : amount > 200 ? 2 : 1;
            ctx.fillStyle = code === 3 ? '#3a3a40' : code === URANIUM_CODE ? 'rgba(170,255,120,0.6)' : 'rgba(255,255,255,0.22)';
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
    // Trees and rocks on top, so they can overlap their tile a little.
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        if (!charted(x, y)) continue;
        const t = w.obstacle(x, y);
        if (t !== null) this.drawObstacle(t, x, y);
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

  private drawObstacle(t: Terrain, x: number, y: number) {
    const ctx = this.ctx;
    if (t === Terrain.Cliff) {
      ctx.fillStyle = '#4a3624';
      ctx.fillRect(x, y, 1.02, 1.02);
      ctx.fillStyle = '#6e5236';
      ctx.fillRect(x, y, 1.02, 0.28);
      ctx.strokeStyle = 'rgba(20,12,6,0.7)';
      ctx.lineWidth = 0.05;
      ctx.beginPath();
      const a = hash2(x, y, 61);
      ctx.moveTo(x + 0.2 + 0.3 * a, y + 0.3);
      ctx.lineTo(x + 0.4 + 0.2 * a, y + 0.65);
      ctx.lineTo(x + 0.3 + 0.4 * hash2(x, y, 67), y + 1);
      ctx.stroke();
      return;
    }
    const jx = (hash2(x, y, 41) - 0.5) * 0.2;
    const jy = (hash2(x, y, 43) - 0.5) * 0.2;
    const cx = x + 0.5 + jx;
    const cy = y + 0.5 + jy;
    if (t === Terrain.Tree) {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath();
      ctx.ellipse(cx + 0.08, cy + 0.12, 0.42, 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#5a3d22';
      ctx.fillRect(cx - 0.06, cy, 0.12, 0.38);
      const shade = hash2(x, y, 47);
      ctx.fillStyle = shade > 0.5 ? '#2f5a2a' : '#3a6a30';
      ctx.beginPath();
      ctx.arc(cx, cy - 0.14, 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(140,200,110,0.35)';
      ctx.beginPath();
      ctx.arc(cx - 0.1, cy - 0.24, 0.14, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    const r = t === Terrain.HugeRock ? 0.5 : 0.36;
    ctx.fillStyle = t === Terrain.HugeRock ? '#6e6a66' : '#7d7870';
    ctx.beginPath();
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2;
      const rr = r * (0.8 + 0.3 * hash2(x * 7 + k, y, 53));
      const px = cx + Math.cos(a) * rr;
      const py = cy + Math.sin(a) * rr * 0.8;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.beginPath();
    ctx.arc(cx - r * 0.3, cy - r * 0.3, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
    if (t === Terrain.HugeRock) {
      ctx.fillStyle = '#1d1d1f';
      ctx.beginPath();
      ctx.arc(cx + r * 0.25, cy + r * 0.15, 0.08, 0, Math.PI * 2);
      ctx.arc(cx - r * 0.1, cy + r * 0.3, 0.06, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---------------------------------------------------------------- belts

  /** World position of a belt item (handles lanes and curves). */
  private beltPoint(x: number, y: number, dir: number, curve: number | null, pos: number, lane: number): [number, number] {
    const cx = x + 0.5;
    const cy = y + 0.5;
    let px: number;
    let py: number;
    let tx: number;
    let ty: number;
    if (curve === null) {
      px = cx + DX[dir] * (pos - 0.5);
      py = cy + DY[dir] * (pos - 0.5);
      tx = DX[dir];
      ty = DY[dir];
    } else {
      // Quadratic Bezier from the entry edge, through the centre, to the exit edge.
      const p0x = cx + DX[curve] * 0.5;
      const p0y = cy + DY[curve] * 0.5;
      const p2x = cx + DX[dir] * 0.5;
      const p2y = cy + DY[dir] * 0.5;
      const t = pos;
      const u = 1 - t;
      px = u * u * p0x + 2 * u * t * cx + t * t * p2x;
      py = u * u * p0y + 2 * u * t * cy + t * t * p2y;
      tx = 2 * u * (cx - p0x) + 2 * t * (p2x - cx);
      ty = 2 * u * (cy - p0y) + 2 * t * (p2y - cy);
      const len = Math.hypot(tx, ty) || 1;
      tx /= len;
      ty /= len;
    }
    // Left normal of the travel direction (y points down).
    const off = lane === 0 ? 0.22 : -0.22;
    return [px + ty * off, py - tx * off];
  }

  private drawBeltBody(x: number, y: number, dir: number, tick: number, tier = 'belt') {
    const ctx = this.ctx;
    const t = BELT_TIERS[tier];
    ctx.save();
    ctx.translate(x + 0.5, y + 0.5);
    ctx.rotate((dir * Math.PI) / 2);
    // Local frame: belt moves toward -y.
    ctx.fillStyle = t.color;
    ctx.fillRect(-0.45, -0.5, 0.08, 1);
    ctx.fillRect(0.37, -0.5, 0.08, 1);
    const offset = ((tick * t.speed) / 60) % 0.5;
    ctx.strokeStyle = t.color;
    ctx.globalAlpha = 0.55;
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

  private drawCurve(b: Belt, tick: number) {
    const ctx = this.ctx;
    const t = BELT_TIERS[b.tier];
    const side = b.curve!;
    // Pivot = tile corner shared by the entry side and the exit side.
    const kx = b.x + 0.5 + (DX[side] + DX[b.dir]) * 0.5;
    const ky = b.y + 0.5 + (DY[side] + DY[b.dir]) * 0.5;
    const a0 = Math.atan2(b.y + 0.5 + DY[side] * 0.5 - ky, b.x + 0.5 + DX[side] * 0.5 - kx);
    const a1 = Math.atan2(b.y + 0.5 + DY[b.dir] * 0.5 - ky, b.x + 0.5 + DX[b.dir] * 0.5 - kx);
    let delta = a1 - a0;
    while (delta > Math.PI) delta -= 2 * Math.PI;
    while (delta < -Math.PI) delta += 2 * Math.PI;
    const ccw = delta < 0;
    ctx.strokeStyle = t.color;
    ctx.lineWidth = 0.08;
    for (const r of [0.09, 0.91]) {
      ctx.beginPath();
      ctx.arc(kx, ky, r, a0, a1, ccw);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 0.06;
    ctx.setLineDash([0.12, 0.13]);
    ctx.lineDashOffset = -((tick * t.speed) / 60) % 0.25;
    ctx.beginPath();
    ctx.arc(kx, ky, 0.5, a0, a1, ccw);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
    ctx.globalAlpha = 1;
  }

  /**
   * Draw all belts in a few batched paths: one for the dark bases, one rails + one chevron path per
   * tier for straight belts (curves are drawn individually). Avoids per-belt save/rotate/restore.
   */
  private drawBelts(belts: Belt[], tick: number) {
    const ctx = this.ctx;
    const base = new Path2D();
    const rails = new Map<string, Path2D>();
    const chevrons = new Map<string, Path2D>();
    const curves: Belt[] = [];
    for (const b of belts) {
      base.rect(b.x + 0.05, b.y + 0.05, 0.9, 0.9);
      if (b.curve !== null) {
        curves.push(b);
        continue;
      }
      const t = BELT_TIERS[b.tier];
      let rp = rails.get(b.tier);
      if (!rp) rails.set(b.tier, (rp = new Path2D()));
      let cp = chevrons.get(b.tier);
      if (!cp) chevrons.set(b.tier, (cp = new Path2D()));
      const cx = b.x + 0.5;
      const cy = b.y + 0.5;
      // Local frame: belt moves toward -y; rotate by dir × 90°.
      const d = b.dir;
      const w = (lx: number, ly: number): [number, number] =>
        d === 0 ? [cx + lx, cy + ly] : d === 1 ? [cx - ly, cy + lx] : d === 2 ? [cx - lx, cy - ly] : [cx + ly, cy - lx];
      for (const rx of [-0.45, 0.37]) {
        const [ax, ay] = w(rx, -0.5);
        const [bx, by] = w(rx + 0.08, 0.5);
        rp.rect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
      }
      const offset = ((tick * t.speed) / 60) % 0.5;
      for (let k = -1; k < 2; k++) {
        const ly = 0.25 - k * 0.5 - offset;
        if (ly < -0.45 || ly > 0.45) continue;
        cp.moveTo(...w(-0.22, ly + 0.12));
        cp.lineTo(...w(0, ly - 0.05));
        cp.lineTo(...w(0.22, ly + 0.12));
      }
    }
    ctx.fillStyle = '#3a3a3e';
    ctx.fill(base);
    for (const [tier, p] of rails) {
      ctx.fillStyle = BELT_TIERS[tier].color;
      ctx.fill(p);
    }
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 0.06;
    for (const [tier, p] of chevrons) {
      ctx.strokeStyle = BELT_TIERS[tier].color;
      ctx.stroke(p);
    }
    ctx.globalAlpha = 1;
    for (const b of curves) this.drawCurve(b, tick);
  }

  /** Items on belts, batched into one path per item type. */
  private drawBeltItems(belts: Belt[]) {
    const byItem = new Map<string, Path2D>();
    for (const b of belts) {
      for (const it of b.items) {
        const [px, py] = this.beltPoint(b.x, b.y, b.dir, b.curve, it.pos, it.lane);
        let p = byItem.get(it.item);
        if (!p) byItem.set(it.item, (p = new Path2D()));
        this.itemShape(p, it.item, px, py, 0.15);
      }
    }
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 0.03;
    for (const [id, p] of byItem) {
      ctx.fillStyle = ITEMS[id]?.color ?? '#f0f';
      ctx.fill(p);
      ctx.stroke(p);
    }
  }

  private drawSplitter(e: Splitter, tick: number) {
    const ctx = this.ctx;
    ctx.fillStyle = '#3a3a3e';
    ctx.fillRect(e.x + 0.05, e.y + 0.05, 0.9, 0.9);
    this.drawBeltBody(e.x, e.y, e.dir, tick);
    ctx.fillStyle = '#6b5521';
    ctx.fillRect(e.x + 0.18, e.y + 0.18, 0.64, 0.64);
    const cx = e.x + 0.5;
    const cy = e.y + 0.5;
    const dirs = [e.dir, (e.dir + 1) % 4, (e.dir + 3) % 4];
    dirs.forEach((d, i) => this.arrow(cx + DX[d] * 0.3, cy + DY[d] * 0.3, d as Dir, i === 0 ? '#ffd24d' : '#e0b84a'));
    if (e.filter) this.drawItem(e.filter, cx, cy, 0.14);
    for (const b of e.buffer.slice(0, 1)) if (!e.filter) this.drawItem(b.item, cx, cy, 0.12);
  }

  private drawUnderground(e: Underground, g: Game, tick: number) {
    const ctx = this.ctx;
    ctx.fillStyle = '#3a3a3e';
    ctx.fillRect(e.x + 0.05, e.y + 0.05, 0.9, 0.9);
    this.drawBeltBody(e.x, e.y, e.dir, tick, e.tier);
    // Hood over the half that leads underground.
    const hoodDir = e.mode === 'in' ? e.dir : (e.dir + 2) % 4;
    ctx.save();
    ctx.translate(e.x + 0.5, e.y + 0.5);
    ctx.rotate((hoodDir * Math.PI) / 2);
    ctx.fillStyle = '#4b4338';
    ctx.fillRect(-0.48, -0.5, 0.96, 0.5);
    ctx.fillStyle = '#1b1814';
    ctx.fillRect(-0.36, -0.02, 0.72, 0.1);
    ctx.restore();
    if (e.mode === 'in') {
      const span = e.span(g);
      const exit = e.partnerEntity(g);
      for (const it of e.items) {
        if (it.pos < 0.5) {
          const [px, py] = this.beltPoint(e.x, e.y, e.dir, null, it.pos, it.lane);
          this.drawItem(it.item, px, py, 0.15);
        } else if (exit && it.pos > span - 0.5) {
          const [px, py] = this.beltPoint(exit.x, exit.y, e.dir, null, it.pos - (span - 1), it.lane);
          this.drawItem(it.item, px, py, 0.15);
        }
      }
    }
    if (e.partner === null) this.bolt(e.x + 0.78, e.y + 0.24, '#ff8a3d');
  }

  /** Planned building (ghost) or blueprint preview entry. */
  private drawPlanned(type: EntityType, x: number, y: number, dir: Dir, color: string) {
    const ctx = this.ctx;
    const def = ENTITIES[type];
    const s = def.size;
    ctx.fillStyle = color;
    ctx.fillRect(x + 0.06, y + 0.06, s - 0.12, s - 0.12);
    ctx.strokeStyle = 'rgba(180,230,255,0.7)';
    ctx.lineWidth = 0.04;
    ctx.setLineDash([0.12, 0.08]);
    ctx.strokeRect(x + 0.06, y + 0.06, s - 0.12, s - 0.12);
    ctx.setLineDash([]);
    if (def.rotatable) this.arrow(x + s / 2, y + s / 2, dir, 'rgba(220,240,255,0.85)');
    else this.drawItem(type, x + s / 2, y + s / 2, 0.18 * Math.min(s, 2));
  }

  private drawGhosts(g: Game, x0: number, y0: number, x1: number, y1: number) {
    for (const gh of g.ghosts) {
      if (gh.x > x1 || gh.y > y1 || gh.x + 3 < x0 || gh.y + 3 < y0) continue;
      const have = g.player.count(gh.type) > 0;
      this.drawPlanned(gh.type, gh.x, gh.y, gh.dir, have ? 'rgba(77,170,255,0.30)' : 'rgba(140,140,170,0.25)');
    }
    for (const [id, t] of g.upgrades) {
      const e = g.entities.get(id);
      if (!e) continue;
      const have = g.player.count(t) > 0;
      const halves = e instanceof Underground ? [e, e.partnerEntity(g)] : [e];
      for (const h of halves) {
        if (!h || h.x > x1 || h.y > y1 || h.x + h.size < x0 || h.y + h.size < y0) continue;
        this.drawUpgradeBadge(h.x + h.size - 0.3, h.y + 0.3, have);
      }
    }
  }

  /** Small "marked for upgrade" arrow badge. */
  private drawUpgradeBadge(cx: number, cy: number, have: boolean) {
    const ctx = this.ctx;
    ctx.fillStyle = have ? 'rgba(60,200,110,0.95)' : 'rgba(130,140,160,0.9)';
    ctx.beginPath();
    ctx.arc(cx, cy, 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 0.15);
    ctx.lineTo(cx + 0.13, cy + 0.02);
    ctx.lineTo(cx + 0.05, cy + 0.02);
    ctx.lineTo(cx + 0.05, cy + 0.14);
    ctx.lineTo(cx - 0.05, cy + 0.14);
    ctx.lineTo(cx - 0.05, cy + 0.02);
    ctx.lineTo(cx - 0.13, cy + 0.02);
    ctx.closePath();
    ctx.fill();
  }

  private drawBlueprintPreview(g: Game, p: NonNullable<Overlay['bpPreview']>) {
    for (const e of p.bp.entities) {
      const x = p.x + e.x;
      const y = p.y + e.y;
      let ok = true;
      const s = ENTITIES[e.type].size;
      for (let dy = 0; dy < s && ok; dy++) for (let dx = 0; dx < s && ok; dx++) if (g.entityAt(x + dx, y + dy)) ok = false;
      this.drawPlanned(e.type, x, y, e.dir, ok ? 'rgba(90,220,120,0.35)' : 'rgba(255,90,90,0.35)');
    }
    const ctx = this.ctx;
    ctx.strokeStyle = 'rgba(90,220,120,0.9)';
    ctx.lineWidth = 0.06;
    ctx.strokeRect(p.x, p.y, p.bp.w, p.bp.h);
  }

  private drawSelectRect(r: NonNullable<Overlay['selectRect']>) {
    const ctx = this.ctx;
    const x = Math.min(r.x0, r.x1);
    const y = Math.min(r.y0, r.y1);
    const w = Math.abs(r.x1 - r.x0) + 1;
    const h = Math.abs(r.y1 - r.y0) + 1;
    const rgb = r.mode === 'decon' ? '255,85,65' : r.mode === 'upgrade' ? '80,175,255' : '90,220,120';
    ctx.fillStyle = `rgba(${rgb},0.15)`;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = `rgba(${rgb},0.95)`;
    ctx.lineWidth = 0.06;
    ctx.setLineDash([0.2, 0.12]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
  }

  /** Add an item's icon outline (shape depends on the item kind) to a path. */
  private itemShape(p: Path2D | CanvasRenderingContext2D, id: string, cx: number, cy: number, r: number) {
    const def = ITEMS[id];
    if (!def || def.shape === 'ore') {
      p.moveTo(cx + r, cy);
      p.arc(cx, cy, r, 0, Math.PI * 2);
    } else if (def.shape === 'fluid') {
      // Barrel
      p.moveTo(cx + r * 0.75, cy);
      p.ellipse(cx, cy, r * 0.75, r, 0, 0, Math.PI * 2);
    } else if (def.shape === 'plate') {
      p.rect(cx - r, cy - r * 0.75, r * 2, r * 1.5);
    } else {
      p.moveTo(cx, cy - r);
      p.lineTo(cx + r, cy);
      p.lineTo(cx, cy + r);
      p.lineTo(cx - r, cy);
      p.closePath();
    }
  }

  drawItem(id: string, cx: number, cy: number, r: number) {
    const ctx = this.ctx;
    ctx.fillStyle = ITEMS[id]?.color ?? '#f0f';
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 0.03;
    ctx.beginPath();
    this.itemShape(ctx, id, cx, cy, r);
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
    const len = e.spec.reach > 1 ? 1.7 : 0.7;
    const ex = cx + (bx * Math.cos(angle) + -by * Math.sin(angle)) * len;
    const ey = cy + (by * Math.cos(angle) + bx * Math.sin(angle)) * len;
    ctx.strokeStyle = ITEMS[e.type]?.color ?? '#e0a030';
    ctx.lineWidth = e.spec.stack > 1 ? 0.18 : 0.12;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.fillStyle = '#222';
    ctx.beginPath();
    ctx.arc(cx, cy, 0.12, 0, Math.PI * 2);
    ctx.fill();
    if (e.held) this.drawItem(e.held, ex, ey, e.heldCount > 1 ? 0.18 : 0.14);
    if (e.filter) this.drawItem(e.filter, e.x + 0.22, e.y + 0.22, 0.09);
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
      case 'steel-chest':
      case 'passive-provider-chest':
      case 'active-provider-chest':
      case 'storage-chest':
      case 'requester-chest': {
        const steel = e.type !== 'chest';
        ctx.fillStyle = steel ? '#55606b' : '#7d8288';
        ctx.fillRect(e.x + 0.1, e.y + 0.12, 0.8, 0.76);
        const band = ITEMS[e.type].color;
        ctx.fillStyle = e.type.endsWith('provider-chest') || e.type === 'storage-chest' || e.type === 'requester-chest' ? band : steel ? '#3a434c' : '#5c6066';
        ctx.fillRect(e.x + 0.1, e.y + 0.42, 0.8, 0.1);
        ctx.fillStyle = steel ? '#e0c060' : '#c9cdd2';
        ctx.fillRect(e.x + 0.45, e.y + 0.4, 0.1, 0.14);
        break;
      }
      case 'roboport': {
        const rp = e as Roboport;
        this.box(e.x, e.y, s, '#3e3c30', '#5c5a44');
        ctx.fillStyle = '#2a2820';
        ctx.fillRect(e.x + 0.9, e.y + 0.9, 2.2, 2.2);
        const lit = rp.powered ? (Math.sin(tick * 0.1) > 0 ? '#ffb030' : '#c07a20') : '#555';
        ctx.fillStyle = lit;
        for (const [lx, ly] of [
          [0.35, 0.35],
          [3.65, 0.35],
          [0.35, 3.65],
          [3.65, 3.65],
        ]) {
          ctx.beginPath();
          ctx.arc(e.x + lx, e.y + ly, 0.14, 0, Math.PI * 2);
          ctx.fill();
        }
        if (rp.logistic) this.drawItem('logistic-robot', e.x + 1.6, e.y + 2, 0.28);
        if (rp.construction) this.drawItem('construction-robot', e.x + 2.4, e.y + 2, 0.28);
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
      case 'furnace':
      case 'steel-furnace':
      case 'electric-furnace': {
        const f = e as Furnace;
        if (e.type === 'steel-furnace') this.box(e.x, e.y, s, '#4a4e58', '#6a6e78');
        else if (e.type === 'electric-furnace') this.box(e.x, e.y, s, '#4a3a6a', '#6a5a98');
        else this.box(e.x, e.y, s, '#6e5f4d', '#8a7862');
        const glow = e.type === 'electric-furnace' ? `rgba(120,${170 + 40 * Math.sin(tick * 0.2)},255,0.95)` : `rgba(255,${120 + 40 * Math.sin(tick * 0.2)},30,0.95)`;
        ctx.fillStyle = working ? glow : '#2a241d';
        ctx.fillRect(e.x + s * 0.3, e.y + s * 0.45, s * 0.4, s * 0.3);
        if (f.output.item) this.drawItem(f.output.item, e.x + s / 2, e.y + s * 0.25, 0.18);
        break;
      }
      case 'assembler':
      case 'assembler-2':
      case 'assembler-3':
      case 'refinery':
      case 'chemical-plant':
      case 'centrifuge': {
        const a = e as Assembler;
        if (e.type === 'assembler-2') this.box(e.x, e.y, s, '#3d6e6a', '#56968f');
        else if (e.type === 'assembler-3') this.box(e.x, e.y, s, '#5a6a2a', '#7a8a3a');
        else if (e.type === 'refinery') this.box(e.x, e.y, s, '#5e4a36', '#8a6c4e');
        else if (e.type === 'chemical-plant') this.box(e.x, e.y, s, '#355e4a', '#4f8a6a');
        else if (e.type === 'centrifuge') this.box(e.x, e.y, s, '#3a4a36', '#5a7a52');
        else this.box(e.x, e.y, s, '#4a5f7c', '#6683a8');
        if (e.type === 'centrifuge') {
          // Spinning drums
          ctx.strokeStyle = working ? '#9cf04a' : '#6a7a62';
          ctx.lineWidth = 0.1;
          for (const [cx, cy] of [[0.7, 0.7], [2.3, 0.7], [0.7, 2.3], [2.3, 2.3]] as const) {
            ctx.beginPath();
            ctx.arc(e.x + cx, e.y + cy, 0.32, working ? tick * 0.3 : 0, (working ? tick * 0.3 : 0) + Math.PI * 1.5);
            ctx.stroke();
          }
        }
        if (e.type === 'refinery') {
          // Distillation columns
          ctx.fillStyle = '#c0a37a';
          for (const [cx, h] of [[0.55, 1.9], [2.45, 1.5]] as const) ctx.fillRect(e.x + cx - 0.18, e.y + 2.7 - h, 0.36, h);
        } else if (e.type === 'chemical-plant') {
          ctx.fillStyle = '#a8d8c0';
          for (const cx of [0.65, 2.35]) {
            ctx.beginPath();
            ctx.arc(e.x + cx, e.y + 0.65, 0.32, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.fillStyle = '#2c3a4d';
        ctx.fillRect(e.x + 0.85, e.y + 0.85, 1.3, 1.3);
        if (a.recipe) {
          const outId = Object.keys(RECIPES[a.recipe].out)[0];
          this.drawItem(outId, e.x + 1.5, e.y + 1.5, 0.4);
          ctx.fillStyle = '#4dd2ff';
          ctx.fillRect(e.x + 0.7, e.y + 2.4, 1.6 * a.progress, 0.12);
        }
        if (working) this.spinner(e.x + 2.5, e.y + 0.5, tick, '#a9c3e6');
        break;
      }
      case 'pumpjack': {
        const d = e as MiningDrill;
        this.box(e.x, e.y, s, '#3e2e4c', '#5a4470');
        // Rocking beam
        const a = working ? Math.sin(tick * 0.08) * 0.35 : 0;
        ctx.save();
        ctx.translate(e.x + 1.5, e.y + 1.4);
        ctx.fillStyle = '#2a2030';
        ctx.fillRect(-0.12, 0, 0.24, 1);
        ctx.rotate(a);
        ctx.fillStyle = '#d0b060';
        ctx.fillRect(-1.1, -0.12, 2.2, 0.24);
        ctx.fillStyle = '#e0c070';
        ctx.beginPath();
        ctx.arc(-1.1, 0, 0.28, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        const [ox, oy] = d.outputTile();
        this.arrow(ox + 0.5 - DX[d.dir] * 0.55, oy + 0.5 - DY[d.dir] * 0.55, d.dir, '#ffd24d');
        break;
      }
      case 'rocket-silo': {
        const silo = e as RocketSilo;
        this.box(e.x, e.y, s, '#3c3c46', '#55556a');
        ctx.fillStyle = '#16161c';
        ctx.beginPath();
        ctx.arc(e.x + 2.5, e.y + 2.5, 1.9, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffd24d';
        ctx.lineWidth = 0.1;
        ctx.setLineDash([0.3, 0.2]);
        ctx.beginPath();
        ctx.arc(e.x + 2.5, e.y + 2.5, 2.05, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        // Rocket: grows with parts, flies away during launch.
        const built = silo.launchTicks > 0 ? 1 : silo.parts / BALANCE.rocketParts;
        if (built > 0) {
          const t = silo.launchTicks > 0 ? 1 - silo.launchTicks / BALANCE.launchTicks : 0;
          const lift = t * t * 40;
          this.drawRocket(e.x + 2.5, e.y + 3.9 - lift, built, silo.launchTicks > 0, tick);
        }
        ctx.fillStyle = 'rgba(0,0,0,0.5)';
        ctx.fillRect(e.x + 0.4, e.y + 4.45, 4.2, 0.2);
        ctx.fillStyle = silo.ready ? '#7ce07c' : '#4dd2ff';
        ctx.fillRect(e.x + 0.4, e.y + 4.45, 4.2 * (silo.parts / BALANCE.rocketParts), 0.2);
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
      case 'solar-panel': {
        ctx.fillStyle = '#1c2a48';
        ctx.fillRect(e.x + 0.06, e.y + 0.06, s - 0.12, s - 0.12);
        const shine = 0.25 + 0.5 * ((e as SolarPanel).output / 60e3);
        for (let gy = 0; gy < 3; gy++) {
          for (let gx = 0; gx < 3; gx++) {
            ctx.fillStyle = `rgba(70,120,210,${shine.toFixed(2)})`;
            ctx.fillRect(e.x + 0.14 + gx * 0.92, e.y + 0.14 + gy * 0.92, 0.84, 0.84);
          }
        }
        break;
      }
      case 'accumulator': {
        const a = e as Accumulator;
        this.box(e.x, e.y, s, '#5a4a2a', '#7a6a3a');
        for (const cx of [0.55, 1.45]) {
          ctx.fillStyle = '#2a241a';
          ctx.fillRect(e.x + cx - 0.25, e.y + 0.35, 0.5, 1.3);
          const f = a.energy / ACCUMULATOR.capacity;
          ctx.fillStyle = f > 0.2 ? '#7ce07c' : '#e0a040';
          ctx.fillRect(e.x + cx - 0.18, e.y + 0.42 + 1.16 * (1 - f), 0.36, 1.16 * f);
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
      case 'offshore-pump': {
        const p = e as OffshorePump;
        ctx.save();
        ctx.translate(e.x + 0.5, e.y + 0.5);
        ctx.rotate((p.dir * Math.PI) / 2);
        ctx.fillStyle = '#4a7a98';
        ctx.fillRect(-0.12, -0.75, 0.24, 0.5); // intake reaching into the water
        ctx.fillStyle = '#d0a030';
        ctx.fillRect(-0.38, -0.3, 0.76, 0.7);
        ctx.fillStyle = '#7a5a18';
        ctx.fillRect(-0.24, -0.12, 0.48, 0.34);
        ctx.restore();
        break;
      }
      case 'boiler': {
        const b = e as Boiler;
        this.box(e.x, e.y, s, '#5a3a28', '#7e5236');
        ctx.fillStyle = '#2a1a12';
        ctx.fillRect(e.x + 0.55, e.y + 0.95, 0.9, 0.7);
        if (working) {
          const flick = 0.6 + 0.4 * Math.sin(tick * 0.4 + e.id);
          ctx.fillStyle = `rgba(255,150,40,${flick.toFixed(2)})`;
          ctx.fillRect(e.x + 0.62, e.y + 1.05, 0.76, 0.5);
        }
        ctx.fillStyle = '#9aa4ae';
        ctx.fillRect(e.x + 0.85, e.y + 0.15, 0.3, 0.55); // chimney
        if (b.steam > 1) {
          const puff = (tick * 0.03 + e.id) % 1;
          ctx.fillStyle = `rgba(230,230,235,${(0.5 * (1 - puff)).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(e.x + 1 + puff * 0.2, e.y + 0.1 - puff * 0.4, 0.12 + puff * 0.18, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'steam-engine':
      case 'steam-turbine': {
        const se = e as SteamEngine;
        if (e.type === 'steam-turbine') this.box(e.x, e.y, s, '#4a5a5e', '#6a8088');
        else this.box(e.x, e.y, s, '#4e5048', '#6c7064');
        ctx.fillStyle = '#3a3c36';
        ctx.fillRect(e.x + 0.3, e.y + 1.2, 2.4, 0.6); // piston housing
        ctx.save();
        ctx.translate(e.x + 1.5, e.y + 1.5);
        ctx.rotate(se.output > 0 ? tick * 0.15 * Math.min(1, se.output / (se.maxPower / 3)) : 0);
        ctx.strokeStyle = '#c8c0a0';
        ctx.lineWidth = 0.1;
        ctx.beginPath();
        ctx.arc(0, 0, 0.7, 0, Math.PI * 2);
        for (let k = 0; k < 4; k++) {
          const a = (k * Math.PI) / 2;
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * 0.7, Math.sin(a) * 0.7);
        }
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'radar': {
        this.box(e.x, e.y, s, '#3a4a3a', '#566a52');
        ctx.save();
        ctx.translate(e.x + 1.5, e.y + 1.5);
        ctx.rotate(working ? tick * 0.05 : 0.6);
        ctx.fillStyle = '#9ab09a';
        ctx.beginPath();
        ctx.ellipse(0, -0.25, 0.95, 0.4, 0, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#2a362a';
        ctx.lineWidth = 0.08;
        ctx.beginPath();
        ctx.moveTo(0, -0.25);
        ctx.lineTo(0, 0.5);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = '#2a362a';
        ctx.beginPath();
        ctx.arc(e.x + 1.5, e.y + 1.5, 0.2, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'beacon': {
        const on = (e as Beacon).active;
        this.box(e.x, e.y, s, '#3a3266', '#5a4ea0');
        ctx.strokeStyle = on ? '#c9b8ff' : '#7a70a0';
        ctx.lineWidth = 0.1;
        ctx.beginPath();
        ctx.arc(e.x + 1.5, e.y + 1.5, 0.7, Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(e.x + 1.5, e.y + 1.5);
        ctx.lineTo(e.x + 1.5, e.y + 0.75);
        ctx.stroke();
        const glow = on ? 0.55 + 0.45 * Math.sin(tick * 0.15) : 0.25;
        ctx.fillStyle = `rgba(200,180,255,${glow.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(e.x + 1.5, e.y + 0.7, 0.16, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'nuclear-reactor': {
        const r = e as NuclearReactor;
        this.box(e.x, e.y, s, '#3a4436', '#56604e');
        ctx.fillStyle = '#20261e';
        ctx.fillRect(e.x + 0.75, e.y + 0.75, 1.5, 1.5);
        const heat = this.heatColor(r.temp);
        const glow = r.energy > 0 ? 0.6 + 0.4 * Math.sin(tick * 0.08 + e.id) : 0.25;
        ctx.fillStyle = r.energy > 0 ? `rgba(120,255,90,${glow.toFixed(2)})` : '#2e3a2a';
        ctx.beginPath();
        ctx.arc(e.x + 1.5, e.y + 1.5, 0.55, 0, Math.PI * 2);
        ctx.fill();
        // Heat connection pads on every side, tinted by temperature.
        ctx.fillStyle = heat;
        for (const [px, py, w, h] of [[1.2, 0, 0.6, 0.2], [1.2, 2.8, 0.6, 0.2], [0, 1.2, 0.2, 0.6], [2.8, 1.2, 0.2, 0.6]] as const) ctx.fillRect(e.x + px, e.y + py, w, h);
        break;
      }
      case 'heat-pipe': {
        const hp = e as HeatEntity;
        ctx.fillStyle = '#4a3a2e';
        ctx.fillRect(e.x + 0.3, e.y + 0.3, 0.4, 0.4);
        ctx.fillStyle = this.heatColor(hp.temp);
        ctx.fillRect(e.x + 0.38, e.y + 0.38, 0.24, 0.24);
        const g = this.game();
        ctx.fillStyle = '#4a3a2e';
        for (let d = 0; d < 4; d++) {
          if (!(g.entityAt(e.x + DX[d], e.y + DY[d]) instanceof HeatEntity)) continue;
          if (d === 0) ctx.fillRect(e.x + 0.3, e.y, 0.4, 0.32);
          else if (d === 1) ctx.fillRect(e.x + 0.68, e.y + 0.3, 0.32, 0.4);
          else if (d === 2) ctx.fillRect(e.x + 0.3, e.y + 0.68, 0.4, 0.32);
          else ctx.fillRect(e.x, e.y + 0.3, 0.32, 0.4);
        }
        ctx.fillStyle = this.heatColor(hp.temp);
        for (let d = 0; d < 4; d++) {
          if (!(g.entityAt(e.x + DX[d], e.y + DY[d]) instanceof HeatEntity)) continue;
          if (d === 0) ctx.fillRect(e.x + 0.42, e.y, 0.16, 0.4);
          else if (d === 1) ctx.fillRect(e.x + 0.6, e.y + 0.42, 0.4, 0.16);
          else if (d === 2) ctx.fillRect(e.x + 0.42, e.y + 0.6, 0.16, 0.4);
          else ctx.fillRect(e.x, e.y + 0.42, 0.4, 0.16);
        }
        break;
      }
      case 'heat-exchanger': {
        const hx = e as HeatExchanger;
        this.box(e.x, e.y, s, '#5a4436', '#7e5e48');
        ctx.fillStyle = this.heatColor(hx.temp);
        ctx.fillRect(e.x + 0.3, e.y + 1.2, 1.4, 0.4);
        ctx.fillStyle = '#9aa4ae';
        ctx.fillRect(e.x + 0.85, e.y + 0.2, 0.3, 0.6);
        if (hx.output > 0) {
          const puff = (tick * 0.04 + e.id) % 1;
          ctx.fillStyle = `rgba(230,230,235,${(0.5 * (1 - puff)).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(e.x + 1 + puff * 0.2, e.y + 0.15 - puff * 0.4, 0.12 + puff * 0.18, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'constant-combinator': {
        const c = e as ConstantCombinator;
        ctx.fillStyle = '#5a4a32';
        ctx.fillRect(e.x + 0.12, e.y + 0.12, 0.76, 0.76);
        ctx.fillStyle = '#1e1a14';
        ctx.fillRect(e.x + 0.22, e.y + 0.22, 0.56, 0.36);
        if (c.signals.length) this.drawItem(c.signals[0].item, e.x + 0.5, e.y + 0.4, 0.15);
        ctx.fillStyle = c.signals.length ? '#ff5a5a' : '#6a4a3a';
        ctx.fillRect(e.x + 0.3, e.y + 0.68, 0.4, 0.1);
        break;
      }
      case 'small-lamp': {
        const l = e as SmallLamp;
        ctx.fillStyle = '#5c6066';
        ctx.beginPath();
        ctx.arc(e.x + 0.5, e.y + 0.5, 0.34, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = l.lit ? '#fff2b0' : '#3a3a34';
        ctx.beginPath();
        ctx.arc(e.x + 0.5, e.y + 0.5, 0.24, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      default:
        break;
    }
    // Inserted modules: small coloured squares along the bottom edge.
    for (let i = 0; i < e.modules.length; i++) {
      ctx.fillStyle = ITEMS[e.modules[i]]?.color ?? '#fff';
      ctx.fillRect(e.x + 0.2 + i * 0.3, e.y + s - 0.36, 0.22, 0.22);
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = 0.03;
      ctx.strokeRect(e.x + 0.2 + i * 0.3, e.y + s - 0.36, 0.22, 0.22);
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

  /** Dull grey when cold, through red and orange to bright yellow at 1000°C. */
  private heatColor(temp: number): string {
    const t = Math.max(0, Math.min(1, (temp - NUCLEAR.ambient) / (NUCLEAR.maxTemp - NUCLEAR.ambient)));
    if (t < 0.05) return '#5a5048';
    return `rgb(${Math.round(120 + 135 * Math.min(1, t * 2))},${Math.round(60 + 170 * Math.max(0, t - 0.4))},${Math.round(40 + 60 * Math.max(0, t - 0.8))})`;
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

  private drawRocket(cx: number, baseY: number, built: number, flying: boolean, tick: number) {
    const ctx = this.ctx;
    const h = 3.4 * built;
    const top = baseY - h;
    if (flying) {
      const f = 0.5 + 0.3 * Math.sin(tick * 0.9);
      ctx.fillStyle = 'rgba(255,160,40,0.9)';
      ctx.beginPath();
      ctx.moveTo(cx - 0.35, baseY);
      ctx.lineTo(cx, baseY + 1.2 + f);
      ctx.lineTo(cx + 0.35, baseY);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255,240,180,0.95)';
      ctx.beginPath();
      ctx.moveTo(cx - 0.18, baseY);
      ctx.lineTo(cx, baseY + 0.6 + f * 0.5);
      ctx.lineTo(cx + 0.18, baseY);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = '#e8e8ee';
    ctx.fillRect(cx - 0.35, top + 0.5 * built, 0.7, h - 0.5 * built);
    ctx.fillStyle = '#d8433a';
    ctx.beginPath();
    ctx.moveTo(cx - 0.35, top + 0.5 * built);
    ctx.lineTo(cx, top);
    ctx.lineTo(cx + 0.35, top + 0.5 * built);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#9aa0ac';
    ctx.fillRect(cx - 0.6, baseY - 0.6 * built, 0.25, 0.6 * built);
    ctx.fillRect(cx + 0.35, baseY - 0.6 * built, 0.25, 0.6 * built);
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
