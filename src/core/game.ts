import {
  BALANCE,
  BEACON,
  BELT_TIERS,
  canFastReplace,
  canMineCode,
  CIRCUIT,
  daylightAt,
  DEFAULT_RECIPES,
  DX,
  DY,
  ENTITIES,
  GOALS,
  HAND_RECIPE_FOR,
  ITEMS,
  MODULE_SLOTS,
  MODULES,
  OIL_CODE,
  OBSTACLE_SECONDS,
  RADAR,
  ROBOPORT,
  START_CHART_RADIUS,
  RECIPES,
  TECHS,
  TPS,
  UNDERGROUND_TIER,
  upgradeChain,
  URANIUM_CODE,
} from './data';
import type { Dir, EntityType, Goal, Tech } from './data';
import { decodeBlueprint, makeBlueprint } from './blueprint';
import type { Blueprint, BpEntity } from './blueprint';
import { Assembler, Beacon, Boiler, BurnerDrill, Chest, ConstantCombinator, createEntity, Entity, Furnace, Generator, Inserter, LogisticChest, Rail, restoreEntity, Roboport, RocketSilo, Splitter, TrainStop, Underground } from './entities';
import type { Sim, Slot, Status } from './entities';
import { CircuitSystem, COND_TYPES, WIRE_TYPES, wireInReach } from './circuit';
import type { CircuitCond } from './circuit';
import { Inventory } from './inventory';
import { LogisticSystem } from './logistics';
import { TrainSystem } from './trains';
import type { CarKind, Train } from './trains';
import { PowerSystem } from './power';
import { ProductionStats } from './stats';
import { chunkKey, chunkOf, OBSTACLE_LOOT, Terrain, World } from './world';

export interface CraftJob {
  recipe: string;
  ticks: number;
  total: number;
  give: Record<string, number>;
  /** Finished but waiting for backpack space. */
  waiting?: boolean;
}

export interface ManualMine {
  x: number;
  y: number;
  progress: number;
  /** Ore mined so far in this batch (stops at BALANCE.manualMineBatch). Missing in older saves. */
  done?: number;
}

const gridKey = (x: number, y: number) => (x + 32768) * 65536 + (y + 32768);

/** One reversible player action. A gesture (tap, drag, paste) is a list of these. */
type UndoOp =
  | { kind: 'place'; id: number }
  | { kind: 'remove'; data: Record<string, unknown>; refund: Record<string, number>; wires?: number[] }
  | { kind: 'rotate'; id: number; dir: Dir }
  | { kind: 'ghost'; ghost: BpEntity }
  | { kind: 'replace'; id: number; oldType: EntityType }
  | { kind: 'mark'; id: number; prev: EntityType | null };

/** Upgrade planner target: the next tier up, or the best available one. */
export type UpgradeMode = 'next' | 'max';

const MAX_UNDO = 50;
const FINITE_TECHS = Object.values(TECHS)
  .filter((t) => !t.infinite)
  .map((t) => t.id);

export type AlertKind = 'no-power' | 'no-fuel' | 'depleted' | 'blocked' | 'rocket-ready';
/** Entity statuses that raise an alert. */
const ALERT_STATUSES: Partial<Record<Status, AlertKind>> = {
  'no-power': 'no-power',
  disconnected: 'no-power',
  'no-fuel': 'no-fuel',
  depleted: 'depleted',
  blocked: 'blocked',
  'rocket-ready': 'rocket-ready',
};

/**
 * Plan a hand-craft against an inventory snapshot, recursively crafting missing intermediates.
 * Returns the inventory left after reserving ingredients and the jobs to run, or null if impossible.
 */
export function planCraft(
  inventory: ReadonlyMap<string, number>,
  recipeId: string,
  count: number,
  unlocked: ReadonlySet<string> = new Set(Object.keys(RECIPES)),
): { remaining: Map<string, number>; jobs: CraftJob[] } | null {
  const top = RECIPES[recipeId];
  if (!top || top.category !== 'craft' || count < 1 || !unlocked.has(recipeId)) return null;
  const avail = new Map(inventory);
  const jobs: CraftJob[] = [];
  const job = (recipe: string, give: Record<string, number>): CraftJob => {
    const ticks = Math.round(RECIPES[recipe].time * TPS);
    return { recipe, ticks, total: ticks, give };
  };

  const need = (item: string, n: number, depth: number): boolean => {
    const have = avail.get(item) ?? 0;
    const use = Math.min(have, n);
    avail.set(item, have - use);
    n -= use;
    if (n === 0) return true;
    const r = HAND_RECIPE_FOR[item];
    if (!r || depth > 8 || !unlocked.has(r.id)) return false;
    const outN = r.out[item];
    const times = Math.ceil(n / outN);
    for (const [i, c] of Object.entries(r.in)) if (!need(i, c * times, depth + 1)) return false;
    for (let k = 0; k < times; k++) {
      const surplus = k === times - 1 ? times * outN - n : 0;
      jobs.push(job(r.id, surplus > 0 ? { [item]: surplus } : {}));
    }
    return true;
  };

  for (let c = 0; c < count; c++) {
    for (const [i, n] of Object.entries(top.in)) if (!need(i, n, 0)) return null;
    jobs.push(job(top.id, { ...top.out }));
  }
  return { remaining: avail, jobs };
}

export const STARTING_ITEMS: Record<string, number> = {
  'iron-plate': 20,
  'burner-drill': 2,
  furnace: 2,
  coal: 10,
};

export class Game implements Sim {
  tick = 0;
  readonly world: World;
  readonly entities = new Map<number, Entity>();
  private grid = new Map<number, Entity>();
  nextId = 1;
  readonly player = new Inventory(BALANCE.playerSlots);
  craftQueue: CraftJob[] = [];
  manual: ManualMine | null = null;
  produced: Record<string, number> = {};
  /** Messages for the UI (toasts). Drained by the HUD. */
  events: string[] = [];
  readonly power = new PowerSystem();
  readonly logistics: LogisticSystem = new LogisticSystem(this);
  readonly trains: TrainSystem = new TrainSystem(this);
  readonly circuit = new CircuitSystem((id) => this.entities.get(id));
  readonly unlocked = new Set<string>(DEFAULT_RECIPES);
  readonly researched = new Set<string>();
  /** Completed units per tech (kept when switching research). */
  researchUnits: Record<string, number> = {};
  /** Completed levels of infinite techs. */
  techLevels: Record<string, number> = {};
  research: string | null = null;
  /** Techs to research after the current one, in order. */
  researchQueue: string[] = [];
  readonly stats = new ProductionStats();
  private undoStack: UndoOp[][] = [];
  private recording: UndoOp[] | null = null;
  /** Planned buildings waiting for the construction drone (in build order). */
  ghosts: BpEntity[] = [];
  private ghostGrid = new Map<number, BpEntity>();
  /** Buildings marked by the upgrade planner: entity id → target type (underground pairs use the entrance id). */
  upgrades = new Map<number, EntityType>();
  blueprints: Blueprint[] = [];
  nextBlueprintId = 1;
  topology = 0;
  launches = 0;
  /** Set on the first launch; the UI shows the victory screen and clears it. */
  victory = false;

  constructor(readonly seed: number) {
    this.world = new World(seed);
    this.chartArea(0, 0, START_CHART_RADIUS);
  }

  static create(seed = (Math.random() * 2 ** 31) | 0): Game {
    const g = new Game(seed);
    for (const [id, n] of Object.entries(STARTING_ITEMS)) g.player.add(id, n);
    return g;
  }

  // ------------------------------------------------------------ queries

  entityAt(x: number, y: number): Entity | undefined {
    return this.grid.get(gridKey(x, y));
  }

  entityById(id: number): Entity | undefined {
    return this.entities.get(id);
  }

  ghostAt(x: number, y: number): BpEntity | undefined {
    return this.ghostGrid.get(gridKey(x, y));
  }

  recordProduced(item: string, n = 1) {
    this.produced[item] = (this.produced[item] ?? 0) + n;
    this.stats.add(item, n, 0);
  }

  recordConsumed(item: string, n = 1) {
    this.stats.add(item, 0, n);
  }

  /** Machines that need attention, grouped by problem. */
  alerts(): Map<AlertKind, Entity[]> {
    const out = new Map<AlertKind, Entity[]>();
    for (const e of this.entities.values()) {
      const kind = ALERT_STATUSES[e.status];
      if (!kind) continue;
      // Idle poles are not interesting; inserters waiting for input are normal.
      if (ENTITIES[e.type].power === 'pole' && kind === 'no-power') continue;
      let list = out.get(kind);
      if (!list) out.set(kind, (list = []));
      list.push(e);
    }
    return out;
  }

  isUnlocked(recipe: string): boolean {
    return this.unlocked.has(recipe);
  }

  miningBonus(): number {
    let b = 0;
    for (const t of this.researched) b += TECHS[t]?.miningBonus ?? 0;
    return b;
  }

  miningProductivity(): number {
    let p = 0;
    for (const [id, lv] of Object.entries(this.techLevels)) p += (TECHS[id]?.miningProductivity ?? 0) * lv;
    return p;
  }

  // ------------------------------------------------------------ beacons

  private beaconEvents = 0;
  private beaconMap = new Map<number, Beacon[]>();
  private beaconMapTopo = -1;

  get beaconStamp(): number {
    // Both parts only ever grow, so any change yields a new, never-seen value.
    return this.topology * 4096 + this.beaconEvents;
  }

  beaconsChanged() {
    this.beaconEvents++;
  }

  /** Beacons whose area touches the entity (active or not). */
  beaconsAffecting(e: Entity): Beacon[] {
    if (this.beaconMapTopo !== this.topology) {
      this.beaconMap.clear();
      this.beaconMapTopo = this.topology;
      for (const b of this.entities.values()) {
        if (!(b instanceof Beacon)) continue;
        const r = BEACON.range;
        const seen = new Set<Entity>();
        for (let y = b.y - r; y < b.y + b.size + r; y++) {
          for (let x = b.x - r; x < b.x + b.size + r; x++) {
            const t = this.entityAt(x, y);
            if (!t || seen.has(t) || t instanceof Beacon || !t.moduleSlots) continue;
            seen.add(t);
            let list = this.beaconMap.get(t.id);
            if (!list) this.beaconMap.set(t.id, (list = []));
            list.push(b);
          }
        }
      }
    }
    return this.beaconMap.get(e.id) ?? [];
  }

  beaconEffect(e: Entity): { speed: number; energy: number } {
    let speed = 0;
    let energy = 0;
    for (const b of this.beaconsAffecting(e)) {
      if (!b.active) continue;
      for (const m of b.modules) {
        speed += MODULES[m].speed * BEACON.effectivity;
        energy += MODULES[m].energy * BEACON.effectivity;
      }
    }
    return { speed, energy };
  }

  currentTech(): Tech | null {
    return this.research ? TECHS[this.research] : null;
  }

  isResearched(id: string): boolean {
    return this.researched.has(id);
  }

  // ------------------------------------------------------------ map charting

  /** Explored chunks ("cx,cy"). Only charted land is shown and can be built on. */
  readonly charted = new Set<string>();

  isCharted(x: number, y: number): boolean {
    return this.charted.has(chunkKey(chunkOf(x), chunkOf(y)));
  }

  /** Chart every chunk within Chebyshev radius `r` of chunk (cx, cy). */
  chartArea(cx: number, cy: number, r: number) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) this.charted.add(chunkKey(cx + dx, cy + dy));
  }

  /**
   * Explore by looking: chart one uncharted chunk inside the tile rectangle (the screen) that borders
   * charted land, the one nearest the rectangle's centre. Panning into the fog keeps pushing it back,
   * like walking there. Returns whether a chunk was charted.
   */
  explore(x0: number, y0: number, x1: number, y1: number): boolean {
    const [ca, cb] = [chunkOf(Math.min(x0, x1)), chunkOf(Math.max(x0, x1))];
    const [ra, rb] = [chunkOf(Math.min(y0, y1)), chunkOf(Math.max(y0, y1))];
    // Zoomed far out (e.g. a big desktop window) only the area near the centre counts.
    const mx = chunkOf((x0 + x1) / 2);
    const my = chunkOf((y0 + y1) / 2);
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (let cy = Math.max(ra, my - 3); cy <= Math.min(rb, my + 3); cy++) {
      for (let cx = Math.max(ca, mx - 3); cx <= Math.min(cb, mx + 3); cx++) {
        if (this.charted.has(chunkKey(cx, cy))) continue;
        let border = false;
        for (let dy = -1; dy <= 1 && !border; dy++) for (let dx = -1; dx <= 1 && !border; dx++) if (this.charted.has(chunkKey(cx + dx, cy + dy))) border = true;
        if (!border) continue;
        const d = (cx - mx) ** 2 + (cy - my) ** 2;
        if (d < bestD) {
          bestD = d;
          best = [cx, cy];
        }
      }
    }
    if (!best) return false;
    this.charted.add(chunkKey(best[0], best[1]));
    return true;
  }

  private radarChunk(radar: Entity): [number, number] {
    return [chunkOf(radar.x + 1), chunkOf(radar.y + 1)];
  }

  radarNearby(radar: Entity) {
    const [cx, cy] = this.radarChunk(radar);
    this.chartArea(cx, cy, RADAR.nearby);
  }

  /** Chart the nearest uncharted chunk within radar range. Returns false when everything in range is charted. */
  radarScan(radar: Entity): boolean {
    const [cx, cy] = this.radarChunk(radar);
    for (let d = 1; d <= RADAR.range; d++) {
      for (let k = -d; k <= d; k++) {
        for (const [x, y] of [
          [cx + k, cy - d],
          [cx + k, cy + d],
          [cx - d, cy + k],
          [cx + d, cy + k],
        ]) {
          const key = chunkKey(x, y);
          if (this.charted.has(key)) continue;
          this.charted.add(key);
          return true;
        }
      }
    }
    return false;
  }

  /** Daylight 0..1 (drives solar output and the night overlay). */
  daylight(): number {
    return daylightAt(this.tick);
  }

  techAvailable(id: string): boolean {
    const t = TECHS[id];
    return !!t && !this.researched.has(id) && t.prereq.every((p) => this.researched.has(p));
  }

  /** Completed levels of an infinite tech. */
  techLevel(id: string): number {
    return this.techLevels[id] ?? 0;
  }

  /** Units needed to finish a tech (infinite techs get pricier each level). */
  techCount(id: string): number {
    const t = TECHS[id];
    return t.infinite ? t.count * (this.techLevel(id) + 1) : t.count;
  }

  setResearch(id: string | null): boolean {
    if (id !== null && !this.techAvailable(id)) return false;
    this.research = id;
    if (id) this.researchQueue = this.researchQueue.filter((q) => q !== id);
    return true;
  }

  /**
   * Add a tech to the end of the research queue, first queueing any missing prerequisites.
   * Starts it immediately if nothing is being researched.
   */
  queueResearch(id: string): boolean {
    if (!TECHS[id] || this.researched.has(id) || id === this.research || this.researchQueue.includes(id)) return false;
    const add = (t: string) => {
      if (this.researched.has(t) || t === this.research || this.researchQueue.includes(t)) return;
      for (const p of TECHS[t].prereq) add(p);
      this.researchQueue.push(t);
    };
    add(id);
    if (!this.research) this.advanceResearch();
    return true;
  }

  dequeueResearch(id: string) {
    // Also drop queued techs that depended on it.
    const drop = new Set([id]);
    for (const q of this.researchQueue) if (TECHS[q].prereq.some((p) => drop.has(p))) drop.add(q);
    this.researchQueue = this.researchQueue.filter((q) => !drop.has(q));
  }

  /** Start the first queued tech whose prerequisites are done. */
  private advanceResearch() {
    const next = this.researchQueue.find((q) => this.techAvailable(q));
    if (next) this.setResearch(next);
  }

  addResearchUnit(id: string) {
    const t = TECHS[id];
    if (!t || this.researched.has(id)) return;
    this.researchUnits[id] = (this.researchUnits[id] ?? 0) + 1;
    if (this.researchUnits[id] >= this.techCount(id)) this.completeResearch(id);
  }

  completeResearch(id: string) {
    const t = TECHS[id];
    if (t.infinite) {
      this.techLevels[id] = this.techLevel(id) + 1;
      delete this.researchUnits[id];
      this.events.push(`研究完成：${t.name} 第 ${this.techLevels[id]} 级！`);
      // Keep researching the next level unless something else is queued.
      if (this.research === id && this.researchQueue.some((q) => this.techAvailable(q))) {
        this.research = null;
        this.advanceResearch();
      }
      return;
    }
    this.researched.add(id);
    for (const r of t.unlocks) this.unlocked.add(r);
    delete this.researchUnits[id];
    this.researchQueue = this.researchQueue.filter((q) => q !== id);
    this.events.push(`研究完成：${t.name}！`);
    if (this.research === id) {
      this.research = null;
      this.advanceResearch();
    }
  }

  goalDone(goal: Goal): boolean {
    if (goal.launch) return this.launches >= goal.launch;
    if (goal.tech === '*') return FINITE_TECHS.every((t) => this.researched.has(t));
    if (goal.tech) return this.researched.has(goal.tech);
    return this.goalProduced(goal) >= goal.count!;
  }

  /** Total produced of a goal's item (or any of its alternatives). */
  goalProduced(goal: Goal): number {
    return (goal.anyOf ?? [goal.item!]).reduce((s, id) => s + (this.produced[id] ?? 0), 0);
  }

  /** Progress (0..1) toward a goal. */
  goalProgress(goal: Goal): number {
    if (goal.launch) {
      if (this.launches >= goal.launch) return 1;
      let best = 0;
      for (const e of this.entities.values()) if (e instanceof RocketSilo) best = Math.max(best, e.parts / BALANCE.rocketParts);
      return best;
    }
    if (goal.tech === '*') return this.researched.size / FINITE_TECHS.length;
    if (goal.tech) return this.researched.has(goal.tech) ? 1 : (this.researchUnits[goal.tech] ?? 0) / TECHS[goal.tech].count;
    return Math.min(1, this.goalProduced(goal) / goal.count!);
  }

  goalIndex(): number {
    const i = GOALS.findIndex((g) => !this.goalDone(g));
    return i < 0 ? GOALS.length : i;
  }

  /** Top-left tile for an entity of `type` anchored on the tapped tile. */
  static anchor(type: EntityType, tx: number, ty: number): [number, number] {
    const off = Math.floor((ENTITIES[type].size - 1) / 2);
    return [tx - off, ty - off];
  }

  canPlace(type: EntityType, x: number, y: number, needItem = true): string | null {
    const def = ENTITIES[type];
    const size = def.size;
    if (needItem && this.player.count(type) < 1) return `背包里没有${ITEMS[type].name}`;
    for (const [cx, cy] of [
      [x, y],
      [x + size - 1, y + size - 1],
      [x + size - 1, y],
      [x, y + size - 1],
    ]) {
      if (!this.isCharted(cx, cy)) return '这里还没探索（把画面停在黑色区域边上会慢慢探开，或建雷达）';
    }
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        if (this.entityAt(x + dx, y + dy)) return '位置被占用';
        if (this.world.isWater(x + dx, y + dy)) return '不能建在水上';
        const ob = this.world.obstacle(x + dx, y + dy);
        if (ob === Terrain.Cliff) return '悬崖挡住（需要悬崖炸药炸开）';
        if (ob !== null) return '有树或石头挡住（用 ✋ 点击清除，或用 ⬚ 框拆）';
      }
    }
    if (type === 'offshore-pump' && this.pumpDir(x, y) === null) return '抽水机必须紧挨水边';
    if (def.miningArea) {
      const off = (def.miningArea - size) / 2;
      const mines = def.mines ?? 'ore';
      let hasOre = false;
      let uranium = false;
      for (let dy = 0; dy < def.miningArea && !hasOre; dy++) {
        for (let dx = 0; dx < def.miningArea && !hasOre; dx++) {
          const tx = x - off + dx;
          const ty = y - off + dy;
          if (this.world.resourceAmount(tx, ty) <= 0) continue;
          const code = this.world.resourceCode(tx, ty);
          if (canMineCode(mines, code)) hasOre = true;
          else if (code === URANIUM_CODE) uranium = true;
        }
      }
      if (!hasOre) return mines === 'oil' ? '抽油机必须放在原油井上' : uranium ? '铀矿只能用电力采矿机开采' : '采矿机必须放在矿上';
    }
    return null;
  }

  /** Direction an offshore pump at (x, y) should face: `prefer` if it faces water, else any water side. */
  pumpDir(x: number, y: number, prefer?: Dir): Dir | null {
    if (prefer !== undefined && this.world.isWater(x + DX[prefer], y + DY[prefer])) return prefer;
    for (const d of [0, 1, 2, 3] as Dir[]) if (this.world.isWater(x + DX[d], y + DY[d])) return d;
    return null;
  }

  // ------------------------------------------------------------ commands

  /**
   * Place an entity with top-left at (x, y). Returns the entity or an error message.
   * Rails: `link` is the direction of the rail to connect to (drag-building), `null` for no automatic
   * links (blueprints set them explicitly), or undefined to join neighbouring track ends.
   */
  place(type: EntityType, x: number, y: number, dir: Dir, useItem = true, mode?: 'in' | 'out', link?: Dir | null): Entity | string {
    const err = this.canPlace(type, x, y, useItem);
    if (err) return err;
    if (type === 'offshore-pump') dir = this.pumpDir(x, y, dir)!;
    if (useItem) this.player.remove(type, 1);
    const size = ENTITIES[type].size;
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        const gh = this.ghostAt(x + dx, y + dy);
        if (gh) this.removeGhost(gh);
      }
    }
    const e = createEntity(type, this.nextId++, x, y, ENTITIES[type].rotatable ? dir : 0);
    if (e instanceof TrainStop) e.name = this.newStationName();
    this.addEntity(e);
    if (e instanceof Underground) this.pairUnderground(e, mode);
    if (e instanceof Rail) {
      if (link !== undefined && link !== null) this.linkRails(e, link);
      else if (link === undefined) this.autoLinkRail(e);
    }
    this.topology++;
    this.recording?.push({ kind: 'place', id: e.id });
    return e;
  }

  // ------------------------------------------------------------ rails & trains

  private railAt(x: number, y: number): Rail | null {
    const e = this.entityAt(x, y);
    return e instanceof Rail ? e : null;
  }

  /** Connect a rail to the rail next to it in direction `d` (both ways). */
  linkRails(r: Rail, d: Dir): boolean {
    const n = this.railAt(r.x + DX[d], r.y + DY[d]);
    if (!n) return false;
    r.links |= 1 << d;
    n.links |= 1 << ((d + 2) % 4);
    this.topology++;
    return true;
  }

  /** A freshly tapped rail joins neighbouring track ends (rails with at most one connection). */
  private autoLinkRail(r: Rail) {
    const count = (m: number) => ((m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1));
    for (const d of [0, 1, 2, 3] as Dir[]) {
      const n = this.railAt(r.x + DX[d], r.y + DY[d]);
      if (n && count(n.links) <= 1 && count(r.links) < 2) this.linkRails(r, d);
    }
  }

  private newStationName(): string {
    const names = new Set(this.trains.stationNames());
    let i = 1;
    while (names.has(`站点 ${i}`)) i++;
    return `站点 ${i}`;
  }

  trainCarAt(x: number, y: number) {
    return this.trains.stoppedCarAt(x, y);
  }

  /** Put a locomotive or cargo wagon from the backpack onto a rail. */
  placeTrainCar(kind: CarKind, x: number, y: number, dir: Dir): Train | string {
    if (this.player.count(kind) < 1) return `背包里没有${ITEMS[kind].name}`;
    const t = this.trains.place(kind, x, y, dir);
    if (typeof t !== 'string') this.player.remove(kind, 1);
    return t;
  }

  // ------------------------------------------------------------ undo

  /** Start grouping player actions into one undo step (call undoEnd when the gesture ends). */
  undoBegin() {
    if (!this.recording) this.recording = [];
  }

  undoEnd() {
    if (this.recording?.length) {
      this.undoStack.push(this.recording);
      if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    }
    this.recording = null;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  /** Revert the last gesture. Returns a short result message. */
  undo(): string {
    this.recording = null;
    const ops = this.undoStack.pop();
    if (!ops) return '没有可撤销的操作';
    let failed = 0;
    for (let i = ops.length - 1; i >= 0; i--) if (!this.revert(ops[i])) failed++;
    return failed ? `已撤销（${failed} 项无法恢复：位置被占用或背包里缺少物品）` : '已撤销';
  }

  private revert(op: UndoOp): boolean {
    switch (op.kind) {
      case 'place': {
        const e = this.entities.get(op.id);
        return !e || this.remove(e);
      }
      case 'rotate': {
        const e = this.entities.get(op.id);
        if (!e) return false;
        e.dir = op.dir;
        this.topology++;
        return true;
      }
      case 'ghost':
        this.removeGhost(op.ghost);
        return true;
      case 'replace': {
        const e = this.entities.get(op.id);
        return !!e && this.replaceEntity(e, op.oldType) === null;
      }
      case 'mark':
        if (!this.entities.has(op.id)) return false;
        if (op.prev) this.upgrades.set(op.id, op.prev);
        else this.upgrades.delete(op.id);
        return true;
      case 'remove': {
        const d = op.data as { id: number; type: EntityType; x: number; y: number; dir: Dir };
        const size = ENTITIES[d.type].size;
        for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) if (this.entityAt(d.x + dx, d.y + dy)) return false;
        if (!this.player.has(op.refund) || this.entities.has(d.id)) return false;
        for (const [id, n] of Object.entries(op.refund)) this.player.remove(id, n);
        const e = restoreEntity(op.data);
        this.addEntity(e);
        if (e instanceof Underground) {
          e.partner = null;
          this.pairUnderground(e, e.mode);
        }
        // Reconnect the wires that came back as items; ones whose partner is gone stay in the backpack.
        for (const id of op.wires ?? []) {
          const p = this.entities.get(id);
          if (p && wireInReach(e, p)) this.circuit.connect(e, p);
          else this.player.add('red-wire', 1);
        }
        return true;
      }
    }
  }

  /** Remove every building, ghost and tree/rock touching the rectangle. */
  deconstructArea(x0: number, y0: number, x1: number, y1: number): { removed: number; failed: number; cleared: number } {
    const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
    const targets = new Set<Entity>();
    let cleared = 0;
    let failed = 0;
    // Trains first, so the rails under them can go too.
    for (const t of [...this.trains.trains]) {
      if (!t.tiles.some(([x, y]) => x >= ax && x <= bx && y >= ay && y <= by)) continue;
      if (!this.trains.remove(t)) failed++;
    }
    for (let y = ay; y <= by; y++) {
      for (let x = ax; x <= bx; x++) {
        const e = this.entityAt(x, y);
        if (e) targets.add(e);
        const gh = this.ghostAt(x, y);
        if (gh) this.removeGhost(gh);
        if (this.clearObstacle(x, y)) cleared++;
      }
    }
    let removed = 0;
    for (const e of targets) {
      if (this.remove(e, true)) removed++;
      else failed++;
    }
    return { removed, failed, cleared };
  }

  /** Clear a tree/rock into the backpack (refuses when its drops don't fit), or blast a cliff with an explosive. */
  clearObstacle(x: number, y: number): boolean {
    const t = this.world.obstacle(x, y);
    if (t === null) return false;
    if (t === Terrain.Cliff) {
      if (this.player.count('cliff-explosives') < 1) return false;
      this.player.remove('cliff-explosives', 1);
      this.recordConsumed('cliff-explosives', 1);
      this.world.blastCliffs(x, y);
      return true;
    }
    const loot = OBSTACLE_LOOT[t];
    if (!this.player.canAddAll(loot)) return false;
    this.world.clearObstacle(x, y);
    this.giveToPlayer(loot);
    for (const [id, n] of Object.entries(loot)) this.recordProduced(id, n);
    return true;
  }

  /**
   * Pair an underground belt half. Without an explicit mode it becomes an exit if an unpaired
   * entrance facing the same way is within range behind it, otherwise an entrance.
   */
  private pairUnderground(u: Underground, mode?: 'in' | 'out') {
    const find = (d: number, want: 'in' | 'out'): Underground | null => {
      for (let k = 1; k <= u.range; k++) {
        const e = this.entityAt(u.x + DX[d] * k, u.y + DY[d] * k);
        if (e instanceof Underground && e.type === u.type && e.dir === u.dir && e.mode === want && e.partner === null) return e;
      }
      return null;
    };
    const link = (a: Underground, b: Underground) => {
      a.partner = b.id;
      b.partner = a.id;
    };
    if (mode !== 'in') {
      const entrance = find((u.dir + 2) % 4, 'in');
      if (entrance || mode === 'out') {
        u.mode = 'out';
        if (entrance) link(entrance, u);
        return;
      }
    }
    u.mode = 'in';
    const exit = find(u.dir, 'out');
    if (exit) link(u, exit);
  }

  addEntity(e: Entity) {
    this.entities.set(e.id, e);
    for (let dy = 0; dy < e.size; dy++) for (let dx = 0; dx < e.size; dx++) this.grid.set(gridKey(e.x + dx, e.y + dy), e);
    this.nextId = Math.max(this.nextId, e.id + 1);
    e.sim = this;
    if (ENTITIES[e.type].power) this.power.dirty = true;
    // A restored rail (undo, load, upgrade) reconnects to the neighbours it was linked to.
    if (e instanceof Rail) {
      for (let d = 0; d < 4; d++) {
        if (!e.linked(d)) continue;
        const n = this.railAt(e.x + DX[d], e.y + DY[d]);
        if (n) n.links |= 1 << ((d + 2) % 4);
      }
    }
    this.circuit.markDirty();
    this.topology++;
  }

  /** Everything the player gets back when removing `e` (the entity itself, its contents, tunnel items, wires). */
  private removalRefund(e: Entity): Record<string, number> {
    const refund = { ...e.contents() };
    refund[e.type] = (refund[e.type] ?? 0) + 1;
    for (const m of e.modules) refund[m] = (refund[m] ?? 0) + 1;
    const wires = this.circuit.partners(e.id).length;
    if (wires) refund['red-wire'] = (refund['red-wire'] ?? 0) + wires;
    if (e instanceof Underground && e.mode === 'out') {
      for (const it of e.partnerEntity(this)?.items ?? []) if (it.pos > 1) refund[it.item] = (refund[it.item] ?? 0) + 1;
    }
    return refund;
  }

  /**
   * Remove an entity, returning it and its contents to the player.
   * Refuses (returns false) when the backpack can't hold everything, so nothing is ever destroyed.
   * `quiet` skips the per-entity message (bulk tools report a summary instead).
   */
  remove(e: Entity, quiet = false): boolean {
    if (e instanceof Rail && this.trains.trainAt(e.x, e.y)) {
      if (!quiet) this.events.push('铁轨上有火车，先拆除火车');
      return false;
    }
    const refund = this.removalRefund(e);
    if (!this.player.canAddAll(refund)) {
      if (!quiet) this.events.push(`背包空间不足，无法拆除${ENTITIES[e.type].name}`);
      return false;
    }
    this.recording?.push({ kind: 'remove', data: JSON.parse(JSON.stringify(e.serialize())), refund, wires: this.circuit.partners(e.id) });
    this.upgrades.delete(e.id);
    this.circuit.removeEntity(e.id);
    if (e instanceof Rail) {
      for (let d = 0; d < 4; d++) {
        const n = this.railAt(e.x + DX[d], e.y + DY[d]);
        if (n) n.links &= ~(1 << ((d + 2) % 4));
      }
    }
    if (e instanceof Underground) {
      const p = e.partnerEntity(this);
      if (p) {
        p.partner = null;
        // Items already past the entrance tile are part of the refund when the exit disappears.
        if (e.mode === 'out') p.items = p.items.filter((it) => it.pos <= 1);
      }
      e.partner = null;
    }
    this.entities.delete(e.id);
    for (let dy = 0; dy < e.size; dy++) for (let dx = 0; dx < e.size; dx++) this.grid.delete(gridKey(e.x + dx, e.y + dy));
    if (ENTITIES[e.type].power) this.power.dirty = true;
    this.topology++;
    e.sim = null;
    e.net = null;
    this.giveToPlayer(refund);
    return true;
  }

  rotate(e: Entity, dir?: Dir) {
    // Underground halves are paired along their direction, so they keep it.
    if (!ENTITIES[e.type].rotatable || e instanceof Underground) return;
    const next = dir ?? (((e.dir + 1) % 4) as Dir);
    if (next === e.dir) return;
    this.recording?.push({ kind: 'rotate', id: e.id, dir: e.dir });
    e.dir = next;
    this.topology++;
  }

  setFilter(e: Splitter | Inserter, item: string | null) {
    e.filter = item && ITEMS[item] ? item : null;
  }

  // ------------------------------------------------------------ circuit network

  /**
   * Wire two buildings together (costs one 电路导线), or unwire them if already connected (refunds it).
   * Returns a message for the player and whether anything changed.
   */
  toggleWire(a: Entity, b: Entity): { ok: boolean; msg: string } {
    if (a === b) return { ok: false, msg: '请选择另一个建筑' };
    if (!WIRE_TYPES.has(a.type) || !WIRE_TYPES.has(b.type)) return { ok: false, msg: '只能连接箱子、传送带、机械臂、常量运算器和小灯' };
    if (this.circuit.connected(a, b)) {
      if (!this.player.canAddAll({ 'red-wire': 1 })) return { ok: false, msg: '背包已满，无法收回导线' };
      this.circuit.disconnect(a, b);
      this.player.add('red-wire', 1);
      return { ok: true, msg: '已断开导线' };
    }
    if (!wireInReach(a, b)) return { ok: false, msg: `太远了（导线最长 ${CIRCUIT.reach} 格）` };
    if (this.player.count('red-wire') < 1) return { ok: false, msg: '背包里没有电路导线' };
    this.player.remove('red-wire', 1);
    this.circuit.connect(a, b);
    return { ok: true, msg: `已连接：${ENTITIES[a.type].name} ↔ ${ENTITIES[b.type].name}` };
  }

  setCondition(e: Entity, cond: CircuitCond | null) {
    if (!COND_TYPES.has(e.type)) return;
    e.cond = cond ? { signal: cond.signal && ITEMS[cond.signal] ? cond.signal : null, op: cond.op, value: Math.round(cond.value) } : null;
  }

  /** Set one constant combinator signal, or remove it with `count` null. */
  setConstant(c: ConstantCombinator, item: string, count: number | null) {
    if (!ITEMS[item]) return;
    const i = c.signals.findIndex((s) => s.item === item);
    if (count === null) {
      if (i >= 0) c.signals.splice(i, 1);
      return;
    }
    const n = Math.max(-1e9, Math.min(1e9, Math.round(count)));
    if (i >= 0) c.signals[i].count = n;
    else if (c.signals.length < CIRCUIT.combinatorSignals) c.signals.push({ item, count: n });
  }

  /** Why `e` can't be swapped for `type` in place right now, or null if it can. */
  replaceError(e: Entity, type: EntityType): string | null {
    if (!canFastReplace(e.type, type)) return `${ENTITIES[e.type].name}不能替换为${ENTITIES[type].name}`;
    const pair = e instanceof Underground ? e.partnerEntity(this) : null;
    const need = pair ? 2 : 1;
    if (this.player.count(type) < need) return `背包里的${ITEMS[type].name}不够（需要 ${need} 个）`;
    if (pair && Math.abs(pair.x - e.x) + Math.abs(pair.y - e.y) > BELT_TIERS[UNDERGROUND_TIER[type]].range) {
      return '两端距离超出该地下传送带的最远距离';
    }
    if (e instanceof Chest && e.inv.usedSlots() > (createEntity(type, 0, 0, 0, 0) as Chest).inv.slots) return '箱子里的物品放不进更小的箱子';
    if (e.modules.length > (MODULE_SLOTS[type] ?? 0)) return `${ENTITIES[type].name}的模块槽不够，请先取出模块`;
    return null;
  }

  /**
   * Swap a building for another tier of the same kind in place (fast replace), keeping its id,
   * direction, settings and contents. Underground pairs are swapped together.
   * Returns an error message, or null on success.
   */
  replaceEntity(e: Entity, type: EntityType): string | null {
    const err = this.replaceError(e, type);
    if (err) return err;
    const oldType = e.type;
    const pair = e instanceof Underground ? e.partnerEntity(this) : null;
    const halves = pair ? [e, pair] : [e];
    this.player.remove(type, halves.length);
    if (!this.player.canAddAll({ [oldType]: halves.length })) {
      this.player.add(type, halves.length);
      return '背包空间不足';
    }
    for (const h of halves) this.swapEntity(h, type);
    this.giveToPlayer({ [oldType]: halves.length });
    this.recording?.push({ kind: 'replace', id: e.id, oldType });
    return null;
  }

  private swapEntity(old: Entity, type: EntityType) {
    const data = old.serialize();
    old.sim = null;
    old.net = null;
    this.upgrades.delete(old.id);
    this.addEntity(restoreEntity({ ...data, type }));
    this.power.dirty = true;
  }

  // ------------------------------------------------------------ upgrade planner

  /** The tier an upgrade planner would turn `type` into (only unlocked or owned tiers), or null. */
  upgradeTargetFor(type: EntityType, mode: UpgradeMode = 'next'): EntityType | null {
    const chain = upgradeChain(type);
    if (!chain) return null;
    const above = chain.slice(chain.indexOf(type) + 1).filter((t) => this.isUnlocked(t) || this.player.count(t) > 0);
    return (mode === 'next' ? above[0] : above[above.length - 1]) ?? null;
  }

  /** Underground pairs share one mark, stored on the entrance. */
  private markId(e: Entity): number {
    return e instanceof Underground && e.mode === 'out' && e.partner !== null ? e.partner : e.id;
  }

  /** Target type the entity (or its underground partner) is marked to upgrade to. */
  upgradeMark(e: Entity): EntityType | undefined {
    return this.upgrades.get(this.markId(e));
  }

  private setMark(id: number, type: EntityType | null) {
    this.recording?.push({ kind: 'mark', id, prev: this.upgrades.get(id) ?? null });
    if (type) this.upgrades.set(id, type);
    else this.upgrades.delete(id);
  }

  /**
   * Upgrade planner: mark every upgradable building in the box. If nothing new could be marked,
   * the box instead clears existing marks (drag again to cancel).
   */
  markUpgradeArea(x0: number, y0: number, x1: number, y1: number, mode: UpgradeMode = 'next'): { marked: number; cleared: number } {
    const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
    const targets = new Map<number, Entity>();
    for (let y = ay; y <= by; y++) {
      for (let x = ax; x <= bx; x++) {
        const e = this.entityAt(x, y);
        if (e) targets.set(this.markId(e), this.entities.get(this.markId(e)) ?? e);
      }
    }
    let marked = 0;
    for (const [id, e] of targets) {
      const t = this.upgradeTargetFor(e.type, mode);
      if (!t || this.upgrades.get(id) === t) continue;
      this.setMark(id, t);
      marked++;
    }
    let cleared = 0;
    if (marked === 0) {
      for (const id of targets.keys()) {
        if (!this.upgrades.has(id)) continue;
        this.setMark(id, null);
        cleared++;
      }
    }
    return { marked, cleared };
  }

  /** Items the construction drone needs for one upgrade mark. */
  private upgradeCost(id: number): number {
    const e = this.entities.get(id);
    return e instanceof Underground && e.partner !== null ? 2 : 1;
  }

  setChestLimit(e: Chest, limit: number | null) {
    e.limit = limit === null ? null : Math.max(0, Math.min(e.inv.slots, Math.round(limit)));
  }

  // ------------------------------------------------------------ ghosts & blueprints

  /** Queue a planned building. Returns false if the spot is blocked or already built. */
  placeGhost(gh: BpEntity): boolean {
    const size = ENTITIES[gh.type].size;
    if (!this.isCharted(gh.x, gh.y) || !this.isCharted(gh.x + size - 1, gh.y + size - 1)) return false;
    const existing = this.entityAt(gh.x, gh.y);
    if (existing && existing.type === gh.type && existing.x === gh.x && existing.y === gh.y) return false;
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        if (this.entityAt(gh.x + dx, gh.y + dy) || this.ghostAt(gh.x + dx, gh.y + dy)) return false;
      }
    }
    const g = { ...gh };
    this.ghosts.push(g);
    for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) this.ghostGrid.set(gridKey(g.x + dx, g.y + dy), g);
    this.recording?.push({ kind: 'ghost', ghost: g });
    return true;
  }

  removeGhost(gh: BpEntity) {
    const i = this.ghosts.indexOf(gh);
    if (i < 0) return;
    this.ghosts.splice(i, 1);
    const size = ENTITIES[gh.type].size;
    for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) this.ghostGrid.delete(gridKey(gh.x + dx, gh.y + dy));
  }

  /** Cancel all planned construction: ghosts and upgrade marks. */
  cancelGhosts() {
    for (const gh of [...this.ghosts]) this.removeGhost(gh);
    this.upgrades.clear();
  }

  /** Items still needed to finish all ghosts and upgrades. */
  ghostNeeds(): Record<string, number> {
    const need: Record<string, number> = {};
    for (const gh of this.ghosts) {
      need[gh.type] = (need[gh.type] ?? 0) + 1;
      for (const m of gh.modules ?? []) need[m] = (need[m] ?? 0) + 1;
      if (this.ghostOnCliff(gh)) need['cliff-explosives'] = (need['cliff-explosives'] ?? 0) + 1;
    }
    for (const [id, t] of this.upgrades) need[t] = (need[t] ?? 0) + this.upgradeCost(id);
    return need;
  }

  /** Does a planned building overlap a cliff (so the drone needs an explosive first)? */
  ghostOnCliff(gh: BpEntity): boolean {
    const size = ENTITIES[gh.type].size;
    for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) if (this.world.obstacle(gh.x + dx, gh.y + dy) === Terrain.Cliff) return true;
    return false;
  }

  /** Construction drone: build one ghost, or else perform one upgrade, that we have the items for. */
  private runDrone() {
    // Drone work is not a player gesture, so keep it out of any open undo step.
    const rec = this.recording;
    this.recording = null;
    try {
      if (!this.buildGhosts()) this.performUpgrade();
    } finally {
      this.recording = rec;
    }
  }

  private performUpgrade() {
    for (const [id, t] of this.upgrades) {
      const e = this.entities.get(id);
      if (!e || !canFastReplace(e.type, t)) {
        this.upgrades.delete(id);
        continue;
      }
      if (this.player.count(t) < this.upgradeCost(id)) continue;
      const err = this.replaceEntity(e, t);
      if (err) {
        this.upgrades.delete(id);
        this.events.push(`无法升级${ENTITIES[e.type].name}：${err}`);
      }
      return;
    }
  }

  /** Build the first ghost we have the item for. Returns whether the drone did anything. */
  private buildGhosts(): boolean {
    for (const gh of this.ghosts) {
      if (this.player.count(gh.type) < 1 || this.logistics.isGhostAssigned(gh)) continue;
      const e = this.constructGhost(gh, true);
      if (e === null) continue;
      if (typeof e === 'string') this.events.push(`无法建造${ITEMS[gh.type].name}：${e}`);
      return true;
    }
    return false;
  }

  /**
   * Build a ghost now (by the drone from the backpack, or by a construction robot carrying the item).
   * Clears trees/rocks in the way (and blasts cliffs if explosives are available).
   * Returns the entity, an error (the ghost is dropped), or null when still blocked by an obstacle.
   */
  constructGhost(gh: BpEntity, useItem: boolean): Entity | string | null {
    const size = ENTITIES[gh.type].size;
    let blocked = false;
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        this.clearObstacle(gh.x + dx, gh.y + dy);
        if (this.world.obstacle(gh.x + dx, gh.y + dy) !== null) blocked = true;
      }
    }
    if (blocked) return null;
    this.removeGhost(gh);
    const e = this.place(gh.type, gh.x, gh.y, gh.dir, useItem, gh.mode, gh.links !== undefined ? null : undefined);
    if (typeof e === 'string') return e;
    if (e instanceof Rail && gh.links) for (const d of [0, 1, 2, 3] as Dir[]) if (gh.links & (1 << d)) this.linkRails(e, d);
    if (e instanceof TrainStop && gh.station) e.name = gh.station;
    if (e instanceof Assembler && gh.recipe && this.isUnlocked(gh.recipe)) e.setRecipe(gh.recipe);
    if ((e instanceof Splitter || e instanceof Inserter) && gh.filter) this.setFilter(e, gh.filter);
    if (e instanceof Chest && gh.limit !== undefined && gh.limit !== null) this.setChestLimit(e, gh.limit);
    if (e instanceof LogisticChest && gh.requests) e.requests = gh.requests.map((r) => ({ ...r }));
    if (gh.cond) this.setCondition(e, gh.cond);
    if (e instanceof ConstantCombinator && gh.signals) for (const s of gh.signals) this.setConstant(e, s.item, s.count);
    // Modules the backpack can't supply yet are skipped; the building works without them.
    for (const m of gh.modules ?? []) if (this.player.count(m) > 0) this.insertModule(e, m);
    return e;
  }

  /** Copy every entity overlapping the rectangle into a new blueprint. */
  createBlueprint(x0: number, y0: number, x1: number, y1: number): Blueprint | null {
    const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
    const set = new Set<Entity>();
    for (let y = ay; y <= by; y++) {
      for (let x = ax; x <= bx; x++) {
        const e = this.entityAt(x, y);
        if (e) set.add(e);
      }
    }
    const bp = makeBlueprint([...set], this.nextBlueprintId, `蓝图 ${this.nextBlueprintId}`);
    if (!bp) return null;
    this.nextBlueprintId++;
    this.blueprints.unshift(bp);
    this.blueprints.length = Math.min(this.blueprints.length, BALANCE.maxBlueprints);
    return bp;
  }

  deleteBlueprint(id: number) {
    this.blueprints = this.blueprints.filter((b) => b.id !== id);
  }

  /** Add a blueprint from a shared string. Returns it, or null if the string is invalid. */
  importBlueprint(text: string): Blueprint | null {
    const bp = decodeBlueprint(text, this.nextBlueprintId);
    if (!bp) return null;
    this.nextBlueprintId++;
    this.blueprints.unshift(bp);
    this.blueprints.length = Math.min(this.blueprints.length, BALANCE.maxBlueprints);
    return bp;
  }

  /** Queue ghosts for a blueprint with its top-left at (ox, oy). */
  pasteBlueprint(bp: Blueprint, ox: number, oy: number): { placed: number; skipped: number } {
    let placed = 0;
    let skipped = 0;
    // Entrances first so exits pair to them when built in order.
    const order = [...bp.entities].sort((a, b) => (a.mode === 'in' ? 0 : 1) - (b.mode === 'in' ? 0 : 1));
    for (const e of order) {
      if (this.placeGhost({ ...e, x: ox + e.x, y: oy + e.y })) placed++;
      else skipped++;
    }
    return { placed, skipped };
  }

  setRecipe(e: Assembler, recipe: string | null): boolean {
    if (recipe !== null && !this.isUnlocked(recipe)) return false;
    if (!this.player.canAddAll(e.contents())) {
      this.events.push('背包空间不足，无法更换配方（机器里的物品放不下）');
      return false;
    }
    this.giveToPlayer(e.setRecipe(recipe));
    return true;
  }

  giveToPlayer(bag: Record<string, number>) {
    let lost = 0;
    for (const [id, n] of Object.entries(bag)) lost += n - this.player.add(id, n);
    if (lost > 0) this.events.push(`背包已满，丢失了 ${lost} 个物品`);
  }

  /** Move up to `max` of `item` from the player into an entity. Returns the moved count. */
  transferToEntity(e: Entity, item: string, max = Infinity): number {
    let moved = 0;
    while (moved < max && this.player.count(item) > 0 && e.canAccept(item) && e.insert(item)) {
      this.player.remove(item, 1);
      moved++;
    }
    return moved;
  }

  /** Take all outputs (or for chests, a specific item / everything) from an entity into the player. */
  takeFromEntity(e: Entity, item?: string): number {
    let moved = 0;
    for (;;) {
      const got = e.takeOutput((i) => (item === undefined || i === item) && this.player.canAdd(i, 1));
      if (!got) break;
      this.player.add(got, 1);
      moved++;
    }
    return moved;
  }

  /** Take everything from a specific machine slot back into the player inventory. */
  takeSlot(e: Entity, slot: 'fuel' | 'input'): number {
    const s: Slot | null =
      slot === 'fuel' && (e instanceof Furnace || e instanceof BurnerDrill || e instanceof Generator || e instanceof Boiler)
        ? e.burner
        : slot === 'input' && e instanceof Furnace
          ? e.input
          : null;
    if (!s || !s.item) return 0;
    const n = this.player.add(s.item, s.count);
    s.count -= n;
    if (s.count === 0) s.item = null;
    return n;
  }

  /**
   * Queue a hand-craft, recursively crafting missing intermediates.
   * Ingredients are reserved immediately. Returns false if not craftable.
   */
  craft(recipeId: string, count = 1): boolean {
    const plan = planCraft(this.player.items, recipeId, count, this.unlocked);
    if (!plan) return false;
    this.player.replace(plan.remaining);
    this.craftQueue.push(...plan.jobs);
    return true;
  }

  private craftCache = new Map<string, number>();
  private craftCacheKey = '';

  /** How many times a recipe could be hand-crafted right now (capped). Cached per inventory version. */
  craftableCount(recipeId: string, cap = 99): number {
    const key = `${this.player.version}:${this.unlocked.size}`;
    if (key !== this.craftCacheKey) {
      this.craftCache.clear();
      this.craftCacheKey = key;
    }
    const memo = `${recipeId}:${cap}`;
    const hit = this.craftCache.get(memo);
    if (hit !== undefined) return hit;
    let lo = 0;
    let hi = cap;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (planCraft(this.player.items, recipeId, mid, this.unlocked)) lo = mid;
      else hi = mid - 1;
    }
    this.craftCache.set(memo, lo);
    return lo;
  }

  cancelCrafting() {
    // Refund the inputs of every queued job, then subtract intermediates that were never produced.
    const bag: Record<string, number> = {};
    for (const j of this.craftQueue) for (const [id, n] of Object.entries(RECIPES[j.recipe].in)) bag[id] = (bag[id] ?? 0) + n;
    for (const j of this.craftQueue) {
      const r = RECIPES[j.recipe];
      const [outId, outN] = Object.entries(r.out)[0];
      const consumedByLater = outN - (j.give[outId] ?? 0);
      if (consumedByLater > 0 && bag[outId]) bag[outId] = Math.max(0, bag[outId] - consumedByLater);
    }
    this.craftQueue = [];
    this.giveToPlayer(bag);
  }

  setManualMine(x: number, y: number): boolean {
    if (!this.isCharted(x, y)) return false;
    const ob = this.world.obstacle(x, y);
    if (ob === Terrain.Cliff) {
      if (this.clearObstacle(x, y)) this.events.push('💥 悬崖已炸开');
      else this.events.push('悬崖需要用悬崖炸药炸开（研究“悬崖炸药”）');
      return false;
    }
    if (ob !== null) {
      this.manual = { x, y, progress: 0 };
      return true;
    }
    if (this.world.resourceAmount(x, y) <= 0 || this.entityAt(x, y)) return false;
    if (this.world.resourceCode(x, y) === OIL_CODE) {
      this.events.push('原油无法手动采集，需要抽油机');
      return false;
    }
    this.manual = { x, y, progress: 0, done: 0 };
    return true;
  }

  /** Launch a completed rocket. */
  launchRocket(silo: RocketSilo): boolean {
    const payload = silo.satellite;
    if (!silo.launch(this)) {
      if (silo.ready && silo.satellite && !silo.canReturnPacks) this.events.push('发射井里的太空研究包还没取走，放不下新的');
      return false;
    }
    this.launches++;
    const n = this.launches === 1 ? '🚀 火箭发射成功！' : `🚀 第 ${this.launches} 枚火箭发射成功！`;
    this.events.push(payload ? `${n}卫星带回了 1000 个太空研究包` : n);
    if (this.launches === 1) this.victory = true;
    return true;
  }

  // ------------------------------------------------------------ robots

  /** Move parked robots of one kind from a roboport into the backpack (as many as fit). */
  takeRobots(r: Roboport, kind: 'logistic' | 'construction'): number {
    const item = kind === 'logistic' ? 'logistic-robot' : 'construction-robot';
    const n = Math.min(r[kind], this.player.space(item));
    if (n <= 0) return 0;
    r[kind] -= n;
    this.player.add(item, n);
    return n;
  }

  /** Set (or with `count` ≤ 0, remove) a requester chest request for `item`. */
  setRequest(c: LogisticChest, item: string, count: number) {
    if (!ITEMS[item]) return;
    const i = c.requests.findIndex((r) => r.item === item);
    const n = Math.min(Math.round(count), c.inv.slots * (ITEMS[item].stack ?? 50));
    if (n <= 0) {
      if (i >= 0) c.requests.splice(i, 1);
    } else if (i >= 0) c.requests[i].count = n;
    else if (c.requests.length < ROBOPORT.maxRequests) c.requests.push({ item, count: n });
  }

  // ------------------------------------------------------------ modules

  /** Move one module from the backpack into a machine's free module slot. */
  insertModule(e: Entity, item: string): string | null {
    if (!MODULES[item]) return '不是模块';
    if (e.modules.length >= e.moduleSlots) return e.moduleSlots ? '模块槽已满' : `${ENTITIES[e.type].name}没有模块槽`;
    if (this.player.count(item) < 1) return `背包里没有${ITEMS[item].name}`;
    if (e instanceof Beacon && MODULES[item].prod > 0) return '插件塔不能装产能模块';
    this.player.remove(item, 1);
    e.setModules([...e.modules, item]);
    if (e instanceof Beacon) this.beaconsChanged();
    return null;
  }

  /** Take the module in slot `i` back into the backpack. */
  removeModule(e: Entity, i: number): boolean {
    const m = e.modules[i];
    if (!m || !this.player.canAdd(m, 1)) return false;
    this.player.add(m, 1);
    e.setModules(e.modules.filter((_, k) => k !== i));
    if (e instanceof Beacon) this.beaconsChanged();
    return true;
  }

  // ------------------------------------------------------------ simulation

  update() {
    this.tick++;
    if (this.power.dirty) this.power.rebuild(this.entities.values());
    this.circuit.update();
    for (const e of this.entities.values()) e.update(this);
    this.power.tick(this.daylight());
    this.trains.update();
    this.stats.tick();
    if ((this.ghosts.length || this.upgrades.size) && this.tick % BALANCE.ghostBuildTicks === 0) this.runDrone();
    // Robot work is not a player gesture: keep it out of any open undo step.
    const rec = this.recording;
    this.recording = null;
    this.logistics.tick();
    this.recording = rec;
    this.updateCrafting();
    this.updateManualMining();
  }

  private updateCrafting() {
    const job = this.craftQueue[0];
    if (!job) return;
    if (job.ticks > 0 && --job.ticks > 0) return;
    // Keep finished output in the queue until the backpack has room, instead of destroying it.
    if (!this.player.canAddAll(job.give)) {
      if (!job.waiting) this.events.push('背包已满，手工制造已暂停');
      job.waiting = true;
      return;
    }
    this.craftQueue.shift();
    this.giveToPlayer(job.give);
    const r = RECIPES[job.recipe];
    for (const [id, n] of Object.entries(r.in)) this.recordConsumed(id, n);
    for (const [id, n] of Object.entries(r.out)) this.recordProduced(id, n);
  }

  private updateManualMining() {
    const m = this.manual;
    if (!m) return;
    const obstacle = this.world.obstacle(m.x, m.y);
    if (obstacle !== null) {
      m.progress += 1 / (TPS * (obstacle === Terrain.Tree ? OBSTACLE_SECONDS.tree : OBSTACLE_SECONDS.rock));
      if (m.progress < 1) return;
      this.manual = null;
      if (!this.clearObstacle(m.x, m.y)) this.events.push('背包已满');
      return;
    }
    if (this.entityAt(m.x, m.y) || this.world.resourceAmount(m.x, m.y) <= 0) {
      this.manual = null;
      return;
    }
    m.progress += 1 / (TPS * BALANCE.manualMineSeconds);
    if (m.progress < 1) return;
    m.progress = 0;
    const item = this.world.resourceItem(m.x, m.y)!;
    if (!this.player.canAdd(item, 1)) {
      this.events.push('背包已满');
      this.manual = null;
      return;
    }
    this.world.mine(m.x, m.y);
    this.player.add(item, 1);
    this.recordProduced(item);
    m.done = (m.done ?? 0) + 1;
    if (m.done >= BALANCE.manualMineBatch) {
      this.manual = null;
      this.events.push(`采集完成：${ITEMS[item].name} ×${m.done}（再点一次继续采）`);
    }
  }
}
