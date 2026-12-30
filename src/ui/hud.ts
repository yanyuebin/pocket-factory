import {
  ACCUMULATOR,
  BALANCE,
  BELT_TYPES,
  BUILD_ORDER,
  canFastReplace,
  CRAFT_RECIPES,
  ENTITIES,
  GOALS,
  INSERTER_TYPES,
  ITEMS,
  MODULE_ITEMS,
  MODULES,
  BEACON,
  CIRCUIT,
  NUCLEAR,
  POLE_SPECS,
  RADAR,
  ROBOPORT,
  TRAIN,
  productivityAllowed,
  RECIPES,
  ROCKET_PART,
  SCIENCE_PACKS,
  SOLAR,
  STEAM,
  TECHS,
} from '../core/data';
import type { Dir, EntityType } from '../core/data';
import { bpCost, encodeBlueprint, rotateBlueprint } from '../core/blueprint';
import type { Blueprint } from '../core/blueprint';
import {
  Assembler,
  Belt,
  Chest,
  Entity,
  Furnace,
  Generator,
  Inserter,
  Lab,
  MiningDrill,
  BurnerDrill,
  Splitter,
  Underground,
  RocketSilo,
  SolarPanel,
  Accumulator,
  Beacon,
  Boiler,
  ConstantCombinator,
  HeatEntity,
  HeatExchanger,
  HeatPipe,
  NuclearReactor,
  OffshorePump,
  Radar,
  Rail,
  Roboport,
  LogisticChest,
  SmallLamp,
  SteamEngine,
  SteamTurbine,
  TrainStop,
  STATUS_TEXT,
} from '../core/entities';
import { CIRCUIT_OPS, COND_TYPES, WIRE_TYPES } from '../core/circuit';
import type { CircuitOp } from '../core/circuit';
import { Game } from '../core/game';
import type { AlertKind, UpgradeMode } from '../core/game';
import { TRAIN_STATE_TEXT } from '../core/trains';
import type { CarKind, Train, WaitCondition } from '../core/trains';
import { OBSTACLE_LOOT, OBSTACLE_NAME, Terrain } from '../core/world';
import type { InputHandlers } from '../input/input';
import type { Overlay } from '../render/renderer';

export type Tool =
  | { kind: 'hand' }
  | { kind: 'build'; type: EntityType }
  | { kind: 'vehicle'; car: CarKind }
  | { kind: 'wire'; from: Entity | null }
  | { kind: 'delete' }
  | { kind: 'decon' }
  | { kind: 'upgrade' }
  | { kind: 'bp-select' }
  | { kind: 'paste'; bp: Blueprint };
type Panel = 'none' | 'inventory' | 'entity' | 'menu' | 'research' | 'blueprints' | 'stats' | 'alerts' | 'train';

const WAIT_TEXT: Record<WaitCondition, string> = { full: '装满', empty: '卸空', time: '等待' };
const VEHICLES: CarKind[] = ['locomotive', 'cargo-wagon'];

const ALERT_TEXT: Record<AlertKind, string> = {
  'no-power': '⚡ 没电 / 未接入电网',
  'no-fuel': '🔥 缺少燃料',
  depleted: '⛏ 矿已采完',
  blocked: '🚧 输出堵塞',
  'rocket-ready': '🚀 火箭已就绪',
};
const STATS_WINDOWS: [number, string][] = [
  [6, '1 分钟'],
  [60, '10 分钟'],
  [360, '1 小时'],
];

function rate(n: number): string {
  return n >= 100 ? Math.round(n).toString() : n >= 10 ? n.toFixed(1) : n.toFixed(2);
}

/** Inline SVG sparkline. */
function sparkline(values: number[], color: string): string {
  const max = Math.max(...values, 1e-9);
  const w = 64;
  const h = 18;
  const pts = values.map((v, i) => `${((i / Math.max(1, values.length - 1)) * w).toFixed(1)},${(h - (v / max) * (h - 2) - 1).toFixed(1)}`).join(' ');
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline fill="none" stroke="${color}" stroke-width="1.5" points="${pts}"/></svg>`;
}

/** 1x1 buildings that can be laid continuously by dragging. */
const DRAG_TYPES = new Set<EntityType>([...BELT_TYPES, ...INSERTER_TYPES, 'rail']);
/** Items offered as splitter / filter-inserter filters: every item (raw materials first, buildings last). */
const FILTER_ITEMS = Object.keys(ITEMS);

/** "+20%" style percentage. */
function pct(f: number): string {
  const v = Math.round(f * 100);
  return `${v >= 0 ? '+' : ''}${v}%`;
}

export interface HudActions {
  save(): void;
  newGame(): void;
  /** Center the camera on a world position. */
  focus(x: number, y: number): void;
  /** Open the full-screen map. */
  openMap(): void;
}

const DIR_NAMES = ['↑', '→', '↓', '←'];

const TOOL_LABEL: Record<EntityType, string> = {
  belt: '传送带',
  'fast-belt': '高速带',
  'express-belt': '极速带',
  splitter: '分流器',
  underground: '地下带',
  'fast-underground': '高速地下',
  'express-underground': '极速地下',
  inserter: '机械臂',
  'long-inserter': '长臂',
  'filter-inserter': '过滤臂',
  'stack-inserter': '堆叠臂',
  'steel-furnace': '钢炉',
  'electric-furnace': '电炉',
  'assembler-3': '组装机3',
  'fast-inserter': '快速臂',
  'burner-drill': '燃料钻',
  'electric-drill': '电钻',
  furnace: '石炉',
  chest: '铁箱',
  'steel-chest': '钢箱',
  assembler: '组装机',
  'assembler-2': '组装机2',
  generator: '发电机',
  pole: '电线杆',
  'medium-pole': '中杆',
  'big-pole': '大杆',
  substation: '配电站',
  'solar-panel': '太阳能',
  accumulator: '蓄电池',
  lab: '研究中心',
  pumpjack: '抽油机',
  refinery: '炼油厂',
  'chemical-plant': '化工厂',
  'rocket-silo': '发射井',
  beacon: '插件塔',
  'offshore-pump': '抽水机',
  boiler: '锅炉',
  'steam-engine': '蒸汽机',
  radar: '雷达',
  roboport: '指令平台',
  'passive-provider-chest': '被动供货',
  'active-provider-chest': '主动供货',
  'storage-chest': '仓储箱',
  'requester-chest': '请求箱',
  rail: '铁轨',
  'train-stop': '火车站',
  'constant-combinator': '常量运算',
  'small-lamp': '小灯',
  centrifuge: '离心机',
  'nuclear-reactor': '反应堆',
  'heat-pipe': '热管',
  'heat-exchanger': '换热器',
  'steam-turbine': '蒸汽轮机',
};

const ROLE_TEXT: Record<string, string> = {
  passive: '被动供货箱：机器人会从这里取货，送给请求箱或建设用。',
  active: '主动供货箱：放进来的物品会被机器人主动搬到仓储箱。',
  storage: '仓储箱：存放主动供货箱、拆除或多余的物品；也会被当作货源。',
  requester: '请求箱：设置需要的物品和数量，机器人会从供货箱/仓储箱补货。',
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function icon(id: string, cls = ''): string {
  const d = ITEMS[id];
  if (!d) return '';
  return `<span class="ico ico-${d.shape} ${cls}" style="--c:${d.color}">${esc(d.short)}</span>`;
}

function fmt(n: number): string {
  return n >= 10000 ? `${(n / 1000).toFixed(0)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function watts(w: number): string {
  return w >= 1e6 ? `${(w / 1e6).toFixed(2)} MW` : `${Math.round(w / 1e3)} kW`;
}

function packsHtml(packs: Record<string, number>): string {
  return Object.entries(packs)
    .map(([id, n]) => `${icon(id, 'tiny')}${n > 1 ? `×${n}` : ''}`)
    .join(' ');
}

export class Hud {
  tool: Tool = { kind: 'hand' };
  dir: Dir = 1;
  panel: Panel = 'none';
  selected: Entity | null = null;
  overlay: Overlay = { ghost: null, selected: null, deleteMode: false, showPower: false, bpPreview: null, selectRect: null, train: null, wireFrom: null };

  private top: HTMLElement;
  private status: HTMLElement;
  private sheet: HTMLElement;
  private toolbar: HTMLElement;
  private toasts: HTMLElement;
  private sigs = new Map<HTMLElement, string>();
  private lastRefresh = 0;
  readonly minimapCanvas: HTMLCanvasElement;
  showMinimap = localStorage.getItem('pf-minimap') !== '0';
  private statsWindow = 6;
  private statsTab: 'items' | 'power' = 'items';
  private alertCache = new Map<AlertKind, Entity[]>();
  private lastAlertScan = 0;
  private dragLast: [number, number] | null = null;
  private upgradeMode: UpgradeMode = localStorage.getItem('pf-upgrade-mode') === 'max' ? 'max' : 'next';
  /** Requester chest: item picker for a new request is open. */
  private pickingRequest = false;
  /** Item picker open for a circuit condition signal or a new constant combinator signal. */
  private picking: 'cond' | 'const' | null = null;
  private selectedTrain: Train | null = null;

  constructor(
    private root: HTMLElement,
    private game: () => Game,
    private actions: HudActions,
  ) {
    root.innerHTML = `
      <div id="top"></div>
      <canvas id="minimap" hidden></canvas>
      <div id="status"></div>
      <div id="toasts"></div>
      <div id="sheet" hidden></div>
      <div id="toolbar"></div>`;
    this.top = root.querySelector('#top')!;
    this.minimapCanvas = root.querySelector('#minimap')!;
    this.minimapCanvas.hidden = !this.showMinimap;
    this.status = root.querySelector('#status')!;
    this.sheet = root.querySelector('#sheet')!;
    this.toolbar = root.querySelector('#toolbar')!;
    this.toasts = root.querySelector('#toasts')!;
    root.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!el) return;
      const g = this.game();
      g.undoBegin();
      try {
        this.act(el.dataset.act!, el.dataset);
      } finally {
        g.undoEnd();
      }
    });
    this.refresh(true);
  }

  // ------------------------------------------------------------------ public

  /** Show/hide the corner minimap. Returns the new state. */
  toggleMinimap(): boolean {
    this.showMinimap = !this.showMinimap;
    this.minimapCanvas.hidden = !this.showMinimap;
    localStorage.setItem('pf-minimap', this.showMinimap ? '1' : '0');
    return this.showMinimap;
  }

  toast(msg: string) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    this.toasts.appendChild(el);
    while (this.toasts.children.length > 3) this.toasts.firstElementChild!.remove();
    setTimeout(() => el.classList.add('out'), 2200);
    setTimeout(() => el.remove(), 2700);
  }

  setTool(tool: Tool) {
    this.tool = tool;
    this.overlay.deleteMode = tool.kind === 'delete';
    this.overlay.wireFrom = tool.kind === 'wire' ? tool.from : null;
    this.overlay.selectRect = null;
    if (tool.kind !== 'paste') this.overlay.bpPreview = null;
    if (tool.kind !== 'hand' && this.panel !== 'none') this.closePanel();
    this.refresh(true);
  }

  rotateTool() {
    const t = this.tool;
    if (t.kind === 'paste') {
      t.bp = rotateBlueprint(t.bp);
      const p = this.overlay.bpPreview;
      if (p) this.overlay.bpPreview = { bp: t.bp, x: p.x, y: p.y };
      this.refresh(true);
      return;
    }
    if (this.selected && this.panel === 'entity' && ENTITIES[this.selected.type].rotatable) {
      this.game().rotate(this.selected);
      return;
    }
    this.dir = ((this.dir + 1) % 4) as Dir;
    if (this.overlay.ghost) this.overlay.ghost.dir = this.dir;
    this.refresh(true);
  }

  closePanel() {
    this.panel = 'none';
    this.selected = null;
    this.overlay.selected = null;
    this.selectedTrain = null;
    this.overlay.train = null;
    this.refresh(true);
  }

  /** Full-screen celebration after the first rocket launch. */
  showVictory() {
    const g = this.game();
    const minutes = Math.floor(g.tick / 3600);
    const total = Object.entries(g.produced)
      .filter(([id]) => ITEMS[id])
      .reduce((s, [, n]) => s + n, 0);
    const el = document.createElement('div');
    el.className = 'victory';
    el.innerHTML = `<div class="victory-card">
      <div class="victory-rocket">🚀</div>
      <h2>火箭发射成功！</h2>
      <p>你从一块石头开始，建起了能把火箭送上天的工厂。</p>
      <div class="stats"><span class="stat">⏱ ${minutes} 分钟</span><span class="stat">🏭 ${g.entities.size} 个建筑</span>
        <span class="stat">📦 累计生产 ${fmt(total)} 个物品</span><span class="stat">🔬 ${g.researched.size}/${Object.values(TECHS).filter((t) => !t.infinite).length} 项研究</span></div>
      <button class="wide" data-act="victory-close">继续建造</button></div>`;
    this.root.appendChild(el);
  }

  /** Called every animation frame. */
  frame(now: number) {
    const g = this.game();
    while (g.events.length) this.toast(g.events.shift()!);
    if (g.victory) {
      // Celebrate once the launch animation (game time) has finished.
      const launching = [...g.entities.values()].some((e) => e instanceof RocketSilo && e.launchTicks > 0);
      if (!launching) {
        g.victory = false;
        this.showVictory();
      }
    }
    if (this.selected && !g.entities.has(this.selected.id)) this.closePanel();
    else if (this.selectedTrain && !g.trains.trains.includes(this.selectedTrain)) this.closePanel();
    else if (this.selected && g.entities.get(this.selected.id) !== this.selected) {
      // Replaced in place (upgrade): follow the new entity.
      this.selected = this.overlay.selected = g.entities.get(this.selected.id)!;
      this.refresh(true);
    }
    const t = this.tool;
    this.overlay.showPower =
      (t.kind === 'build' && !!ENTITIES[t.type].power) || (this.selected !== null && !!ENTITIES[this.selected.type].power);
    if (now - this.lastAlertScan > 1000) {
      this.lastAlertScan = now;
      this.alertCache = g.alerts();
    }
    if (now - this.lastRefresh > 150) {
      this.lastRefresh = now;
      this.refresh(false);
    }
    this.updateBars();
  }

  // ------------------------------------------------------------------ input

  readonly handlers: InputHandlers = {
    onTap: (wx, wy) => {
      const g = this.game();
      g.undoBegin();
      this.tap(Math.floor(wx), Math.floor(wy));
      g.undoEnd();
    },
    onLongPress: (wx, wy) => {
      const e = this.game().entityAt(Math.floor(wx), Math.floor(wy));
      if (e) this.pipette(e);
    },
    onDragStart: (wx, wy) => {
      const t = this.tool;
      const tx = Math.floor(wx);
      const ty = Math.floor(wy);
      if (t.kind === 'bp-select' || t.kind === 'decon' || t.kind === 'upgrade') {
        this.overlay.selectRect = { x0: tx, y0: ty, x1: tx, y1: ty, mode: t.kind === 'bp-select' ? 'copy' : t.kind };
        return true;
      }
      if (t.kind === 'paste') {
        this.movePreview(tx, ty);
        return true;
      }
      const drag = t.kind === 'delete' || (t.kind === 'build' && DRAG_TYPES.has(t.type));
      if (!drag) return false;
      this.game().undoBegin();
      this.dragLast = [tx, ty];
      this.applyDragAt(tx, ty, null);
      return true;
    },
    onDragMove: (wx, wy) => {
      const tx = Math.floor(wx);
      const ty = Math.floor(wy);
      if (this.overlay.selectRect) {
        this.overlay.selectRect.x1 = tx;
        this.overlay.selectRect.y1 = ty;
        return;
      }
      if (this.tool.kind === 'paste') {
        this.movePreview(tx, ty);
        return;
      }
      if (!this.dragLast) return;
      // Walk tile by tile so fast swipes leave no gaps.
      while (this.dragLast && (this.dragLast[0] !== tx || this.dragLast[1] !== ty)) {
        const [lx, ly]: [number, number] = this.dragLast;
        const ddx = tx - lx;
        const ddy = ty - ly;
        let d: Dir;
        if (Math.abs(ddx) >= Math.abs(ddy)) d = ddx > 0 ? 1 : 3;
        else d = ddy > 0 ? 2 : 0;
        const nx: number = lx + (d === 1 ? 1 : d === 3 ? -1 : 0);
        const ny: number = ly + (d === 2 ? 1 : d === 0 ? -1 : 0);
        this.applyDragAt(nx, ny, d);
        if (this.dragLast) this.dragLast = [nx, ny];
      }
      this.updateGhost(tx, ty);
    },
    onDragEnd: () => {
      this.dragLast = null;
      this.overlay.ghost = null;
      const g = this.game();
      const r = this.overlay.selectRect;
      if (r) {
        this.overlay.selectRect = null;
        if (r.mode === 'decon') {
          g.undoBegin();
          const res = g.deconstructArea(r.x0, r.y0, r.x1, r.y1);
          g.undoEnd();
          this.toast(
            res.failed
              ? `已拆除 ${res.removed} 个，${res.failed} 个因背包已满未拆除`
              : `已拆除 ${res.removed} 个建筑${res.cleared ? `，清除 ${res.cleared} 处树/石头/悬崖` : ''}（可点 ↶ 撤销拆除）`,
          );
        } else if (r.mode === 'upgrade') {
          g.undoBegin();
          this.markUpgrades(r.x0, r.y0, r.x1, r.y1);
          g.undoEnd();
        } else {
          this.finishSelection(r.x0, r.y0, r.x1, r.y1);
        }
      }
      g.undoEnd();
    },
    onDragCancel: () => {
      // A second finger joined to pan/zoom: drop the half-drawn box; belts already laid stay (one undo step).
      this.dragLast = null;
      this.overlay.ghost = null;
      this.overlay.selectRect = null;
      this.game().undoEnd();
    },
    onPress: (wx, wy) => this.updateGhost(Math.floor(wx), Math.floor(wy)),
    onRelease: () => (this.overlay.ghost = null),
  };

  private movePreview(tx: number, ty: number) {
    if (this.tool.kind !== 'paste') return;
    const bp = this.tool.bp;
    this.overlay.bpPreview = { bp, x: tx - Math.floor(bp.w / 2), y: ty - Math.floor(bp.h / 2) };
    this.refresh(false);
  }

  private markUpgrades(x0: number, y0: number, x1: number, y1: number) {
    const g = this.game();
    const res = g.markUpgradeArea(x0, y0, x1, y1, this.upgradeMode);
    if (res.marked) this.toast(`已标记 ${res.marked} 个建筑待升级，无人机会用背包里的物品自动替换`);
    else if (res.cleared) this.toast(`已取消 ${res.cleared} 个升级标记`);
    else this.toast('这里没有可升级的建筑（需要先研究更高级的版本）');
  }

  private finishSelection(x0: number, y0: number, x1: number, y1: number) {
    const bp = this.game().createBlueprint(x0, y0, x1, y1);
    if (!bp) {
      this.toast('框选区域内没有建筑');
      return;
    }
    this.toast(`已保存${bp.name}（${bp.w}x${bp.h}，${bp.entities.length} 个建筑）。点击或拖动地图摆放，然后点 ✔ 放置`);
    this.setTool({ kind: 'paste', bp });
  }

  private updateGhost(tx: number, ty: number) {
    const t = this.tool;
    if (t.kind !== 'build') {
      this.overlay.ghost = null;
      return;
    }
    const [x, y] = Game.anchor(t.type, tx, ty);
    const g = this.game();
    const existing = g.entityAt(tx, ty);
    const ok =
      !g.canPlace(t.type, x, y) ||
      (existing?.type === t.type && ENTITIES[t.type].rotatable) ||
      (!!existing && !g.replaceError(existing, t.type));
    this.overlay.ghost = { type: t.type, x, y, dir: this.dir, ok };
  }

  private applyDragAt(tx: number, ty: number, moveDir: Dir | null) {
    const g = this.game();
    const t = this.tool;
    if (t.kind === 'delete') {
      const e = g.entityAt(tx, ty);
      if (e && !g.remove(e)) {
        this.dragLast = null; // stop the swipe instead of repeating the "backpack full" message
        return;
      }
      const gh = g.ghostAt(tx, ty);
      if (gh) g.removeGhost(gh);
      return;
    }
    if (t.kind !== 'build') return;
    if (t.type === 'rail') {
      // Each new tile is linked to the one the finger came from; crossing an existing rail makes a junction.
      const back = moveDir !== null ? (((moveDir + 2) % 4) as Dir) : undefined;
      const existing = g.entityAt(tx, ty);
      if (existing instanceof Rail) {
        if (back !== undefined) g.linkRails(existing, back);
        return;
      }
      if (existing) return;
      const res = g.place('rail', tx, ty, 0, true, undefined, back);
      if (typeof res === 'string' && g.player.count('rail') < 1) {
        this.toast(res);
        this.dragLast = null;
      }
      return;
    }
    if (BELT_TYPES.has(t.type) && moveDir !== null) {
      this.dir = moveDir;
      // Turn the previous belt so the line connects around corners.
      const prev = this.dragLast && g.entityAt(this.dragLast[0], this.dragLast[1]);
      if (prev instanceof Belt) g.rotate(prev, moveDir);
    }
    const existing = g.entityAt(tx, ty);
    if (existing) {
      // Dragging over another tier of the same building swaps it in place (fast replace).
      if (canFastReplace(existing.type, t.type)) {
        const err = g.replaceEntity(existing, t.type);
        if (err && g.player.count(t.type) < 1) {
          this.toast(err);
          this.dragLast = null;
          return;
        }
      }
      const now = g.entityAt(tx, ty);
      if (now instanceof Belt && BELT_TYPES.has(t.type)) g.rotate(now, this.dir);
      return;
    }
    const res = g.place(t.type, tx, ty, this.dir);
    if (typeof res === 'string' && g.player.count(t.type) < 1) {
      this.toast(res);
      this.dragLast = null;
    }
  }

  private tap(tx: number, ty: number) {
    const g = this.game();
    const t = this.tool;
    const e = g.entityAt(tx, ty);
    if (t.kind === 'paste') {
      this.movePreview(tx, ty);
      return;
    }
    if (t.kind === 'bp-select') {
      this.finishSelection(tx, ty, tx, ty);
      return;
    }
    if (t.kind === 'upgrade') {
      this.markUpgrades(tx, ty, tx, ty);
      return;
    }
    if (t.kind === 'vehicle') {
      const res = g.placeTrainCar(t.car, tx, ty, this.dir);
      if (typeof res === 'string') this.toast(res);
      else if (g.player.count(t.car) === 0) this.setTool({ kind: 'hand' });
      return;
    }
    if (t.kind === 'wire') {
      if (!e) {
        this.setTool({ kind: 'wire', from: null });
        return;
      }
      if (!WIRE_TYPES.has(e.type)) {
        this.toast('只能连接箱子、传送带、机械臂、常量运算器和小灯');
        return;
      }
      if (!t.from || !g.entities.has(t.from.id) || t.from === e) {
        this.setTool({ kind: 'wire', from: t.from === e ? null : e });
        return;
      }
      const res = g.toggleWire(t.from, e);
      this.toast(res.msg);
      // Keep wiring from the building just reached, like dragging a wire along.
      this.setTool({ kind: 'wire', from: res.ok ? e : t.from });
      return;
    }
    const train = g.trains.trainAt(tx, ty);
    if (train && (t.kind === 'hand' || t.kind === 'build')) {
      this.selectTrain(train);
      return;
    }
    if (t.kind === 'delete') {
      if (train) {
        if (g.trains.remove(train)) this.toast('已拆除火车');
        return;
      }
      if (e) {
        if (g.remove(e)) this.toast(`已拆除 ${ENTITIES[e.type].name}`);
      } else {
        const gh = g.ghostAt(tx, ty);
        if (gh) g.removeGhost(gh);
      }
      return;
    }
    if (t.kind === 'build') {
      if (e && e.type === t.type && ENTITIES[t.type].rotatable && !(e instanceof Underground)) {
        g.rotate(e);
        this.dir = e.dir;
        return;
      }
      if (e && canFastReplace(e.type, t.type)) {
        const err = g.replaceEntity(e, t.type);
        if (err) this.toast(err);
        return;
      }
      if (e) {
        this.select(e);
        return;
      }
      const [x, y] = Game.anchor(t.type, tx, ty);
      const res = g.place(t.type, x, y, this.dir);
      if (typeof res === 'string') this.toast(res);
      else {
        if (res instanceof Underground) this.toast(res.mode === 'in' ? '地下传送带入口：在前方 5 格内再放一个作为出口' : '地下传送带出口已连接');
        if (g.player.count(t.type) === 0) this.setTool({ kind: 'hand' });
      }
      return;
    }
    if (e) {
      this.select(e);
      return;
    }
    if (g.manual && g.manual.x === tx && g.manual.y === ty) {
      g.manual = null;
      return;
    }
    if (!g.isCharted(tx, ty)) {
      this.toast('这里还没探索：把画面停在黑色区域边上会慢慢探开（也可以建雷达）');
      return;
    }
    if (g.setManualMine(tx, ty)) {
      const ob = g.world.obstacle(tx, ty);
      this.toast(ob !== null ? `开始清除${OBSTACLE_NAME[ob]}` : `开始手动采集 ${ITEMS[g.world.resourceItem(tx, ty)!].name}（采 ${BALANCE.manualMineBatch} 个后自动停）`);
      return;
    }
    if (this.panel !== 'none') this.closePanel();
  }

  private select(e: Entity) {
    this.selected = e;
    this.overlay.selected = e;
    this.selectedTrain = null;
    this.overlay.train = null;
    this.panel = 'entity';
    this.pickingRequest = false;
    this.picking = null;
    if (this.tool.kind !== 'hand') this.tool = { kind: 'hand' };
    this.refresh(true);
  }

  private selectTrain(t: Train) {
    this.selected = null;
    this.overlay.selected = null;
    this.selectedTrain = t;
    this.overlay.train = t;
    this.panel = 'train';
    if (this.tool.kind !== 'hand') this.tool = { kind: 'hand' };
    this.refresh(true);
  }

  /** Pick the building type (and direction) of an existing entity as the build tool. */
  private pipette(e: Entity) {
    const g = this.game();
    if (!g.player.count(e.type) && !g.isUnlocked(e.type)) {
      this.toast(`还没有解锁${ENTITIES[e.type].name}`);
      return;
    }
    this.dir = e.dir;
    this.setTool({ kind: 'build', type: e.type });
    this.toast(`吸管：${ENTITIES[e.type].name}${ENTITIES[e.type].rotatable ? ` ${DIR_NAMES[e.dir]}` : ''}`);
  }

  // ------------------------------------------------------------------ actions

  private act(act: string, data: DOMStringMap) {
    const g = this.game();
    const e = this.selected;
    switch (act) {
      case 'tool-hand':
        this.setTool({ kind: 'hand' });
        break;
      case 'tool-build': {
        const type = data.type as EntityType;
        if (this.tool.kind === 'build' && this.tool.type === type) this.setTool({ kind: 'hand' });
        else if (g.player.count(type) < 1) {
          const n = g.craftableCount(type, 1);
          if (n > 0 && g.craft(type)) this.toast(`背包里没有${ITEMS[type].name}，已加入制造队列`);
          else this.toast(`没有${ITEMS[type].name}，材料也不够`);
        } else this.setTool({ kind: 'build', type });
        break;
      }
      case 'tool-delete':
        this.setTool(this.tool.kind === 'delete' ? { kind: 'hand' } : { kind: 'delete' });
        break;
      case 'tool-decon':
        this.setTool(this.tool.kind === 'decon' ? { kind: 'hand' } : { kind: 'decon' });
        if (this.tool.kind === 'decon') this.toast('单指拖动框选要拆除的区域（双指平移）');
        break;
      case 'tool-upgrade':
        this.setTool(this.tool.kind === 'upgrade' ? { kind: 'hand' } : { kind: 'upgrade' });
        if (this.tool.kind === 'upgrade') this.toast('单指拖动框选要升级的建筑；再框一次已标记的区域可取消');
        break;
      case 'upgrade-mode':
        this.upgradeMode = this.upgradeMode === 'next' ? 'max' : 'next';
        localStorage.setItem('pf-upgrade-mode', this.upgradeMode);
        break;
      case 'upgrade-one': {
        const to = e && g.upgradeTargetFor(e.type);
        if (!e || !to) break;
        const err = g.replaceEntity(e, to);
        if (err) this.toast(err);
        else {
          this.selected = this.overlay.selected = g.entities.get(e.id) ?? null;
          this.toast(`已升级为${ENTITIES[to].name}`);
        }
        break;
      }
      case 'undo':
        this.toast(g.undo());
        break;
      case 'pipette':
        if (e) this.pipette(e);
        return;
      case 'bp-export': {
        const bp = g.blueprints.find((b) => b.id === Number(data.id));
        if (!bp) break;
        const text = encodeBlueprint(bp);
        navigator.clipboard?.writeText(text).then(
          () => this.toast('蓝图字符串已复制到剪贴板'),
          () => prompt('复制下面的蓝图字符串：', text),
        ) ?? prompt('复制下面的蓝图字符串：', text);
        break;
      }
      case 'bp-import': {
        const text = prompt('粘贴蓝图字符串（以 PF1: 开头）：');
        if (!text) break;
        const bp = g.importBlueprint(text);
        if (bp) {
          this.toast(`已导入${bp.name}（${bp.entities.length} 个建筑）`);
          this.setTool({ kind: 'paste', bp });
          return;
        }
        this.toast('无法识别的蓝图字符串');
        break;
      }
      case 'rotate':
        this.rotateTool();
        break;
      case 'open-inv':
        this.panel = this.panel === 'inventory' ? 'none' : 'inventory';
        this.selected = null;
        this.overlay.selected = null;
        if (this.tool.kind !== 'hand') this.tool = { kind: 'hand' };
        break;
      case 'open-menu':
        this.panel = this.panel === 'menu' ? 'none' : 'menu';
        break;
      case 'close':
        this.closePanel();
        return;
      case 'craft': {
        const n = Number(data.n ?? 1);
        const max = g.craftableCount(data.id!, n);
        if (max <= 0) this.toast('材料不足');
        else g.craft(data.id!, max);
        break;
      }
      case 'cancel-craft':
        g.cancelCrafting();
        break;
      case 'stop-mine':
        g.manual = null;
        break;
      case 'select-item': {
        const def = ITEMS[data.item!];
        if (def?.place) {
          this.panel = 'none';
          this.setTool({ kind: 'build', type: def.place });
          this.toast(`建造：${def.name}（拖动可连续放置 1x1 建筑）`);
        }
        break;
      }
      case 'remove':
        if (e) {
          if (g.remove(e)) this.closePanel();
        }
        return;
      case 'put':
        if (e) {
          const n = g.transferToEntity(e, data.item!, data.n ? Number(data.n) : ITEMS[data.item!].stack);
          if (!n) this.toast('放不进去');
        }
        break;
      case 'take':
        if (e) g.takeFromEntity(e, data.item);
        break;
      case 'take-slot':
        if (e) g.takeSlot(e, data.slot as 'fuel' | 'input');
        break;
      case 'recipe':
        if (e instanceof Assembler) g.setRecipe(e, data.id === e.recipe ? null : data.id!);
        break;
      case 'open-research':
        this.panel = this.panel === 'research' ? 'none' : 'research';
        this.selected = null;
        this.overlay.selected = null;
        if (this.tool.kind !== 'hand') this.tool = { kind: 'hand' };
        break;
      case 'research': {
        const id = data.id!;
        if (id === g.research) {
          g.setResearch(null);
          this.toast('已暂停当前研究');
        } else if (g.researchQueue.includes(id)) {
          g.dequeueResearch(id);
        } else if (!g.research && g.techAvailable(id)) {
          g.setResearch(id);
          this.toast(`开始研究：${TECHS[id].name}（需要研究中心和研究包）`);
        } else if (g.queueResearch(id)) {
          this.toast(`已加入研究队列：${TECHS[id].name}`);
        }
        break;
      }
      case 'open-stats':
        this.panel = this.panel === 'stats' ? 'none' : 'stats';
        this.selected = null;
        this.overlay.selected = null;
        break;
      case 'open-map':
        this.closePanel();
        this.actions.openMap();
        return;
      case 'stats-window':
        this.statsWindow = Number(data.n);
        break;
      case 'stats-tab':
        this.statsTab = data.tab === 'power' ? 'power' : 'items';
        break;
      case 'open-alerts':
        this.panel = this.panel === 'alerts' ? 'none' : 'alerts';
        this.selected = null;
        this.overlay.selected = null;
        break;
      case 'focus': {
        const target = g.entityById(Number(data.id));
        if (target) {
          this.actions.focus(target.x + target.size / 2, target.y + target.size / 2);
          this.select(target);
        }
        return;
      }
      case 'open-bp':
        this.panel = this.panel === 'blueprints' ? 'none' : 'blueprints';
        this.selected = null;
        this.overlay.selected = null;
        break;
      case 'bp-select':
        this.setTool({ kind: 'bp-select' });
        this.toast('单指拖动框选要复制的区域（双指可平移）');
        return;
      case 'bp-use': {
        const bp = g.blueprints.find((b) => b.id === Number(data.id));
        if (bp) {
          this.setTool({ kind: 'paste', bp });
          this.toast('点击或拖动地图摆放蓝图，然后点 ✔ 放置');
        }
        return;
      }
      case 'bp-delete':
        g.deleteBlueprint(Number(data.id));
        break;
      case 'bp-confirm': {
        const p = this.overlay.bpPreview;
        if (!p) {
          this.toast('先点击地图选择放置位置');
          break;
        }
        const r = g.pasteBlueprint(p.bp, p.x, p.y);
        this.toast(`已放置 ${r.placed} 个虚影${r.skipped ? `，${r.skipped} 个位置被占用` : ''}。建造无人机会用背包里的物品自动建造`);
        break;
      }
      case 'bp-cancel':
        this.setTool({ kind: 'hand' });
        return;
      case 'ghosts-cancel':
        g.cancelGhosts();
        break;
      case 'ghosts-craft': {
        let queued = 0;
        for (const [id, n] of Object.entries(g.ghostNeeds())) {
          const missing = n - g.player.count(id);
          if (missing <= 0) continue;
          const r = RECIPES[id];
          const times = Math.ceil(missing / (r?.out[id] ?? 1));
          const can = g.craftableCount(id, times);
          if (can > 0 && g.craft(id, can)) queued += can;
        }
        this.toast(queued ? `已加入 ${queued} 个制造任务` : '材料不足，无法制造缺少的物品');
        break;
      }
      case 'filter':
        if (e instanceof Splitter || e instanceof Inserter) g.setFilter(e, data.item && data.item !== e.filter ? data.item : null);
        break;
      case 'limit':
        if (e instanceof Chest) {
          if (data.n === 'off') g.setChestLimit(e, null);
          else g.setChestLimit(e, (e.limit ?? e.inv.slots) + Number(data.n));
        }
        break;
      case 'launch':
        if (e instanceof RocketSilo) g.launchRocket(e);
        break;
      case 'silo-auto':
        if (e instanceof RocketSilo) e.autoLaunch = !e.autoLaunch;
        break;
      case 'robots-take':
        if (e instanceof Roboport) {
          const n = g.takeRobots(e, data.kind === 'construction' ? 'construction' : 'logistic');
          this.toast(n ? `取回 ${n} 个机器人` : '没有可取回的机器人或背包已满');
        }
        break;
      case 'net-take': {
        const net = e ? g.logistics.networkOf(e) : null;
        if (net && data.item) {
          const n = g.logistics.takeToPlayer(net, data.item);
          this.toast(n ? `从物流网络取出 ${ITEMS[data.item].name} × ${n}` : '背包已满或网络里没有');
        }
        break;
      }
      case 'net-store': {
        const net = e ? g.logistics.networkOf(e) : null;
        if (net && data.item) {
          const n = g.logistics.storeFromPlayer(net, data.item);
          this.toast(n ? `存入物流网络 ${ITEMS[data.item].name} × ${n}` : '仓储箱已满');
        }
        break;
      }
      case 'req-add':
        this.pickingRequest = true;
        break;
      case 'train-fuel': {
        const tr = this.selectedTrain;
        if (!tr || !data.item) break;
        let moved = 0;
        for (const l of tr.locomotives) {
          const room = ITEMS[data.item].stack - (l.burner!.item === data.item ? l.burner!.count : l.burner!.item ? ITEMS[data.item].stack : 0);
          const n = Math.min(room, g.player.count(data.item));
          for (let i = 0; i < n && l.insert(data.item); i++) {
            g.player.remove(data.item, 1);
            moved++;
          }
        }
        if (!moved) this.toast('机车的燃料槽已满或放了别的燃料');
        break;
      }
      case 'train-take': {
        const tr = this.selectedTrain;
        if (!tr || !data.item) break;
        let moved = 0;
        for (const w of tr.wagons) {
          const n = Math.min(w.inv!.count(data.item), g.player.space(data.item));
          if (n > 0) {
            w.inv!.remove(data.item, n);
            g.player.add(data.item, n);
            moved += n;
          }
        }
        if (!moved) this.toast('背包已满');
        break;
      }
      case 'sch-add':
        if (this.selectedTrain && data.name) {
          this.selectedTrain.schedule.push({ station: data.name, wait: 'full', seconds: 30 });
          if (this.selectedTrain.state === 'no-schedule') this.selectedTrain.state = 'depart';
        }
        break;
      case 'sch-del':
        if (this.selectedTrain) {
          const tr = this.selectedTrain;
          tr.schedule.splice(Number(data.i), 1);
          if (tr.index >= tr.schedule.length) tr.index = 0;
        }
        break;
      case 'sch-cond':
        if (this.selectedTrain) {
          const s = this.selectedTrain.schedule[Number(data.i)];
          if (s) s.wait = s.wait === 'full' ? 'empty' : s.wait === 'empty' ? 'time' : 'full';
        }
        break;
      case 'sch-sec':
        if (this.selectedTrain) {
          const s = this.selectedTrain.schedule[Number(data.i)];
          if (s) s.seconds = Math.max(5, Math.min(600, s.seconds + Number(data.n)));
        }
        break;
      case 'sch-go':
        if (this.selectedTrain) g.trains.goTo(this.selectedTrain, Number(data.i));
        break;
      case 'train-manual':
        if (this.selectedTrain) g.trains.setManual(this.selectedTrain, !this.selectedTrain.manual);
        break;
      case 'train-remove':
        if (this.selectedTrain && g.trains.remove(this.selectedTrain)) {
          this.toast('已拆除火车，车厢和货物已放回背包');
          this.closePanel();
          return;
        }
        break;
      case 'stop-rename':
        if (e instanceof TrainStop) {
          const name = prompt('火车站名称：', e.name)?.trim();
          if (name) {
            // Keep schedules pointing at the renamed station.
            for (const tr of g.trains.trains) for (const s of tr.schedule) if (s.station === e.name) s.station = name.slice(0, 30);
            e.name = name.slice(0, 30);
          }
        }
        break;
      case 'tool-vehicle': {
        const car = data.car as CarKind;
        if (this.tool.kind === 'vehicle' && this.tool.car === car) this.setTool({ kind: 'hand' });
        else if (g.player.count(car) < 1) {
          if (g.craftableCount(car, 1) > 0 && g.craft(car)) this.toast(`背包里没有${ITEMS[car].name}，已加入制造队列`);
          else this.toast(`没有${ITEMS[car].name}，材料也不够`);
        } else {
          this.setTool({ kind: 'vehicle', car });
          this.toast(car === 'locomotive' ? '点击铁轨放置机车（⟳ 设置朝向）' : '点击火车前后相邻的铁轨挂上车厢');
        }
        break;
      }
      case 'req-pick':
        if (e instanceof LogisticChest && data.item) g.setRequest(e, data.item, ITEMS[data.item].stack);
        this.pickingRequest = false;
        break;
      case 'tool-wire':
        if (this.tool.kind === 'wire') this.setTool({ kind: 'hand' });
        else if (g.player.count('red-wire') < 1) {
          const n = Math.min(10, g.craftableCount('red-wire', 10));
          if (n > 0 && g.craft('red-wire', n)) this.toast(`背包里没有电路导线，已加入制造队列（${n} 根）`);
          else this.toast('没有电路导线，材料也不够');
        } else {
          this.setTool({ kind: 'wire', from: null });
          this.toast('依次点两个建筑连上导线（箱子/传送带/机械臂/常量运算器/小灯）');
        }
        break;
      case 'wire-cut':
        if (e) {
          let n = 0;
          for (const id of g.circuit.partners(e.id)) {
            const p = g.entities.get(id);
            if (p && g.toggleWire(e, p).ok) n++;
          }
          this.toast(n ? `已断开 ${n} 根导线，导线已收回背包` : '背包已满');
        }
        break;
      case 'cond-signal':
        this.picking = this.picking === 'cond' ? null : 'cond';
        break;
      case 'cond-pick':
        if (e && data.item) g.setCondition(e, { ...(e.cond ?? { op: '<', value: 0 }), signal: data.item });
        this.picking = null;
        break;
      case 'cond-op':
        if (e) {
          const c = e.cond ?? { signal: null, op: '<' as CircuitOp, value: 0 };
          g.setCondition(e, { ...c, op: CIRCUIT_OPS[(CIRCUIT_OPS.indexOf(c.op) + 1) % CIRCUIT_OPS.length] });
        }
        break;
      case 'cond-val':
        if (e) {
          const c = e.cond ?? { signal: null, op: '<' as CircuitOp, value: 0 };
          g.setCondition(e, { ...c, value: c.value + Number(data.n) });
        }
        break;
      case 'cond-input':
        if (e) {
          const c = e.cond ?? { signal: null, op: '<' as CircuitOp, value: 0 };
          const v = Number(prompt('条件数值：', String(c.value)));
          if (Number.isFinite(v)) g.setCondition(e, { ...c, value: v });
        }
        break;
      case 'cond-clear':
        if (e) g.setCondition(e, null);
        break;
      case 'const-add':
        this.picking = this.picking === 'const' ? null : 'const';
        break;
      case 'const-pick':
        if (e instanceof ConstantCombinator && data.item) g.setConstant(e, data.item, 1);
        this.picking = null;
        break;
      case 'const-set':
        if (e instanceof ConstantCombinator && data.item) {
          const cur = e.signals.find((s) => s.item === data.item)?.count ?? 0;
          if (data.n === 'del') g.setConstant(e, data.item, null);
          else if (data.n === 'input') {
            const v = Number(prompt('信号数值：', String(cur)));
            if (Number.isFinite(v)) g.setConstant(e, data.item, v);
          } else g.setConstant(e, data.item, cur + Number(data.n));
        }
        break;
      case 'req-set':
        if (e instanceof LogisticChest && data.item) {
          const cur = e.requests.find((r) => r.item === data.item)?.count ?? 0;
          g.setRequest(e, data.item, data.n === 'del' ? 0 : Math.max(1, cur + Number(data.n)));
        }
        break;
      case 'mod-insert': {
        const err = e && data.item ? g.insertModule(e, data.item) : null;
        if (err) this.toast(err);
        break;
      }
      case 'mod-remove':
        if (e && !g.removeModule(e, Number(data.i))) this.toast('背包已满');
        break;
      case 'victory-close':
        document.querySelector('.victory')?.remove();
        return;
      case 'save':
        this.actions.save();
        this.toast('已保存');
        break;
      case 'new-game':
        if (confirm('开始新游戏？当前进度将被覆盖。')) this.actions.newGame();
        break;
      default:
        break;
    }
    this.refresh(true);
  }

  // ------------------------------------------------------------------ rendering

  private set(el: HTMLElement, html: string) {
    if (this.sigs.get(el) === html) return;
    this.sigs.set(el, html);
    el.innerHTML = html;
  }

  refresh(force: boolean) {
    if (force) this.sigs.clear();
    const g = this.game();
    this.set(this.top, this.renderTop(g));
    // Keep the status chips (and minimap) just below the goal box, however many lines it wraps to.
    const below = `${this.top.offsetTop + this.top.offsetHeight + 4}px`;
    if (this.status.style.top !== below) {
      this.status.style.top = below;
      this.minimapCanvas.style.top = below;
    }
    this.set(this.status, this.renderStatus(g));
    this.set(this.toolbar, this.renderToolbar(g));
    const body = this.panel === 'none' ? '' : this.renderPanel(g);
    this.sheet.hidden = !body;
    this.set(this.sheet, body);
  }

  private updateBars() {
    const g = this.game();
    const values: Record<string, number> = {};
    const job = g.craftQueue[0];
    values.craft = job ? 1 - job.ticks / job.total : 0;
    values.mine = g.manual?.progress ?? 0;
    const e = this.selected;
    if (e instanceof Furnace || e instanceof MiningDrill || e instanceof Assembler || e instanceof Lab || e instanceof RocketSilo) values.ent = e.progress;
    if (e instanceof RocketSilo) values.silo = e.parts / BALANCE.rocketParts;
    if (e instanceof Accumulator) values.acc = e.energy / ACCUMULATOR.capacity;
    if (e instanceof Furnace || e instanceof BurnerDrill || e instanceof Generator || e instanceof Boiler) values.fuel = Math.min(1, e.burner.energy / 4e6);
    if (e instanceof Boiler) {
      values.water = e.water / STEAM.capacity;
      values.steam = e.steam / STEAM.capacity;
    }
    if (e instanceof SteamEngine) values.steam = e.steam / STEAM.capacity;
    if (e instanceof HeatEntity) values.temp = (e.temp - NUCLEAR.ambient) / (NUCLEAR.maxTemp - NUCLEAR.ambient);
    if (e instanceof HeatExchanger) {
      values.water = e.water / STEAM.capacity;
      values.steam = e.steam / STEAM.capacity;
    }
    if (e?.net) values.power = e.net.satisfaction;
    if (g.research) values.research = (g.researchUnits[g.research] ?? 0) / g.techCount(g.research);
    const gi = g.goalIndex();
    if (gi < GOALS.length) values.goal = g.goalProgress(GOALS[gi]);
    for (const bar of document.querySelectorAll<HTMLElement>('[data-bar]')) {
      const v = values[bar.dataset.bar!] ?? 0;
      (bar.firstElementChild as HTMLElement).style.width = `${(v * 100).toFixed(1)}%`;
    }
  }

  private renderTop(g: Game): string {
    const gi = g.goalIndex();
    let goal: string;
    if (gi >= GOALS.length) {
      goal = `<div class="goal done">🏆 全部目标完成！你已经是一名合格的工厂主了</div>`;
    } else {
      const cur = GOALS[gi];
      let count = '';
      if (cur.item || cur.anyOf) count = `${fmt(Math.min(g.goalProduced(cur), cur.count!))}/${fmt(cur.count!)}`;
      else if (cur.launch) count = `${g.launches}/${cur.launch}`;
      else if (cur.tech === '*') count = `${g.researched.size}/${Object.values(TECHS).filter((t) => !t.infinite).length}`;
      else if (cur.tech) count = `${g.researchUnits[cur.tech] ?? 0}/${TECHS[cur.tech].count}`;
      goal = `<div class="goal"><div class="goal-text">🎯 ${gi + 1}/${GOALS.length} ${esc(cur.text)}
             <span class="dim">${count}</span></div>
             <div class="bar" data-bar="goal"><i></i></div></div>`;
    }
    return `${goal}<button class="round" data-act="open-map" aria-label="地图">🗺</button><button class="round" data-act="open-stats" aria-label="统计">📊</button><button class="round" data-act="open-menu" aria-label="菜单">☰</button>`;
  }

  private renderStatus(g: Game): string {
    let html = '';
    if (g.manual) {
      const ob = g.world.obstacle(g.manual.x, g.manual.y);
      const item = ob !== null ? Object.keys(OBSTACLE_LOOT[ob])[0] : g.world.resourceItem(g.manual.x, g.manual.y);
      html += `<div class="chip">${ob === Terrain.Tree ? '🪓 砍树' : ob !== null ? '⛏ 敲碎' : '⛏ 采集'} ${item ? icon(item) : ''}${ob === null ? ` ${g.manual.done ?? 0}/${BALANCE.manualMineBatch}` : ''}<div class="bar small" data-bar="mine"><i></i></div>
        <button data-act="stop-mine">停止</button></div>`;
    }
    if (g.craftQueue.length) {
      const job = g.craftQueue[0];
      const out = Object.keys(RECIPES[job.recipe].out)[0];
      html += `<div class="chip">🔨 ${icon(out)} 队列 ${g.craftQueue.length}<div class="bar small" data-bar="craft"><i></i></div>
        <button data-act="cancel-craft">取消</button></div>`;
    }
    const t = this.tool;
    if (t.kind === 'paste') {
      html += `<div class="chip">📋 ${esc(t.bp.name)} ${t.bp.w}x${t.bp.h}
        <button data-act="rotate">⟳</button><button class="ok" data-act="bp-confirm">✔ 放置</button><button data-act="bp-cancel">✕</button></div>`;
    } else if (t.kind === 'bp-select') {
      html += `<div class="chip">⬚ 拖动框选要复制的区域 <button data-act="bp-cancel">✕</button></div>`;
    } else if (t.kind === 'upgrade') {
      html += `<div class="chip">⬆ 框选升级 · 目标 <button data-act="upgrade-mode">${this.upgradeMode === 'next' ? '下一级' : '最高级'}</button>
        <button data-act="bp-cancel">✕</button></div>`;
    } else if (t.kind === 'wire') {
      html += `<div class="chip">🔌 ${t.from ? `从 ${esc(ENTITIES[t.from.type].name)} 连到…（点另一个建筑；点已连接的可断开）` : '点一个建筑开始连线'}
        <button data-act="tool-hand">✕</button></div>`;
    }
    if (g.ghosts.length) {
      html += `<div class="chip">🛸 待建 ${g.ghosts.length} <button data-act="open-bp">查看</button></div>`;
    }
    if (g.upgrades.size) {
      html += `<div class="chip">⬆ 待升级 ${g.upgrades.size} <button data-act="open-bp">查看</button></div>`;
    }
    let alertCount = 0;
    for (const list of this.alertCache.values()) alertCount += list.length;
    if (alertCount) {
      html += `<div class="chip warn">⚠️ ${alertCount} 个问题 <button data-act="open-alerts">查看</button></div>`;
    }
    return html;
  }

  private renderToolbar(g: Game): string {
    const t = this.tool;
    const btn = (act: string, label: string, active: boolean, extra = '') =>
      `<button class="tool ${active ? 'on' : ''}" data-act="${act}" ${extra}>${label}</button>`;
    let html = btn('tool-hand', '<span class="emoji">✋</span><small>手</small>', t.kind === 'hand');
    for (const type of BUILD_ORDER) {
      const n = g.player.count(type);
      if (!n && !g.isUnlocked(type)) continue;
      html += btn(
        'tool-build',
        `${icon(type)}<small>${TOOL_LABEL[type]}</small><b class="badge ${n ? '' : 'zero'}">${fmt(n)}</b>`,
        t.kind === 'build' && t.type === type,
        `data-type="${type}"`,
      );
    }
    for (const car of VEHICLES) {
      const n = g.player.count(car);
      if (!n && !g.isUnlocked(car)) continue;
      html += btn(
        'tool-vehicle',
        `${icon(car)}<small>${car === 'locomotive' ? '机车' : '车厢'}</small><b class="badge ${n ? '' : 'zero'}">${fmt(n)}</b>`,
        t.kind === 'vehicle' && t.car === car,
        `data-car="${car}"`,
      );
    }
    if (g.player.count('red-wire') || g.isUnlocked('red-wire')) {
      const n = g.player.count('red-wire');
      html += btn('tool-wire', `${icon('red-wire')}<small>导线</small><b class="badge ${n ? '' : 'zero'}">${fmt(n)}</b>`, t.kind === 'wire');
    }
    html += btn('rotate', `<span class="emoji">⟳</span><small>${DIR_NAMES[this.dir]}</small>`, false);
    html += btn('undo', '<span class="emoji">↶</span><small>撤销</small>', false, g.canUndo() ? '' : 'disabled');
    html += btn('tool-delete', '<span class="emoji">🗑</span><small>拆除</small>', t.kind === 'delete');
    html += btn('tool-decon', '<span class="emoji">⬚</span><small>框拆</small>', t.kind === 'decon');
    html += btn('tool-upgrade', '<span class="emoji">⬆</span><small>升级</small>', t.kind === 'upgrade');
    html += btn('open-bp', '<span class="emoji">📋</span><small>蓝图</small>', this.panel === 'blueprints' || t.kind === 'paste' || t.kind === 'bp-select');
    html += btn('open-research', `<span class="emoji">🔬</span><small>研究</small>${g.research ? '<b class="badge">…</b>' : ''}`, this.panel === 'research');
    html += btn('open-inv', '<span class="emoji">🎒</span><small>背包</small>', this.panel === 'inventory');
    return html;
  }

  private renderPanel(g: Game): string {
    if (this.panel === 'inventory') return this.renderInventory(g);
    if (this.panel === 'menu') return this.renderMenu(g);
    if (this.panel === 'research') return this.renderResearch(g);
    if (this.panel === 'blueprints') return this.renderBlueprints(g);
    if (this.panel === 'stats') return this.renderStats(g);
    if (this.panel === 'alerts') return this.renderAlerts();
    if (this.panel === 'entity' && this.selected) return this.renderEntity(g, this.selected);
    if (this.panel === 'train' && this.selectedTrain) return this.renderTrain(g, this.selectedTrain);
    return '';
  }

  private renderStats(g: Game): string {
    const tabs = `<div class="tabs">
      <button class="${this.statsTab === 'items' ? 'on' : ''}" data-act="stats-tab" data-tab="items">物品</button>
      <button class="${this.statsTab === 'power' ? 'on' : ''}" data-act="stats-tab" data-tab="power">电力</button></div>`;
    if (this.statsTab === 'power') {
      let nets = '';
      g.power.nets.forEach((n, i) => {
        const pct = Math.round(n.satisfaction * 100);
        nets += `<div class="card net"><b>电网 ${i + 1}</b> <span class="${pct < 100 ? 'bad' : 'good'}">满足率 ${pct}%</span>
          <div class="dim">发电能力 ${watts(n.capacity)} · 用电 ${watts(n.lastDemand)} · 实际供电 ${watts(n.lastSupplied)}</div>
          ${n.solars.length ? `<div class="dim">☀️ 太阳能 ${n.solars.length} 块，当前 ${watts(n.solarOutput)}</div>` : ''}
          ${n.accumulators.length ? `<div class="dim">🔋 蓄电池 ${n.accumulators.length} 个，储能 ${(n.storedEnergy() / 1e6).toFixed(1)}/${((n.accumulators.length * ACCUMULATOR.capacity) / 1e6).toFixed(0)} MJ，${n.storageFlow >= 0 ? '充电' : '放电'} ${watts(Math.abs(n.storageFlow))}</div>` : ''}
          <div class="dim">${n.generators.length} 台发电机 · ${n.consumers.length} 台用电设备 · ${n.poles.length} 根电线杆</div></div>`;
      });
      const day = g.daylight();
      const clock = day >= 1 ? '☀️ 白天' : day <= 0 ? '🌙 夜晚' : '🌗 黄昏/黎明';
      return `${this.head('统计', `<span class="dim">${clock}（日照 ${Math.round(day * 100)}%）</span>`)}${tabs}${nets || '<div class="dim">还没有电网。建造发电机和电线杆后这里会显示用电情况。</div>'}`;
    }
    const windows = STATS_WINDOWS.map(([n, label]) => `<button class="${this.statsWindow === n ? 'on' : ''}" data-act="stats-window" data-n="${n}">${label}</button>`).join('');
    const rates = g.stats.rates(this.statsWindow);
    const rows = Object.entries(rates)
      .filter(([id, r]) => ITEMS[id] && (r.prod > 0.001 || r.cons > 0.001))
      .sort((a, b) => b[1].prod - a[1].prod);
    let body = '';
    for (const [id, r] of rows) {
      const net = r.prod - r.cons;
      body += `<div class="srow">${icon(id)}<span class="sname">${esc(ITEMS[id].name)}</span>
        <span class="num good">+${rate(r.prod)}</span><span class="num bad">−${rate(r.cons)}</span>
        <span class="num ${net >= 0 ? 'good' : 'bad'}">${net >= 0 ? '+' : ''}${rate(net)}</span>
        ${sparkline(g.stats.series(id, this.statsWindow, 12), ITEMS[id].color)}</div>`;
    }
    return `${this.head('统计', '<span class="dim">每分钟</span>')}${tabs}<div class="tabs small">${windows}</div>
      <div class="srow shead"><span></span><span class="sname">物品</span><span class="num">产出</span><span class="num">消耗</span><span class="num">净值</span><span class="spark-h">趋势</span></div>
      ${body || '<div class="dim">还没有数据，工厂运转一会儿再来看看。</div>'}`;
  }

  private renderAlerts(): string {
    let body = '';
    for (const [kind, list] of this.alertCache) {
      body += `<div class="section">${ALERT_TEXT[kind]}（${list.length}）</div><div class="slots">`;
      for (const e of list.slice(0, 12)) {
        body += `<button class="slot" data-act="focus" data-id="${e.id}">${icon(e.type)}<small>📍 ${esc(ENTITIES[e.type].name)}</small></button>`;
      }
      if (list.length > 12) body += `<span class="dim">…还有 ${list.length - 12} 个</span>`;
      body += '</div>';
    }
    return `${this.head('警报', '<span class="dim">点击定位</span>')}${body || '<div class="dim">一切正常 👍</div>'}`;
  }

  private renderBlueprints(g: Game): string {
    const costHtml = (bag: Record<string, number>) =>
      Object.entries(bag)
        .map(([id, n]) => `<span class="stat">${icon(id, 'tiny')}${n}</span>`)
        .join(' ');
    let list = '';
    for (const bp of g.blueprints) {
      list += `<div class="card bp">
        <div><b>${esc(bp.name)}</b> <span class="dim">${bp.w}x${bp.h} · ${bp.entities.length} 个建筑</span></div>
        <div class="stats">${costHtml(bpCost(bp.entities))}</div>
        <div class="row"><button class="wide" data-act="bp-use" data-id="${bp.id}">使用</button><button class="wide" data-act="bp-export" data-id="${bp.id}">导出</button><button class="wide danger" data-act="bp-delete" data-id="${bp.id}">删除</button></div></div>`;
    }
    const needs = g.ghostNeeds();
    const planned = [g.ghosts.length ? `虚影 ${g.ghosts.length} 个` : '', g.upgrades.size ? `升级 ${g.upgrades.size} 处` : ''].filter(Boolean).join('、');
    const ghosts = planned
      ? `<div class="section">待建造：${planned}（无人机会从背包取物品自动完成）</div>
         <div class="stats">${Object.entries(needs)
           .map(([id, n]) => `<span class="stat">${icon(id, 'tiny')}${Math.min(g.player.count(id), n)}/${n}</span>`)
           .join(' ')}</div>
         <div class="row"><button class="wide" data-act="ghosts-craft">🔨 制造缺少的物品</button><button class="wide danger" data-act="ghosts-cancel">全部取消</button></div>`
      : '';
    return `${this.head('蓝图', `<span class="dim">${g.blueprints.length}/${BALANCE.maxBlueprints}</span>`)}
      <div class="row"><button class="wide" data-act="bp-select">⬚ 框选新蓝图</button><button class="wide" data-act="bp-import">📥 导入字符串</button></div>
      ${ghosts}
      <div class="section">蓝图库</div>${list || '<div class="dim">还没有蓝图。点“框选新蓝图”，单指拖动框住一片建筑即可复制。</div>'}`;
  }

  private head(title: string, extra = ''): string {
    return `<div class="sheet-head"><b>${title}</b>${extra}<span class="sp"></span><button class="round" data-act="close" aria-label="关闭">✕</button></div>`;
  }

  private renderInventory(g: Game): string {
    let recipes = '';
    for (const r of CRAFT_RECIPES) {
      if (!g.isUnlocked(r.id)) continue;
      const out = Object.keys(r.out)[0];
      const can = g.craftableCount(r.id, 99);
      const ing = Object.entries(r.in)
        .map(([id, n]) => `${icon(id, 'tiny')}${n}`)
        .join(' ');
      recipes += `<div class="card ${can ? '' : 'off'}">
        <button class="card-main" data-act="craft" data-id="${r.id}" data-n="1">${icon(out)}<span>${esc(r.name)}${r.out[out] > 1 ? `×${r.out[out]}` : ''}</span><b class="badge ${can ? '' : 'zero'}">${can >= 99 ? '99+' : can}</b></button>
        <div class="ing">${ing}</div>
        <button class="mini" data-act="craft" data-id="${r.id}" data-n="5">×5</button></div>`;
    }
    let items = '';
    for (const [id, n] of g.player.entries()) {
      items += `<button class="slot" data-act="select-item" data-item="${id}">${icon(id)}<b>${fmt(n)}</b><small>${esc(ITEMS[id].name)}</small></button>`;
    }
    return `${this.head('背包与制造', `<span class="dim">已用 ${g.player.usedSlots()}/${g.player.slots} 格</span>`)}
      <div class="section">制造（缺少的中间产物会自动先做）</div><div class="cards">${recipes}</div>
      <div class="section">物品（点击建筑物品可直接建造）</div><div class="slots">${items || '<span class="dim">空</span>'}</div>`;
  }

  private renderResearch(g: Game): string {
    const lv = (id: string) => (TECHS[id].infinite ? ` 第 ${g.techLevel(id) + 1} 级` : '');
    let cur = '<div class="dim">未选择研究。选择下方科技，然后建造研究中心并放入研究包。</div>';
    if (g.research) {
      const t = TECHS[g.research];
      const labs = [...g.entities.values()].filter((e) => e instanceof Lab);
      const working = labs.filter((e) => e.status === 'working').length;
      cur = `<div class="tech cur"><b>${esc(t.name)}${lv(t.id)}</b> <span class="dim">${g.researchUnits[t.id] ?? 0}/${g.techCount(t.id)} · 每单位 ${packsHtml(t.packs)} · ${t.time}s</span>
        <div class="bar" data-bar="research"><i></i></div>
        <div class="dim">研究中心 ${working}/${labs.length} 台工作中${t.infinite ? ' · 完成后自动继续下一级' : ''}</div></div>`;
    }
    let list = '';
    // Not-yet-done techs first (current, queued, available, locked), finished ones last.
    const order = Object.values(TECHS).sort((a, b) => {
      const rank = (id: string) =>
        g.researched.has(id) ? 4 : id === g.research ? 0 : g.researchQueue.includes(id) ? 1 : g.techAvailable(id) ? 2 : 3;
      return rank(a.id) - rank(b.id);
    });
    for (const t of order) {
      const done = g.researched.has(t.id);
      const avail = g.techAvailable(t.id);
      const qi = g.researchQueue.indexOf(t.id);
      const state = done
        ? '✅ 已完成'
        : t.id === g.research
          ? '🔬 研究中（点击暂停）'
          : qi >= 0
            ? `⏳ 队列第 ${qi + 1} 位（点击移出）`
            : avail
              ? g.research
                ? '点击加入队列'
                : '点击开始研究'
              : '🔒 需要先研究：' + t.prereq.filter((p) => !g.researched.has(p)).map((p) => TECHS[p].name).join('、') + '（点击连同前置一起排队）';
      const unlocks = t.unlocks.map((r) => icon(Object.keys(RECIPES[r].out)[0], 'tiny')).join('');
      list += `<button class="tech ${done ? 'done' : ''} ${t.id === g.research ? 'sel' : ''} ${qi >= 0 ? 'queued' : ''}" data-act="research" data-id="${t.id}" ${done ? 'disabled' : ''}>
        <div><b>${esc(t.name)}${lv(t.id)}</b> ${unlocks} <span class="dim">${state}</span></div>
        <div class="dim">${esc(t.desc)}${t.infinite && g.techLevel(t.id) ? `（已完成 ${g.techLevel(t.id)} 级）` : ''}</div>
        <div class="dim">${packsHtml(t.packs)} × ${g.techCount(t.id)}${g.researchUnits[t.id] ? `（已完成 ${g.researchUnits[t.id]}）` : ''}</div></button>`;
    }
    const queue = g.researchQueue.length ? `<div class="dim">之后：${g.researchQueue.map((q) => TECHS[q].name).join(' → ')}</div>` : '';
    const finite = Object.values(TECHS).filter((t) => !t.infinite).length;
    return `${this.head('科技研究', `<span class="dim">已完成 ${g.researched.size}/${finite}</span>`)}${cur}${queue}
      <div class="section">科技树</div><div class="techs">${list}</div>`;
  }

  private renderMenu(g: Game): string {
    const gi = g.goalIndex();
    const goals = GOALS.map(
      (goal, i) => `<li class="${i < gi ? 'ok' : i === gi ? 'cur' : ''}">${g.goalDone(goal) ? '✅' : i === gi ? '🎯' : '⬜'} ${esc(goal.text)}</li>`,
    ).join('');
    const stats = Object.entries(g.produced)
      .filter(([id]) => ITEMS[id])
      .map(([id, n]) => `<span class="stat">${icon(id, 'tiny')} ${fmt(n)}</span>`)
      .join('');
    const minutes = Math.floor(g.tick / 3600);
    return `${this.head('菜单', `<span class="dim">游戏时间 ${minutes} 分钟</span>`)}
      <div class="row"><button class="wide" data-act="save">💾 立即保存</button><button class="wide danger" data-act="new-game">🆕 新游戏</button></div>
      <div class="section">目标</div><ul class="goals">${goals}</ul>
      <div class="section">累计产量</div><div class="stats">${stats || '<span class="dim">暂无</span>'}</div>
      <div class="section">操作说明</div>
      <ul class="help">
        <li>单指拖动平移，双指捏合缩放。</li>
        <li>✋ 手：点矿开始手动采集，点树/石头清除（得到木材/石头/煤），点机器查看详情、加燃料、取产物。</li>
        <li>♨️ 蒸汽发电：抽水机放在水边，锅炉紧挨抽水机，蒸汽机紧挨锅炉（可串联），再用电线杆接入电网。1 台锅炉供 2 台蒸汽机。</li>
        <li>📡 地图：只有探索过的区域能看到和建造。雷达通电后会持续探索周围，并慢慢扫描更远的地方；点 🗺 打开大地图，点一下就能跳过去。</li>
        <li>💥 悬崖：不能手动清除，研究“悬崖炸药”后，背包里有炸药时点悬崖或用 ⬚ 框选即可炸开。</li>
        <li>🤖 机器人：机器人指令平台（放入机器人）覆盖范围内，物流机器人把供货箱/仓储箱的物品送到请求箱，建设机器人用网络物品建造蓝图虚影；点指令平台可从网络取货或存入背包物品。</li>
        <li>🚂 火车：拖动铺铁轨（从已有铁轨开始拖可做岔路），铁轨上建火车站；点铁轨放机车、在火车前后挂车厢；点火车编辑时刻表（装满/卸空/等待 N 秒）。火车出发前会预留整段线路，单线上不会相撞；停站时铁轨旁的机械臂可以装卸货、加燃料。</li>
        <li>选中传送带/机械臂后，单指拖动可连续铺设，传送带会按拖动方向自动转弯。</li>
        <li>点击同类建筑可旋转；⟳ 设置放置方向。机械臂从背后抓取、放到箭头所指的前方。</li>
        <li>采矿机必须放在矿上，产物从黄色箭头一侧输出，可直接输出到熔炉或传送带。</li>
        <li>⚡ 电力：燃煤发电机烧煤发电；电线杆为周围 5x5 范围供电，相距 7.5 格内的电线杆自动连线。组装机、电力采矿机、快速机械臂、研究中心需要电。</li>
        <li>🔬 研究：在研究面板选择科技，研究中心放入研究包即可研究，完成后解锁新配方。</li>
        <li>🛤 传送带有左右两条车道；地下传送带先放入口，再在前方 5 格内放出口；分流器把物品轮流分到前/左/右，可设过滤。</li>
        <li>📋 蓝图：框选一片建筑即可复制，拖动摆放、⟳ 旋转、✔ 放置成虚影，建造无人机会用背包物品自动建好。</li>
        <li>🛢 石油：原油井在出生点北方（紫色圆点），抽油机把原油按“桶”输出到传送带；炼油厂炼成石油气，化工厂做塑料、硫磺、固体燃料（不需要管道）。</li>
        <li>🚀 终局：研究火箭发射井，送入低密度结构、火箭燃料、火箭控制单元造出 20 个零件，然后点发射！</li>
        <li>🧩 模块：组装机 2/3、电钻、电炉、化工厂、炼油厂、研究中心、抽油机、发射井有模块槽。速度模块加速但更耗电，节能模块省电，产能模块额外产出（只对中间产品有效）。</li>
        <li>📡 插件塔：装速度/节能模块后，把 50% 的效果传给周围 9x9 范围内有模块槽的机器，多座插件塔可以叠加。</li>
        <li>🛰 发射后：生产研究包（紫）、效能研究包（黄）解锁更强的模块；卫星随火箭发射会带回 1000 个太空研究包（白），用于无限研究“采矿产能”。</li>
        <li>⬆ 升级：选中高级建筑点/拖过低级同类即可原地替换（保留方向、配方和物品）；⬆ 工具框选一片区域，无人机会自动逐个升级。</li>
        <li>游戏自动保存；离开后回来会补算最多 10 分钟的产量。</li>
      </ul>`;
  }

  /** Module slots: tap a filled slot to take the module out, tap a backpack module to insert it. */
  private renderModules(g: Game, e: Entity): string {
    if (!e.moduleSlots) return '';
    const beacon = e instanceof Beacon;
    const recipe = e instanceof Assembler ? e.recipe : e instanceof Furnace ? e.active : null;
    const prodOk = !(e instanceof Assembler || e instanceof Furnace) || !recipe || productivityAllowed(recipe);
    let summary = '';
    if (beacon) {
      const b = { speed: 0, energy: 0 };
      for (const m of e.modules) {
        b.speed += MODULES[m].speed * BEACON.effectivity;
        b.energy += MODULES[m].energy * BEACON.effectivity;
      }
      if (e.modules.length) summary = ` · 传给周围：速度 ${pct(b.speed)} · 耗电 ${pct(b.energy)}`;
    } else {
      const fx = e.effects(prodOk);
      const parts = [`速度 ${pct(fx.speed - 1)}`, `耗电 ${pct(fx.energy - 1)}`];
      if (fx.prod) parts.push(`产能 ${pct(fx.prod)}`);
      if (fx.speed !== 1 || fx.energy !== 1 || fx.prod) summary = ` · ${parts.join(' · ')}`;
    }
    let html = `<div class="section">模块槽 ${e.modules.length}/${e.moduleSlots}${summary}</div><div class="slots">`;
    for (let i = 0; i < e.moduleSlots; i++) {
      const m = e.modules[i];
      html += m
        ? `<button class="slot" data-act="mod-remove" data-i="${i}">${icon(m)}<small>${esc(ITEMS[m].name)}</small></button>`
        : '<button class="slot" disabled><span class="ico empty"></span><small>空槽</small></button>';
    }
    html += '</div>';
    if (beacon) {
      const area = e.size + 2 * BEACON.range;
      html += `<div class="dim">把模块效果的 ${BEACON.effectivity * 100}% 传给 ${area}x${area} 范围内有模块槽的机器（组装机 2/3、电钻、电炉、化工厂等）；${(e as Beacon).active ? '正在生效' : '需要通电并装入模块才生效'}。不能装产能模块。</div>`;
    } else {
      const bs = g.beaconsAffecting(e);
      if (bs.length) html += `<div class="dim">📡 受 ${bs.length} 座插件塔影响（${bs.filter((b) => b.active).length} 座生效中）</div>`;
    }
    if (!prodOk && e.modules.some((m) => MODULES[m].prod > 0)) {
      html += '<div class="power warn">产能模块只对中间产品有效（不能用于建筑、模块、卫星），当前配方下不起作用</div>';
    }
    const have = MODULE_ITEMS.filter((m) => g.player.count(m) > 0 && !(beacon && MODULES[m].prod > 0));
    if (e.modules.length < e.moduleSlots && have.length) {
      html += '<div class="dim">点击背包里的模块插入：</div><div class="slots">';
      for (const m of have) html += `<button class="slot" data-act="mod-insert" data-item="${m}">${icon(m)}<b>${g.player.count(m)}</b><small>${esc(ITEMS[m].name)}</small></button>`;
      html += '</div>';
    }
    return html;
  }

  /** Train: state, fuel, cargo and an editable schedule. */
  private renderTrain(g: Game, t: Train): string {
    const locos = t.locomotives;
    const wagons = t.wagons;
    const stop = t.schedule[t.index];
    let html = `${this.head(`🚂 火车 #${t.id}`, `<span class="st">${TRAIN_STATE_TEXT[t.state]}</span>`)}
      <div class="dim">机车 ${locos.length} · 车厢 ${wagons.length} · 速度 ${(t.speed * 60).toFixed(1)} 格/秒${stop ? ` · ${t.state === 'station' ? '停靠' : '前往'}「${esc(stop.station)}」` : ''}</div>`;
    // Fuel
    const fuel: Record<string, number> = {};
    for (const l of locos) if (l.burner!.item) fuel[l.burner!.item] = (fuel[l.burner!.item] ?? 0) + l.burner!.count;
    html += `<div class="section">燃料（机车会边开边烧）</div><div class="slots">`;
    for (const [id, n] of Object.entries(fuel)) html += `<button class="slot" disabled>${icon(id)}<b>${n}</b><small>${esc(ITEMS[id].name)}</small></button>`;
    for (const [id, n] of g.player.entries()) {
      if (!ITEMS[id].fuel) continue;
      html += `<button class="slot" data-act="train-fuel" data-item="${id}">${icon(id)}<b>${fmt(n)}</b><small>放入${esc(ITEMS[id].name)}</small></button>`;
    }
    html += '</div>';
    // Cargo
    if (wagons.length) {
      const cargo: Record<string, number> = {};
      let used = 0;
      for (const w of wagons) {
        used += w.inv!.usedSlots();
        for (const [id, n] of w.inv!.items) cargo[id] = (cargo[id] ?? 0) + n;
      }
      html += `<div class="section">货物 ${used}/${wagons.length * TRAIN.wagonSlots} 格（点击取到背包）</div><div class="slots">`;
      for (const [id, n] of Object.entries(cargo)) html += `<button class="slot" data-act="train-take" data-item="${id}">${icon(id)}<b>${fmt(n)}</b><small>${esc(ITEMS[id].name)}</small></button>`;
      html += Object.keys(cargo).length ? '</div>' : '<span class="dim">空</span></div>';
    }
    // Schedule
    html += `<div class="section">时刻表</div>`;
    t.schedule.forEach((s, i) => {
      html += `<div class="row stepper">${i === t.index ? '▶' : '　'}<span>${esc(s.station)}</span>
        <button data-act="sch-cond" data-i="${i}">${WAIT_TEXT[s.wait]}${s.wait === 'time' ? ` ${s.seconds}秒` : ''}</button>
        ${s.wait === 'time' ? `<button data-act="sch-sec" data-i="${i}" data-n="-5">−5</button><button data-act="sch-sec" data-i="${i}" data-n="5">＋5</button>` : ''}
        <button data-act="sch-go" data-i="${i}">前往</button><button data-act="sch-del" data-i="${i}">✕</button></div>`;
    });
    const names = g.trains.stationNames();
    html += names.length
      ? `<div class="dim">添加车站：</div><div class="row wrap">${names.map((n) => `<button data-act="sch-add" data-name="${esc(n)}">＋ ${esc(n)}</button>`).join('')}</div>`
      : '<div class="dim">还没有火车站。先在铁轨上建造火车站。</div>';
    html += `<div class="row"><button class="wide" data-act="train-manual">${t.manual ? '▶ 切换为自动' : '⏸ 切换为手动（停车）'}</button>
      <button class="wide danger" data-act="train-remove">拆除整列火车</button></div>`;
    return html;
  }

  /** Requester chest: up to 4 requested items with quick +/- steppers and an item picker. */
  private renderRequests(c: LogisticChest): string {
    let html = `<div class="section">请求（${c.requests.length}/${ROBOPORT.maxRequests}）</div>`;
    for (const r of c.requests) {
      html += `<div class="row stepper">${icon(r.item)}<span>${esc(ITEMS[r.item].name)} × ${r.count}</span>
        <button data-act="req-set" data-item="${r.item}" data-n="${-ITEMS[r.item].stack}">−组</button>
        <button data-act="req-set" data-item="${r.item}" data-n="-10">−10</button>
        <button data-act="req-set" data-item="${r.item}" data-n="10">＋10</button>
        <button data-act="req-set" data-item="${r.item}" data-n="${ITEMS[r.item].stack}">＋组</button>
        <button data-act="req-set" data-item="${r.item}" data-n="del">✕</button></div>`;
    }
    if (c.requests.length < ROBOPORT.maxRequests) {
      if (this.pickingRequest) {
        html += '<div class="dim">选择要请求的物品（默认一组）：</div><div class="slots">';
        for (const id of FILTER_ITEMS) {
          if (c.requests.some((r) => r.item === id)) continue;
          html += `<button class="slot" data-act="req-pick" data-item="${id}">${icon(id)}<small>${esc(ITEMS[id].name)}</small></button>`;
        }
        html += '</div>';
      } else html += '<div class="row"><button class="wide" data-act="req-add">＋ 添加请求</button></div>';
    }
    return html;
  }

  /** Roboport: parked robots, the network's stock (tap to take into the backpack) and storing backpack items. */
  private renderRoboport(g: Game, r: Roboport): string {
    const n = g.logistics.networkOf(r)!;
    const counts = g.logistics.robotCounts(n);
    let html = `<div class="slots">
      <button class="slot big" data-act="robots-take" data-kind="logistic">${icon('logistic-robot')}<b>${r.logistic}</b><small>物流机器人</small></button>
      <button class="slot big" data-act="robots-take" data-kind="construction">${icon('construction-robot')}<b>${r.construction}</b><small>建设机器人</small></button></div>
      <div class="dim">点机器人取回背包；从背包放入在下方。物流范围 ${2 * ROBOPORT.logistic}x${2 * ROBOPORT.logistic}，建设范围 ${2 * ROBOPORT.construction}x${2 * ROBOPORT.construction}。</div>
      <div class="section">物流网络 #${n.id}</div>
      <div class="dim">${n.roboports.length} 个指令平台 · ${n.chests.length} 个物流箱 · 空闲物流机器人 ${counts.logistic} · 空闲建设机器人 ${counts.construction} · 飞行中 ${counts.flying}</div>`;
    const stock = [...g.logistics.stock(n)].sort((a, b) => b[1] - a[1]);
    html += `<div class="section">网络库存（点击取一组到背包）</div><div class="slots">`;
    for (const [id, k] of stock.slice(0, 30)) {
      html += `<button class="slot" data-act="net-take" data-item="${id}">${icon(id)}<b>${fmt(k)}</b><small>${esc(ITEMS[id].name)}</small></button>`;
    }
    html += stock.length ? '</div>' : '<span class="dim">空（供货箱和仓储箱里的物品会显示在这里）</span></div>';
    if (n.chests.some((c) => c.role === 'storage')) {
      const items = g.player.entries().filter(([id]) => id !== 'logistic-robot' && id !== 'construction-robot');
      if (items.length) {
        html += '<div class="section">存入网络（整类放进仓储箱）</div><div class="slots">';
        for (const [id, k] of items) html += `<button class="slot" data-act="net-store" data-item="${id}">${icon(id)}<b>${fmt(k)}</b><small>${esc(ITEMS[id].name)}</small></button>`;
        html += '</div>';
      }
    }
    return html;
  }

  private renderPower(e: Entity): string {
    if (!ENTITIES[e.type].power) return '';
    const net = e.net;
    if (!net) return `<div class="power warn">⚡ 未接入电网：在附近放置电线杆（覆盖 5x5 范围）</div>`;
    const pct = Math.round(net.satisfaction * 100);
    return `<div class="label">⚡ 电网满足率 ${pct}% · 发电能力 ${watts(net.capacity)} · 用电 ${watts(net.lastDemand)}</div>
      <div class="bar power" data-bar="power"><i></i></div>
      <div class="dim">本电网：${net.generators.length} 台发电机 · ${net.consumers.length} 台用电设备 · ${net.poles.length} 根电线杆</div>`;
  }

  private renderEntity(g: Game, e: Entity): string {
    const def = ENTITIES[e.type];
    const st = `<span class="st st-${e.status}">${STATUS_TEXT[e.status]}</span>`;
    const up = g.upgradeTargetFor(e.type);
    const actions = `<div class="row">
      ${def.rotatable && !(e instanceof Underground) ? `<button class="wide" data-act="rotate">⟳ 旋转（${DIR_NAMES[e.dir]}）</button>` : ''}
      ${up ? `<button class="wide" data-act="upgrade-one">⬆ ${esc(TOOL_LABEL[up])}（${g.player.count(up)}）</button>` : ''}
      <button class="wide" data-act="pipette">🖊 建造同款</button>
      <button class="wide danger" data-act="remove">拆除</button></div>`;
    let body = '';

    const slot = (label: string, id: string | null, n: number, act = '', extra = '') =>
      `<button class="slot big" ${act ? `data-act="${act}"` : 'disabled'} ${extra}>${id ? icon(id) : '<span class="ico empty"></span>'}<b>${id ? fmt(n) : ''}</b><small>${label}</small></button>`;

    if (e instanceof Furnace || e instanceof BurnerDrill || e instanceof Generator) {
      const fuel = !(e instanceof Furnace) || e.usesFuel;
      body += '<div class="slots">';
      if (fuel) body += slot('燃料', e.burner.item, e.burner.count, 'take-slot', 'data-slot="fuel"');
      if (e instanceof Furnace) {
        body += slot('原料', e.input.item, e.input.count, 'take-slot', 'data-slot="input"');
        body += slot('产物', e.output.item, e.output.count, 'take');
      }
      body += '</div>';
      if (fuel) body += `<div class="label">燃烧</div><div class="bar fuel" data-bar="fuel"><i></i></div>`;
      if (!(e instanceof Generator)) body += `<div class="label">进度${e instanceof Furnace ? ` · 速度 ${e.spec.speed}` : ''}</div><div class="bar" data-bar="ent"><i></i></div>`;
      else body += `<div class="dim">当前输出 ${watts(e.output)} / 最大 ${watts(BALANCE.generatorPower)}</div>`;
    } else if (e instanceof MiningDrill) {
      body += `<div class="label">进度</div><div class="bar" data-bar="ent"><i></i></div>`;
    } else if (e instanceof Boiler) {
      body += `<div class="slots">${slot('燃料', e.burner.item, e.burner.count, 'take-slot', 'data-slot="fuel"')}</div>
        <div class="label">燃烧</div><div class="bar fuel" data-bar="fuel"><i></i></div>
        <div class="label">💧 水 ${Math.round(e.water)}/${STEAM.capacity}</div><div class="bar" data-bar="water"><i></i></div>
        <div class="label">♨️ 蒸汽 ${Math.round(e.steam)}/${STEAM.capacity}</div><div class="bar" data-bar="steam"><i></i></div>
        <div class="dim">烧燃料把水变成蒸汽（最大 ${watts(STEAM.boilerPower)}），可供 2 台蒸汽机。紧挨抽水机或其它锅炉取水，蒸汽送给紧挨着的蒸汽机。</div>`;
    } else if (e instanceof SteamEngine) {
      body += `<div class="label">♨️ 蒸汽 ${Math.round(e.steam)}/${STEAM.capacity}</div><div class="bar" data-bar="steam"><i></i></div>
        <div class="dim">当前输出 ${watts(e.output)} / 最大 ${watts(e.maxPower)}。从紧挨着的锅炉、换热器或其它${e instanceof SteamTurbine ? '轮机/蒸汽机' : '蒸汽机'}取蒸汽，用电线杆接入电网。</div>`;
    } else if (e instanceof NuclearReactor) {
      body += `<div class="slots">${slot('铀燃料棒', 'uranium-fuel-cell', e.fuel)}${slot('乏燃料棒', e.spent ? 'depleted-uranium-fuel-cell' : null, e.spent, e.spent ? 'take' : '', 'data-item="depleted-uranium-fuel-cell"')}</div>
        <div class="label">🌡 温度 ${Math.round(e.temp)}°C / ${NUCLEAR.maxTemp}°C</div><div class="bar fuel" data-bar="temp"><i></i></div>
        <div class="label">当前燃料棒剩余 ${Math.round((e.energy / NUCLEAR.fuelCellEnergy) * 100)}%</div>
        <div class="dim">产热 ${watts(e.heatOut)}${e.neighbourBonus ? ` · 相邻反应堆加成 +${Math.round(e.neighbourBonus * 100)}%` : ''}。一根燃料棒以 ${watts(NUCLEAR.reactorPower)} 烧 ${Math.round(NUCLEAR.fuelCellEnergy / NUCLEAR.reactorPower)} 秒；温度到 ${NUCLEAR.maxTemp}°C 会暂停，不浪费燃料。热量传给紧挨着的热管、换热器和反应堆；换热器要 ${NUCLEAR.workTemp}°C 以上才工作。乏燃料棒可用机械臂取出，送去离心机后处理。</div>`;
    } else if (e instanceof HeatExchanger) {
      body += `<div class="label">🌡 温度 ${Math.round(e.temp)}°C（${NUCLEAR.workTemp}°C 以上工作）</div><div class="bar fuel" data-bar="temp"><i></i></div>
        <div class="label">💧 水 ${Math.round(e.water)}/${STEAM.capacity}</div><div class="bar" data-bar="water"><i></i></div>
        <div class="label">♨️ 蒸汽 ${Math.round(e.steam)}/${STEAM.capacity}</div><div class="bar" data-bar="steam"><i></i></div>
        <div class="dim">用热量把水变成蒸汽，当前 ${watts(e.output)} / 最大 ${watts(NUCLEAR.exchangerPower)}（约够 ${(NUCLEAR.exchangerPower / NUCLEAR.turbinePower).toFixed(1)} 台蒸汽轮机）。紧挨反应堆或热管取热，紧挨抽水机/其它换热器取水。</div>`;
    } else if (e instanceof HeatPipe) {
      body += `<div class="label">🌡 温度 ${Math.round(e.temp)}°C</div><div class="bar fuel" data-bar="temp"><i></i></div>
        <div class="dim">在紧挨着的反应堆、热管和换热器之间传热，距离越远温度越低。</div>`;
    } else if (e instanceof ConstantCombinator) {
      body += `<div class="section">输出信号（${e.signals.length}/${CIRCUIT.combinatorSignals}）</div>`;
      for (const s of e.signals) {
        body += `<div class="row stepper">${icon(s.item)}<span>${esc(ITEMS[s.item].name)} = ${s.count}</span>
          ${[-100, -10, -1, 1, 10, 100].map((n) => `<button data-act="const-set" data-item="${s.item}" data-n="${n}">${n > 0 ? '＋' : '−'}${Math.abs(n)}</button>`).join('')}
          <button data-act="const-set" data-item="${s.item}" data-n="input">输入</button><button data-act="const-set" data-item="${s.item}" data-n="del">✕</button></div>`;
      }
      if (e.signals.length < CIRCUIT.combinatorSignals) {
        body += this.picking === 'const' ? this.signalPicker('const-pick', e.signals.map((s) => s.item)) : '<div class="row"><button class="wide" data-act="const-add">＋ 添加信号</button></div>';
      }
      body += '<div class="dim">把固定的数值放到电路网络上，会和网络里箱子、传送带上的物品数量相加。</div>';
    } else if (e instanceof SmallLamp) {
      body += `<div class="dim">${e.lit ? '💡 亮着' : '熄灭'}。通电就亮；接入电路网络并设置启用条件后，只在条件满足时亮——可以当作库存指示灯。</div>`;
    } else if (e instanceof OffshorePump) {
      body += `<div class="dim">${e.status === 'no-water' ? '⚠️ 没有朝向水面，请旋转' : `抽水 ${STEAM.pumpRate}/秒，不用电`}。紧挨着的锅炉会自动取水（1 台抽水机够 20 台锅炉）。</div>`;
    } else if (e instanceof Radar) {
      const side = (2 * RADAR.nearby + 1) * 32;
      body += `<div class="label">远程扫描下一个区块 ${Math.floor((e.scan / RADAR.scanEnergy) * 100)}%</div>
        <div class="dim">通电时持续探索周围 ${side}x${side} 格，并逐个扫描 ${RADAR.range} 个区块（约 ${RADAR.range * 32} 格）以内的未知区域，由近到远。已探索 ${g.charted.size} 个区块，点 🗺 查看地图。</div>`;
    }
    if (e instanceof MiningDrill) {
      const [ox, oy] = e.outputTile();
      const target = g.entityAt(ox, oy);
      const fx = e.effects();
      const prod = fx.prod + g.miningProductivity();
      body += `<div class="dim">开采范围 ${e.area}x${e.area} · 速度 ${(e.speed * fx.speed * (1 + g.miningBonus())).toFixed(2)}/秒${prod > 0 ? ` · 产能 ${pct(prod)}` : ''} · 输出到前方：${target ? ENTITIES[target.type].name : '（空地，请放置传送带/箱子/熔炉）'}</div>`;
    } else if (e instanceof Assembler) {
      const r = e.recipe ? RECIPES[e.recipe] : null;
      if (r) {
        const ins = Object.entries(r.in)
          .map(([id, n]) => slot(`需 ${n}`, id, e.inputs[id] ?? 0))
          .join('');
        const out = Object.keys(r.out)[0];
        body += `<div class="slots">${ins}<span class="arrow">→</span>${slot('产物', e.output.item ?? out, e.output.count, 'take')}</div>
          <div class="label">进度 · 制造速度 ${+(e.speed * e.effects(productivityAllowed(e.recipe)).speed).toFixed(3)}</div><div class="bar" data-bar="ent"><i></i></div>`;
      }
      body += `<div class="section">选择配方</div><div class="slots">`;
      for (const rc of Object.values(RECIPES)) {
        if (rc.category !== e.category || !g.isUnlocked(rc.id)) continue;
        const out = Object.keys(rc.out)[0];
        body += `<button class="slot ${e.recipe === rc.id ? 'sel' : ''}" data-act="recipe" data-id="${rc.id}">${icon(out)}<small>${esc(rc.name)}</small></button>`;
      }
      body += '</div>';
    } else if (e instanceof RocketSilo) {
      body += `<div class="label">火箭零件 ${e.parts}/${BALANCE.rocketParts}（每个零件需要 ${packsHtml(ROCKET_PART)}）</div>
        <div class="bar" data-bar="silo"><i></i></div><div class="slots">`;
      for (const id of Object.keys(ROCKET_PART)) body += slot(ITEMS[id].name, id, e.inputs[id] ?? 0);
      body += slot('卫星', e.satellite ? 'satellite' : null, 1);
      body += slot('太空研究包', e.output.item, e.output.count, 'take');
      body += '</div><div class="label">当前零件进度</div><div class="bar" data-bar="ent"><i></i></div>';
      body += e.launchTicks > 0
        ? '<div class="launch-msg">🚀 发射中……</div>'
        : `<button class="launch ${e.ready ? '' : 'off'}" data-act="launch" ${e.ready ? '' : 'disabled'}>🚀 发射火箭${e.satellite ? '（载卫星）' : ''}${e.ready ? '' : `（还差 ${BALANCE.rocketParts - e.parts} 个零件）`}</button>`;
      if (g.isUnlocked('satellite')) {
        body += `<div class="row"><button class="wide ${e.autoLaunch ? 'on' : ''}" data-act="silo-auto">${e.autoLaunch ? '✅' : '⬜'} 装好卫星后自动发射</button></div>
          <div class="dim">卫星可用机械臂送入；带回的 1000 个太空研究包可用机械臂取出，送去研究中心。</div>`;
      }
      if (g.launches) body += `<div class="dim">已发射 ${g.launches} 枚火箭</div>`;
    } else if (e instanceof Lab) {
      body += '<div class="slots">';
      for (const p of SCIENCE_PACKS) {
        const known = g.isUnlocked(p === 'white-science' ? 'satellite' : p) || e.packs[p];
        if (known) body += slot(ITEMS[p].name, p, e.packs[p] ?? 0);
      }
      body += '</div>';
      const t = g.research ? TECHS[g.research] : null;
      body += t
        ? `<div class="label">正在研究：${esc(t.name)}（${g.researchUnits[t.id] ?? 0}/${g.techCount(t.id)}）· 本单位进度</div><div class="bar" data-bar="ent"><i></i></div>`
        : `<div class="power warn">未选择研究 <button class="mini" data-act="open-research">打开研究面板</button></div>`;
    } else if (e instanceof Chest) {
      if (e instanceof LogisticChest) {
        const net = g.logistics.networkOf(e);
        body += `<div class="dim">${ROLE_TEXT[e.role]}${net ? '' : ' <b class="bad">⚠️ 不在任何机器人指令平台的物流范围内</b>'}</div>`;
        if (e.role === 'requester') body += this.renderRequests(e);
      }
      body += '<div class="slots">';
      for (const [id, n] of e.inv.entries()) body += slot(ITEMS[id].name, id, n, 'take', `data-item="${id}"`);
      body += `</div><div class="dim">已用 ${e.inv.usedSlots()}/${e.inv.slots} 格 · 点击物品取出</div>
        <div class="section">限位（机械臂最多放入的格数）</div>
        <div class="row stepper"><button data-act="limit" data-n="-1">−</button>
          <span>${e.limit === null ? '不限' : `${e.limit} 格`}</span>
          <button data-act="limit" data-n="1">＋</button><button data-act="limit" data-n="off">不限</button></div>`;
    } else if (e instanceof Roboport) {
      body += this.renderRoboport(g, e);
    } else if (e instanceof TrainStop) {
      const coming = g.trains.trains.filter((tr) => tr.schedule[tr.index]?.station === e.name).length;
      body += `<div class="row stepper"><span>🚉 ${esc(e.name)}</span><button data-act="stop-rename">重命名</button></div>
        <div class="dim">${coming} 列火车正开往这里。火车停在站台时，铁轨旁的机械臂可以装卸车厢、给机车加燃料。同名车站会被当作同一个目的地。</div>`;
    } else if (e instanceof Rail) {
      const dirs = [0, 1, 2, 3].filter((d) => e.linked(d)).map((d) => DIR_NAMES[d]);
      body += `<div class="dim">连接方向：${dirs.join(' ') || '无'}。拖动铺设时会连成一条线；从已有铁轨上开始拖动可以做出岔路。</div>`;
    } else if (e instanceof Belt) {
      const lanes = [0, 1].map((l) => e.items.filter((i) => i.lane === l).length);
      body += `<div class="dim">方向 ${DIR_NAMES[e.dir]}${e.curve !== null ? '（弯道）' : ''} · 速度 ${(e.speed * 60).toFixed(2)} 格/秒 · 左车道 ${lanes[0]} 个 / 右车道 ${lanes[1]} 个物品</div>
        <div class="dim">机械臂会把物品放到远端车道；侧面汇入的物品进入近端车道。选中其它等级的传送带拖过去可直接升级。</div>`;
    } else if (e instanceof Splitter) {
      body += `<div class="dim">把输入的物品轮流分配到 前/左/右 三个方向的传送带。设置过滤后：过滤物品只往前，其它物品往左右。</div>
        ${this.filterPicker(e.filter)}`;
    } else if (e instanceof Underground) {
      const p = e.partnerEntity(g);
      body += `<div class="dim">${e.mode === 'in' ? '入口' : '出口'} · 方向 ${DIR_NAMES[e.dir]} · ${
        p ? `已连接（距离 ${Math.abs(p.x - e.x) + Math.abs(p.y - e.y)} 格）` : `未连接：在${e.mode === 'in' ? '前方' : '后方'} ${e.range} 格内放置同等级、同方向的地下传送带`
      }</div>`;
      if (e.mode === 'in') body += `<div class="dim">隧道中有 ${e.items.length} 个物品</div>`;
    } else if (e instanceof Inserter) {
      const s = e.spec;
      body += `<div class="dim">从背后${s.reach > 1 ? ' 2 格处' : ''}抓取，放到 ${DIR_NAMES[e.dir]} 方向${s.reach > 1 ? ' 2 格处' : ''}。每次最多 ${s.stack} 个。${
        e.held ? `手上：${ITEMS[e.held].name}×${e.heldCount}` : ''
      }</div>`;
      if (s.filter) body += this.filterPicker(e.filter, false);
    } else if (POLE_SPECS[e.type]) {
      const s = POLE_SPECS[e.type];
      const area = 2 * s.supply + e.size;
      body += `<div class="dim">为周围 ${area}x${area} 范围内的设备供电，自动连接 ${s.reach} 格内的其它电线杆。</div>`;
    } else if (e instanceof SolarPanel) {
      body += `<div class="dim">当前发电 ${watts(e.output)} / 峰值 ${watts(SOLAR.peak)} · 日照 ${Math.round(g.daylight() * 100)}%</div>`;
    } else if (e instanceof Accumulator) {
      body += `<div class="label">储能 ${(e.energy / 1e6).toFixed(2)} / ${(ACCUMULATOR.capacity / 1e6).toFixed(0)} MJ</div>
        <div class="bar" data-bar="acc"><i></i></div>
        <div class="dim">有多余电力时充电（最大 ${watts(ACCUMULATOR.rate)}），电力不足时放电。</div>`;
    }
    body += this.renderCircuit(g, e);
    body += this.renderModules(g, e);
    body += this.renderPower(e);

    const accept = g.player.entries().filter(([id]) => e.canAccept(id));
    if (accept.length && !(e instanceof Belt) && !(e instanceof Splitter) && !(e instanceof Underground)) {
      body += `<div class="section">从背包放入（点击放入 5 个）</div><div class="slots">`;
      for (const [id, n] of accept) {
        body += `<div class="put">${slot(ITEMS[id].name, id, n, 'put', `data-item="${id}" data-n="5"`)}
          <button class="mini" data-act="put" data-item="${id}">全部</button></div>`;
      }
      body += '</div>';
    }
    return `${this.head(def.name, st)}${body}${actions}`;
  }

  /** Circuit network: the network's signals, the enable condition, and cutting the wires. */
  private renderCircuit(g: Game, e: Entity): string {
    if (!WIRE_TYPES.has(e.type)) return '';
    const net = g.circuit.netOf(e);
    const cond = COND_TYPES.has(e.type);
    if (!net) {
      return g.player.count('red-wire') || g.isUnlocked('red-wire')
        ? `<div class="dim">🔌 未接入电路网络。用工具栏的 🔌 导线依次点这个建筑和另一个建筑即可连接${cond ? '，然后可以设置启用条件' : '，它装的物品数量会成为网络信号'}。</div>`
        : '';
    }
    let html = `<div class="section">🔌 电路网络 #${net.id}（${net.members.length} 个建筑）</div>`;
    const sig = [...net.signals].filter(([, n]) => n !== 0).sort((a, b) => b[1] - a[1]);
    html += sig.length
      ? `<div class="slots">${sig
          .slice(0, 16)
          .map(([id, n]) => `<span class="slot">${icon(id)}<b>${fmt(n)}</b><small>${esc(ITEMS[id].name)}</small></span>`)
          .join('')}</div>`
      : '<div class="dim">网络上暂时没有信号</div>';
    if (cond) {
      const c = e.cond;
      const state = c?.signal ? (e.circuitOff ? '<b class="bad">不满足 → 关闭</b>' : '<b class="good">满足 → 运行</b>') : '<span class="dim">未设置（一直运行）</span>';
      html += `<div class="section">启用条件 ${state}</div>
        <div class="row stepper"><button data-act="cond-signal">${c?.signal ? `${icon(c.signal)} ${esc(ITEMS[c.signal].name)}` : '选择信号'}</button>
          <button data-act="cond-op">${c?.op ?? '<'}</button><span>${c?.value ?? 0}</span>
          <button data-act="cond-input">输入</button>${c ? '<button data-act="cond-clear">清除</button>' : ''}</div>
        <div class="row stepper">${[-100, -10, -1, 1, 10, 100].map((n) => `<button data-act="cond-val" data-n="${n}">${n > 0 ? '＋' : '−'}${Math.abs(n)}</button>`).join('')}</div>`;
      if (this.picking === 'cond') html += this.signalPicker('cond-pick');
    }
    html += `<div class="row"><button class="wide" data-act="wire-cut">✂ 断开这里的 ${g.circuit.partners(e.id).length} 根导线</button></div>`;
    return html;
  }

  /** Item picker for circuit signals. */
  private signalPicker(act: string, skip: string[] = []): string {
    let html = '<div class="dim">选择信号（物品）：</div><div class="slots">';
    for (const id of FILTER_ITEMS) {
      if (skip.includes(id)) continue;
      html += `<button class="slot" data-act="${act}" data-item="${id}">${icon(id)}<small>${esc(ITEMS[id].name)}</small></button>`;
    }
    return html + '</div>';
  }

  /** Item picker shared by splitters and filter inserters. */
  private filterPicker(current: string | null, allowNone = true): string {
    let html = `<div class="section">过滤物品${allowNone ? '' : '（必须选择，否则不工作）'}</div><div class="slots">`;
    html += `<button class="slot ${current ? '' : 'sel'}" data-act="filter" data-item=""><span class="ico empty"></span><small>${allowNone ? '无过滤' : '未设置'}</small></button>`;
    for (const id of FILTER_ITEMS) {
      html += `<button class="slot ${current === id ? 'sel' : ''}" data-act="filter" data-item="${id}">${icon(id)}<small>${esc(ITEMS[id].name)}</small></button>`;
    }
    return html + '</div>';
  }
}
