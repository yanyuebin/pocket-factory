import {
  ACCUMULATOR,
  ASSEMBLER_SPECS,
  BALANCE,
  BEACON,
  BELT_TIERS,
  canMineCode,
  CIRCUIT,
  DX,
  DY,
  ENTITIES,
  FURNACE_SPECS,
  INSERTER_SPECS,
  ITEMS,
  LOGISTIC_ROLE,
  MODULE_SLOTS,
  MODULES,
  NUCLEAR,
  productivityAllowed,
  RADAR,
  RECIPES,
  ROBOPORT,
  ROCKET_PART,
  SATELLITE_PACKS,
  SCIENCE_PACKS,
  SMELT_BY_INPUT,
  STEAM,
  TECHS,
  TPS,
  UNDERGROUND_TIER,
} from './data';
import type { Dir, EntityType, InserterSpec, LogisticRole, ModuleEffect, Recipe, Tech } from './data';
import type { CircuitCond } from './circuit';
import { Inventory } from './inventory';
import type { PowerNet } from './power';
import type { World } from './world';

/** The subset of Game that entities need. Keeps entities free of a circular import. */
export interface Sim {
  world: World;
  entityAt(x: number, y: number): Entity | undefined;
  entityById(id: number): Entity | undefined;
  /** Incremented whenever entities are added, removed or rotated (for cached neighbour lookups). */
  topology: number;
  tick: number;
  recordProduced(item: string, n?: number): void;
  recordConsumed(item: string, n?: number): void;
  isUnlocked(recipe: string): boolean;
  currentTech(): Tech | null;
  isResearched(tech: string): boolean;
  addResearchUnit(tech: string): void;
  miningBonus(): number;
  /** Extra output fraction for drills from research. */
  miningProductivity(): number;
  /** Launch a finished rocket (used by silos set to auto-launch). */
  launchRocket(silo: RocketSilo): boolean;
  /** Summed beacon effects (already scaled by effectivity) reaching an entity. */
  beaconEffect(e: Entity): { speed: number; energy: number };
  /** Changes whenever beacon effects might have changed (layout, beacon modules or beacon power). */
  readonly beaconStamp: number;
  beaconsChanged(): void;
  /** Keep the chunks around a powered radar charted. */
  radarNearby(radar: Entity): void;
  /** A radar finished scanning one distant chunk. */
  radarScan(radar: Entity): void;
  /** Train car stopped at a station on this tile (inserters load/unload it through the rail). */
  trainCarAt(x: number, y: number): ItemPort | null;
}

/** Anything inserters can put items into / take items from. */
export interface ItemPort {
  canAccept(item: string): boolean;
  insert(item: string): boolean;
  takeOutput(filter: (item: string) => boolean): string | null;
}

export type Status =
  | 'working'
  | 'idle'
  | 'no-fuel'
  | 'no-power'
  | 'disconnected'
  | 'blocked'
  | 'depleted'
  | 'no-recipe'
  | 'no-research'
  | 'no-input'
  | 'rocket-ready'
  | 'no-water'
  | 'disabled'
  | 'cold';

export const STATUS_TEXT: Record<Status, string> = {
  working: '工作中',
  idle: '空闲',
  'no-fuel': '缺少燃料',
  'no-power': '电力不足',
  disconnected: '未接入电网',
  blocked: '输出堵塞',
  depleted: '矿已采完',
  'no-recipe': '未选择配方',
  'no-research': '未选择研究',
  'no-input': '缺少原料',
  'rocket-ready': '火箭已就绪',
  'no-water': '没有水',
  disabled: '被电路关闭',
  cold: '温度不足 500°C',
};

export interface Slot {
  item: string | null;
  count: number;
}

const stackOf = (id: string) => ITEMS[id]?.stack ?? 50;
const addTo = (bag: Record<string, number>, id: string | null, n: number) => {
  if (id && n > 0) bag[id] = (bag[id] ?? 0) + n;
};

export abstract class Entity {
  abstract readonly type: EntityType;
  status: Status = 'idle';
  /** Electric network (assigned by PowerSystem; not serialized). */
  net: PowerNet | null = null;
  /** Owning simulation (assigned when added to a game; not serialized). */
  sim: Sim | null = null;
  /** Inserted module items (length ≤ moduleSlots). */
  modules: string[] = [];
  /** Accumulated productivity bonus; a whole unit becomes one extra craft. */
  bonus = 0;
  /** Enable condition used when the entity is wired into a circuit network. */
  cond: CircuitCond | null = null;
  /** Set by the circuit system each tick: wired, has a condition, and the condition is false. */
  circuitOff = false;
  private fx: [ModuleEffect | null, ModuleEffect | null] = [null, null];
  private fxStamp = -1;

  constructor(
    public id: number,
    public x: number,
    public y: number,
    public dir: Dir,
  ) {}

  get size(): number {
    return ENTITIES[this.type].size;
  }

  get moduleSlots(): number {
    return MODULE_SLOTS[this.type] ?? 0;
  }

  setModules(list: string[]) {
    this.modules = list.filter((m) => MODULES[m]).slice(0, this.moduleSlots);
    this.fx = [null, null];
  }

  /**
   * Combined module + beacon effects as multipliers (speed, energy) and extra output (prod).
   * With `allowProd` false, productivity modules are ignored entirely (recipe not eligible).
   */
  effects(allowProd = true): ModuleEffect {
    const stamp = this.sim ? this.sim.beaconStamp : -1;
    if (stamp !== this.fxStamp) {
      this.fx = [null, null];
      this.fxStamp = stamp;
    }
    const k = allowProd ? 1 : 0;
    const hit = this.fx[k];
    if (hit) return hit;
    let speed = 0;
    let energy = 0;
    let prod = 0;
    for (const m of this.modules) {
      const e = MODULES[m];
      if (!e || (!allowProd && e.prod > 0)) continue;
      speed += e.speed;
      energy += e.energy;
      prod += e.prod;
    }
    if (this.sim && this.moduleSlots && !(this instanceof Beacon)) {
      const b = this.sim.beaconEffect(this);
      speed += b.speed;
      energy += b.energy;
    }
    // Like Factorio: speed and energy can't drop below 20%.
    return (this.fx[k] = { speed: Math.max(0.2, 1 + speed), energy: Math.max(0.2, 1 + energy), prod });
  }

  /** Add productivity progress; returns how many bonus crafts are now due (and keeps the remainder). */
  protected addBonus(prod: number): number {
    if (prod <= 0) return 0;
    this.bonus += prod;
    // Small epsilon so e.g. 0.4 × 5 doesn't fall short of 2 through float drift.
    const n = Math.floor(this.bonus + 1e-9);
    this.bonus = Math.max(0, this.bonus - n);
    return n;
  }

  update(_sim: Sim): void {}
  /** Can one `item` be inserted? `from` is the inserting entity (used to pick a belt lane). */
  canAccept(_item: string, _from?: Entity): boolean {
    return false;
  }
  insert(_item: string, _from?: Entity): boolean {
    return false;
  }
  /** Remove and return one output item matching the filter. */
  takeOutput(_filter: (item: string) => boolean): string | null {
    return null;
  }
  /** Everything the entity holds (returned to the player when removed). */
  contents(): Record<string, number> {
    return {};
  }
  /** Report the signals this entity puts on its circuit network (items it holds). */
  circuitSignals(_add: (item: string, n: number) => void): void {}
  serialize(): Record<string, unknown> {
    const d: Record<string, unknown> = { id: this.id, type: this.type, x: this.x, y: this.y, dir: this.dir };
    if (this.modules.length) d.modules = this.modules;
    if (this.bonus) d.bonus = this.bonus;
    if (this.cond) d.cond = this.cond;
    return d;
  }
  load(_data: Record<string, any>): void {}

  /** Draw electric power for this tick. Returns satisfaction (0..1) and sets a status when unpowered. */
  protected drawPower(watts: number): number {
    if (!this.net) {
      this.status = 'disconnected';
      return 0;
    }
    const s = this.net.request(watts);
    if (s <= 0) this.status = 'no-power';
    return s;
  }
}

// ---------------------------------------------------------------- Burner

export class Burner {
  item: string | null = null;
  count = 0;
  energy = 0;

  canAccept(item: string): boolean {
    const def = ITEMS[item];
    return !!def?.fuel && (this.item === null || this.item === item) && this.count < def.stack;
  }

  add(item: string): boolean {
    if (!this.canAccept(item)) return false;
    this.item = item;
    this.count++;
    return true;
  }

  hasFuel(): boolean {
    return this.energy > 0 || this.count > 0;
  }

  /** Consume one tick of energy at the given power (W). Returns false when out of fuel. */
  burn(power: number, sim?: Sim | null): boolean {
    const need = power / TPS;
    if (this.energy < need && this.count > 0 && this.item) {
      const item = this.item;
      this.energy += ITEMS[item].fuel!;
      if (--this.count === 0) this.item = null;
      sim?.recordConsumed(item, 1);
    }
    if (this.energy <= 0) return false;
    this.energy = Math.max(0, this.energy - need);
    return true;
  }

  serialize() {
    return { item: this.item, count: this.count, energy: this.energy };
  }
  load(d: { item: string | null; count: number; energy: number } | undefined) {
    if (!d) return;
    this.item = d.item;
    this.count = d.count;
    this.energy = d.energy;
  }
}

// ---------------------------------------------------------------- Belts (two lanes)

export type Lane = 0 | 1; // 0 = left, 1 = right (relative to the belt direction)

export interface BeltItem {
  item: string;
  pos: number; // 0 = entry edge, 1 = exit edge
  lane: Lane;
  /** Tick the item last moved (so an item handed to the next belt isn't moved twice in one tick). */
  t?: number;
}

const leftOf = (d: number) => (d + 3) % 4;
const rightOf = (d: number) => (d + 1) % 4;

/** Lane an item lands on when dropped onto a belt facing `beltDir` while moving in `dropDir` (far lane). */
export function dropLane(beltDir: number, dropDir: number): Lane {
  return dropDir === leftOf(beltDir) ? 0 : 1;
}

/** Scratch list reused by LaneTrack.advance (consumed immediately by the caller). */
const READY: BeltItem[] = [];

/** Shared lane-based item track used by belts and underground entrances. */
abstract class LaneTrack extends Entity {
  /** Sorted by ascending pos. */
  items: BeltItem[] = [];

  /** Belt tier key in BELT_TIERS ('belt' | 'fast-belt' | 'express-belt'). */
  abstract get tier(): string;

  /** Tiles per tick. */
  get speed(): number {
    return BELT_TIERS[this.tier].speed / TPS;
  }

  gapAt(pos: number, lane: Lane): boolean {
    const s = BALANCE.beltSpacing - 1e-6;
    return this.items.every((it) => it.lane !== lane || Math.abs(it.pos - pos) >= s);
  }

  insertAt(item: string, pos: number, lane: Lane, t?: number) {
    this.items.push({ item, pos, lane, t });
    this.items.sort((a, b) => a.pos - b.pos);
  }

  /**
   * Advance items toward `end`. The front item of each lane may overshoot `end` by up to one
   * tick of movement (kept when handed on, clamped back if the hand-off fails).
   * Returns the front-most item per lane that reached the end.
   */
  protected advance(end: number, tick: number): BeltItem[] {
    const items = this.items;
    const speed = this.speed;
    let limit0 = end + speed;
    let limit1 = end + speed;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      const limit = it.lane === 0 ? limit0 : limit1;
      if (it.t !== tick) {
        it.pos = Math.max(it.pos, Math.min(it.pos + speed, limit));
        it.t = tick;
      }
      const next = Math.min(it.pos, end) - BALANCE.beltSpacing;
      if (it.lane === 0) limit0 = next;
      else limit1 = next;
    }
    READY.length = 0;
    let seen0 = false;
    let seen1 = false;
    for (let i = items.length - 1; i >= 0 && !(seen0 && seen1); i--) {
      const it = items[i];
      if (it.lane === 0 ? seen0 : seen1) continue;
      if (it.lane === 0) seen0 = true;
      else seen1 = true;
      if (it.pos >= end) READY.push(it);
    }
    return READY;
  }

  /** Try to hand ready items to `target`; failed ones wait at the end of the track. */
  protected handOff(sim: Sim, ready: BeltItem[], target: Entity | undefined, end: number) {
    for (let i = 0; i < ready.length; i++) {
      const it = ready[i];
      if (feed(sim, target, it.item, it.lane, this.dir, it.pos - end)) this.removeItem(it);
      else it.pos = end;
    }
  }

  protected removeItem(it: BeltItem) {
    const i = this.items.indexOf(it);
    if (i >= 0) this.items.splice(i, 1);
  }

  override contents() {
    const bag: Record<string, number> = {};
    for (const it of this.items) addTo(bag, it.item, 1);
    return bag;
  }

  override serialize() {
    return { ...super.serialize(), items: this.items.map((i) => [i.item, i.pos, i.lane]) };
  }
  override load(d: Record<string, any>) {
    this.items = ((d.items ?? []) as [string, number, Lane?][]).map(([item, pos, lane]) => ({ item, pos, lane: lane ?? 1 }));
  }
}

/** Does `e` push items into the tile (x, y) when facing `dir`? */
function feedsFrom(e: Entity | undefined, dir: number): boolean {
  if (!e || e.dir !== dir) return false;
  if (e instanceof Belt || e instanceof Splitter) return true;
  return e instanceof Underground && e.mode === 'out';
}

/**
 * Move an item that is leaving tile (sx, sy) in direction `moveDir` into `target`.
 * Handles straight joins, curves (lanes preserved) and side-loading (onto the near lane).
 * `overshoot` is how far past the source's end the item already travelled this tick.
 */
export function feed(sim: Sim, target: Entity | undefined, item: string, lane: Lane, moveDir: number, overshoot = 0): boolean {
  if (!target) return false;
  const p = Math.max(0, overshoot);
  if (target instanceof Belt) {
    if (target.dir === (moveDir + 2) % 4) return false;
    if (target.dir === moveDir || target.curveFrom(sim) === (moveDir + 2) % 4) {
      if (!target.gapAt(p, lane)) return false;
      target.insertAt(item, p, lane, sim.tick);
      return true;
    }
    const near: Lane = moveDir === rightOf(target.dir) ? 0 : 1;
    if (!target.gapAt(0.5, near)) return false;
    target.insertAt(item, 0.5, near, sim.tick);
    return true;
  }
  if (target instanceof Underground) {
    if (target.mode !== 'in' || target.dir !== moveDir || !target.gapAt(p, lane)) return false;
    target.insertAt(item, p, lane, sim.tick);
    return true;
  }
  if (target instanceof Splitter) return target.accept(item, lane);
  return false;
}

export class Belt extends LaneTrack {
  readonly type: EntityType = 'belt';
  get tier(): string {
    return this.type;
  }
  /** Side the belt curves in from (set each update; used for rendering). */
  curve: number | null = null;
  private curveVersion = -1;
  private curveCache: number | null = null;

  /** If this belt is a curve, the side direction its input comes from; otherwise null. */
  curveFrom(sim: Sim): number | null {
    if (this.curveVersion === sim.topology) return this.curveCache;
    this.curveVersion = sim.topology;
    this.curveCache = this.computeCurve(sim);
    return this.curveCache;
  }

  private computeCurve(sim: Sim): number | null {
    const back = (this.dir + 2) % 4;
    if (feedsFrom(sim.entityAt(this.x + DX[back], this.y + DY[back]), this.dir)) return null;
    const l = leftOf(this.dir);
    const r = rightOf(this.dir);
    const fromLeft = feedsFrom(sim.entityAt(this.x + DX[l], this.y + DY[l]), r);
    const fromRight = feedsFrom(sim.entityAt(this.x + DX[r], this.y + DY[r]), l);
    if (fromLeft === fromRight) return null;
    return fromLeft ? l : r;
  }

  private findInsertPos(lane: Lane): number | null {
    for (const p of [0.5, 0.25, 0.75, 0]) if (this.gapAt(p, lane)) return p;
    return null;
  }

  private laneFrom(from?: Entity): Lane {
    return from ? dropLane(this.dir, from.dir) : 1;
  }

  override canAccept(_item: string, from?: Entity): boolean {
    return this.findInsertPos(this.laneFrom(from)) !== null;
  }

  override insert(item: string, from?: Entity): boolean {
    const lane = this.laneFrom(from);
    const p = this.findInsertPos(lane);
    if (p === null) return false;
    this.insertAt(item, p, lane);
    return true;
  }

  override takeOutput(filter: (item: string) => boolean): string | null {
    for (let i = this.items.length - 1; i >= 0; i--) {
      if (filter(this.items[i].item)) return this.items.splice(i, 1)[0].item;
    }
    return null;
  }

  override update(sim: Sim) {
    this.curve = this.curveFrom(sim);
    if (this.circuitOff) {
      this.status = 'disabled';
      return;
    }
    if (this.items.length === 0) {
      this.status = 'idle';
      return;
    }
    const next = sim.entityAt(this.x + DX[this.dir], this.y + DY[this.dir]);
    this.handOff(sim, this.advance(1, sim.tick), next, 1);
    this.status = 'working';
  }

  override circuitSignals(add: (item: string, n: number) => void) {
    for (const it of this.items) add(it.item, 1);
  }
}

// ---------------------------------------------------------------- Splitter

/** 1x1 distributor: sends items round-robin to front / left / right; with a filter, the filtered item goes front only. */
export class Splitter extends Entity {
  readonly type = 'splitter';
  buffer: { item: string; lane: Lane }[] = [];
  next = 0;
  filter: string | null = null;

  accept(item: string, lane: Lane): boolean {
    if (this.buffer.length >= BALANCE.splitterBuffer) return false;
    this.buffer.push({ item, lane });
    return true;
  }

  override canAccept(): boolean {
    return this.buffer.length < BALANCE.splitterBuffer;
  }

  override insert(item: string, from?: Entity): boolean {
    return this.accept(item, from ? dropLane(this.dir, from.dir) : 1);
  }

  /** Output directions for an item, in round-robin order. */
  outputs(item: string): number[] {
    const front = this.dir;
    const sides = [leftOf(this.dir), rightOf(this.dir)];
    if (this.filter) return item === this.filter ? [front] : sides;
    return [front, ...sides];
  }

  override update(sim: Sim) {
    const head = this.buffer[0];
    if (!head) {
      this.status = 'idle';
      return;
    }
    const dirs = this.outputs(head.item);
    for (let k = 0; k < dirs.length; k++) {
      const i = (this.next + k) % dirs.length;
      const d = dirs[i];
      if (feed(sim, sim.entityAt(this.x + DX[d], this.y + DY[d]), head.item, head.lane, d)) {
        this.buffer.shift();
        this.next = (i + 1) % dirs.length;
        this.status = 'working';
        return;
      }
    }
    this.status = 'blocked';
  }

  override contents() {
    const bag: Record<string, number> = {};
    for (const b of this.buffer) addTo(bag, b.item, 1);
    return bag;
  }
  override serialize() {
    return { ...super.serialize(), buffer: this.buffer, next: this.next, filter: this.filter };
  }
  override load(d: Record<string, any>) {
    this.buffer = d.buffer ?? [];
    this.next = d.next ?? 0;
    this.filter = d.filter ?? null;
  }
}

// ---------------------------------------------------------------- Underground belt

/**
 * Underground belt half. The entrance ('in') carries items over the whole span
 * (pos 0 .. distance+1) and hands them to whatever is in front of its paired exit.
 */
export class Underground extends LaneTrack {
  readonly type: EntityType = 'underground';
  mode: 'in' | 'out' = 'in';
  partner: number | null = null;

  get tier(): string {
    return UNDERGROUND_TIER[this.type];
  }

  /** Max distance from entrance to exit. */
  get range(): number {
    return BELT_TIERS[this.tier].range;
  }

  partnerEntity(sim: Sim | null): Underground | null {
    if (this.partner === null || !sim) return null;
    const p = sim.entityById(this.partner);
    return p instanceof Underground ? p : null;
  }

  /** Track length in tiles from the entrance's back edge to the exit's front edge. */
  span(sim: Sim | null): number {
    const p = this.partnerEntity(sim);
    if (!p) return 1;
    return Math.abs(p.x - this.x) + Math.abs(p.y - this.y) + 1;
  }

  /** Entrances accept items from inserters/drills on their visible (above-ground) half. */
  private findInsertPos(lane: Lane): number | null {
    if (this.mode !== 'in') return null;
    for (const p of [0.25, 0, 0.5]) if (this.gapAt(p, lane)) return p;
    return null;
  }

  override canAccept(_item: string, from?: Entity): boolean {
    return this.findInsertPos(from ? dropLane(this.dir, from.dir) : 1) !== null;
  }

  override insert(item: string, from?: Entity): boolean {
    const lane = from ? dropLane(this.dir, from.dir) : 1;
    const p = this.findInsertPos(lane);
    if (p === null) return false;
    this.insertAt(item, p, lane);
    return true;
  }

  override update(sim: Sim) {
    if (this.mode === 'out') {
      this.status = this.partnerEntity(sim) ? 'working' : 'idle';
      return;
    }
    const exit = this.partnerEntity(sim);
    if (this.items.length === 0) {
      this.status = 'idle';
      return;
    }
    const end = this.span(sim);
    const ready = this.advance(end, sim.tick);
    if (!exit) {
      for (const it of ready) it.pos = end;
      this.status = 'blocked';
      return;
    }
    const target = sim.entityAt(exit.x + DX[this.dir], exit.y + DY[this.dir]);
    this.handOff(sim, ready, target, end);
    this.status = 'working';
  }

  override serialize() {
    return { ...super.serialize(), mode: this.mode, partner: this.partner };
  }
  override load(d: Record<string, any>) {
    super.load(d);
    this.mode = d.mode === 'out' ? 'out' : 'in';
    this.partner = d.partner ?? null;
  }
}

export class FastBelt extends Belt {
  override readonly type: EntityType = 'fast-belt';
}
export class ExpressBelt extends Belt {
  override readonly type: EntityType = 'express-belt';
}
export class FastUnderground extends Underground {
  override readonly type: EntityType = 'fast-underground';
}
export class ExpressUnderground extends Underground {
  override readonly type: EntityType = 'express-underground';
}

// ---------------------------------------------------------------- Inserters

export class Inserter extends Entity {
  readonly type: EntityType = 'inserter';
  held: string | null = null;
  heldCount = 0;
  /** Item whitelist for filter inserters. */
  filter: string | null = null;
  /** 0 = waiting at pickup, 1 = swinging to drop with item, 2 = returning. */
  phase = 0;
  timer = 0;

  get spec(): InserterSpec {
    return INSERTER_SPECS[this.type];
  }

  get swingTicks(): number {
    return this.spec.swing;
  }

  get power(): number {
    return this.spec.power;
  }

  /** Pickup and drop tiles. */
  pickupTile(): [number, number] {
    const r = this.spec.reach;
    return [this.x - DX[this.dir] * r, this.y - DY[this.dir] * r];
  }
  dropTile(): [number, number] {
    const r = this.spec.reach;
    return [this.x + DX[this.dir] * r, this.y + DY[this.dir] * r];
  }

  /** Arm position: 0 = over pickup tile, 1 = over drop tile. */
  armProgress(): number {
    const t = Math.max(0, this.timer) / this.swingTicks;
    if (this.phase === 1) return 1 - t;
    if (this.phase === 2) return t;
    return 0;
  }

  /** Movement speed this tick (1 = full). Unpowered basic inserters always run at full speed. */
  private speed(): number {
    return this.power ? this.drawPower(this.power) : 1;
  }

  private wants(item: string): boolean {
    return !this.spec.filter || item === this.filter;
  }

  override update(sim: Sim) {
    const [fx, fy] = this.dropTile();
    if (this.phase === 0) {
      if (this.power && (!this.net || this.net.satisfaction <= 0)) {
        this.status = this.net ? 'no-power' : 'disconnected';
        return;
      }
      if (this.spec.filter && !this.filter) {
        this.status = 'no-recipe';
        return;
      }
      if (this.circuitOff) {
        this.status = 'disabled';
        return;
      }
      const [px, py] = this.pickupTile();
      const src = sim.entityAt(px, py);
      const dst = sim.entityAt(fx, fy);
      if (!src || !dst || src === dst || src === this || dst === this) {
        this.status = 'idle';
        return;
      }
      const item = src.takeOutput((i) => this.wants(i) && dst.canAccept(i, this));
      if (!item) {
        this.status = 'idle';
        return;
      }
      this.held = item;
      this.heldCount = 1;
      // Stack inserters grab more of the same item in one swing.
      while (this.heldCount < this.spec.stack && src.takeOutput((i) => i === item)) this.heldCount++;
      this.phase = 1;
      this.timer = this.swingTicks;
      this.status = 'working';
    } else if (this.phase === 1) {
      if (this.timer > 0) {
        const s = this.speed();
        if (s > 0) {
          this.timer -= s;
          this.status = 'working';
        }
        return;
      }
      const dst = sim.entityAt(fx, fy);
      while (dst && this.held && this.heldCount > 0 && dst.insert(this.held, this)) this.heldCount--;
      if (this.heldCount <= 0) {
        this.held = null;
        this.heldCount = 0;
        this.phase = 2;
        this.timer = this.swingTicks;
        this.status = 'working';
      } else {
        this.status = 'blocked';
      }
    } else {
      const s = this.speed();
      if (s > 0) this.timer -= s;
      if (this.timer <= 0) this.phase = 0;
    }
  }

  override contents() {
    const bag: Record<string, number> = {};
    addTo(bag, this.held, this.heldCount || 1);
    return bag;
  }
  override serialize() {
    return { ...super.serialize(), held: this.held, heldCount: this.heldCount, filter: this.filter, phase: this.phase, timer: this.timer };
  }
  override load(d: Record<string, any>) {
    this.held = d.held ?? null;
    this.heldCount = d.heldCount ?? (this.held ? 1 : 0);
    this.filter = d.filter ?? null;
    this.phase = d.phase ?? 0;
    this.timer = d.timer ?? 0;
  }
}

export class FastInserter extends Inserter {
  override readonly type: EntityType = 'fast-inserter';
}
export class LongInserter extends Inserter {
  override readonly type: EntityType = 'long-inserter';
}
export class FilterInserter extends Inserter {
  override readonly type: EntityType = 'filter-inserter';
}
export class StackInserter extends Inserter {
  override readonly type: EntityType = 'stack-inserter';
}

// ---------------------------------------------------------------- Chests

export class Chest extends Entity {
  readonly type: EntityType = 'chest';
  inv = new Inventory(BALANCE.chestSlots);
  /** Max slots that may be filled by inserters/drills/the player (null = no limit). */
  limit: number | null = null;

  override canAccept(item: string) {
    if (this.limit === null) return this.inv.canAdd(item, 1);
    const stack = ITEMS[item]?.stack ?? 50;
    const cur = this.inv.count(item);
    const extra = Math.ceil((cur + 1) / stack) - Math.ceil(cur / stack);
    return this.inv.usedSlots() + extra <= Math.min(this.limit, this.inv.slots);
  }
  override insert(item: string) {
    return this.canAccept(item) && this.inv.add(item, 1) === 1;
  }
  override takeOutput(filter: (item: string) => boolean) {
    for (const [id] of this.inv.items) {
      if (filter(id)) {
        this.inv.remove(id, 1);
        return id;
      }
    }
    return null;
  }
  override update() {
    this.status = this.inv.isEmpty() ? 'idle' : 'working';
  }
  override circuitSignals(add: (item: string, n: number) => void) {
    for (const [id, n] of this.inv.items) add(id, n);
  }
  override contents() {
    return this.inv.toJSON();
  }
  override serialize() {
    return { ...super.serialize(), inv: this.inv.toJSON(), limit: this.limit };
  }
  override load(d: Record<string, any>) {
    this.inv.load(d.inv);
    this.limit = typeof d.limit === 'number' ? d.limit : null;
  }
}

export class SteelChest extends Chest {
  override readonly type: EntityType = 'steel-chest';
  override inv = new Inventory(BALANCE.steelChestSlots);
}

export interface LogisticRequest {
  item: string;
  count: number;
}

/** Chests that are part of a robot logistic network. Behaviour depends on the type (see LOGISTIC_ROLE). */
export class LogisticChest extends Chest {
  override readonly type: EntityType = 'passive-provider-chest';
  override inv = new Inventory(BALANCE.steelChestSlots);
  /** Requester chests: items to keep stocked. */
  requests: LogisticRequest[] = [];

  get role(): LogisticRole {
    return LOGISTIC_ROLE[this.type]!;
  }

  override serialize() {
    return this.requests.length ? { ...super.serialize(), requests: this.requests } : super.serialize();
  }
  override load(d: Record<string, any>) {
    super.load(d);
    this.requests = Array.isArray(d.requests)
      ? (d.requests as LogisticRequest[]).filter((r) => ITEMS[r.item] && r.count > 0).slice(0, ROBOPORT.maxRequests)
      : [];
  }
}
export class PassiveProviderChest extends LogisticChest {
  override readonly type: EntityType = 'passive-provider-chest';
}
export class ActiveProviderChest extends LogisticChest {
  override readonly type: EntityType = 'active-provider-chest';
}
export class StorageChest extends LogisticChest {
  override readonly type: EntityType = 'storage-chest';
}
export class RequesterChest extends LogisticChest {
  override readonly type: EntityType = 'requester-chest';
}

/** Hub of a robot network: stores and charges robots. */
export class Roboport extends Entity {
  readonly type = 'roboport';
  /** Robots parked here. */
  logistic = 0;
  construction = 0;
  /** Robots currently flying from here (set by the logistic system; drives charging power). */
  flying = 0;
  powered = false;

  override update() {
    const s = this.drawPower(ROBOPORT.power + this.flying * ROBOPORT.robotPower);
    this.powered = s > 0;
    if (s > 0) this.status = this.logistic + this.construction + this.flying > 0 ? 'working' : 'idle';
  }

  override canAccept(item: string) {
    if (item === 'logistic-robot') return this.logistic < ROBOPORT.robotSlots;
    if (item === 'construction-robot') return this.construction < ROBOPORT.robotSlots;
    return false;
  }
  override insert(item: string) {
    if (!this.canAccept(item)) return false;
    if (item === 'logistic-robot') this.logistic++;
    else this.construction++;
    return true;
  }
  override contents() {
    const bag: Record<string, number> = {};
    addTo(bag, 'logistic-robot', this.logistic);
    addTo(bag, 'construction-robot', this.construction);
    return bag;
  }
  override serialize() {
    return { ...super.serialize(), logistic: this.logistic, construction: this.construction };
  }
  override load(d: Record<string, any>) {
    this.logistic = d.logistic ?? 0;
    this.construction = d.construction ?? 0;
  }
}

// ---------------------------------------------------------------- Mining drills

export abstract class MiningDrill extends Entity {
  progress = 0;
  out: string | null = null;
  /** Extra copies of `out` still to deliver (from productivity). */
  extra = 0;
  protected cursor = 0;

  /** Items per second at full power. */
  abstract get speed(): number;
  /** Energy available this tick as a fraction (0..1); sets status when 0. */
  protected abstract energy(): number;

  get area(): number {
    return ENTITIES[this.type].miningArea ?? this.size;
  }

  /** Top-left tile of the mining area. */
  areaOrigin(): [number, number] {
    const off = (this.area - this.size) / 2;
    return [this.x - off, this.y - off];
  }

  /** Tile that receives mined items (in front of the drill). */
  outputTile(): [number, number] {
    const s = this.size;
    const a = Math.floor((s - 1) / 2);
    const b = s - 1 - a;
    switch (this.dir) {
      case 0:
        return [this.x + a, this.y - 1];
      case 1:
        return [this.x + s, this.y + a];
      case 2:
        return [this.x + b, this.y + s];
      default:
        return [this.x - 1, this.y + b];
    }
  }

  private findTile(sim: Sim): [number, number] | null {
    const n = this.area * this.area;
    const [ox, oy] = this.areaOrigin();
    const mines = ENTITIES[this.type].mines ?? 'ore';
    for (let k = 0; k < n; k++) {
      const i = (this.cursor + k) % n;
      const tx = ox + (i % this.area);
      const ty = oy + Math.floor(i / this.area);
      if (sim.world.resourceAmount(tx, ty) > 0 && canMineCode(mines, sim.world.resourceCode(tx, ty))) {
        this.cursor = i;
        return [tx, ty];
      }
    }
    return null;
  }

  /** Push the pending output into the tile in front: 'done', 'moved' (bonus copies still pending) or 'blocked'. */
  private tryOutput(sim: Sim): 'done' | 'moved' | 'blocked' {
    if (!this.out) return 'done';
    const [ox, oy] = this.outputTile();
    const target = sim.entityAt(ox, oy);
    if (!target || target === this || !target.insert(this.out, this)) return 'blocked';
    if (this.extra > 0) {
      this.extra--;
      return 'moved';
    }
    this.out = null;
    return 'done';
  }

  override update(sim: Sim) {
    const o = this.tryOutput(sim);
    if (o !== 'done') {
      this.status = o === 'blocked' ? 'blocked' : 'working';
      return;
    }
    const tile = this.findTile(sim);
    if (!tile) {
      this.status = 'depleted';
      return;
    }
    const e = this.energy();
    if (e <= 0) return;
    this.status = 'working';
    const fx = this.effects();
    this.progress += (this.speed * fx.speed * (1 + sim.miningBonus()) * e) / TPS;
    if (this.progress >= 1) {
      this.progress -= 1;
      const item = sim.world.mine(tile[0], tile[1]);
      this.cursor = (this.cursor + 1) % (this.area * this.area);
      if (item) {
        this.out = item;
        this.extra = this.addBonus(fx.prod + sim.miningProductivity());
        sim.recordProduced(item, 1 + this.extra);
        this.tryOutput(sim);
      }
    }
  }

  override contents() {
    const bag: Record<string, number> = {};
    addTo(bag, this.out, 1 + this.extra);
    return bag;
  }
  override serialize() {
    return { ...super.serialize(), progress: this.progress, out: this.out, extra: this.extra, cursor: this.cursor };
  }
  override load(d: Record<string, any>) {
    this.progress = d.progress ?? 0;
    this.out = d.out ?? null;
    this.extra = d.out ? (d.extra ?? 0) : 0;
    this.cursor = d.cursor ?? 0;
  }
}

export class BurnerDrill extends MiningDrill {
  readonly type = 'burner-drill';
  burner = new Burner();

  get speed() {
    return BALANCE.drillSpeed;
  }
  protected energy() {
    if (this.burner.burn(BALANCE.drillPower, this.sim)) return 1;
    this.status = 'no-fuel';
    return 0;
  }
  override canAccept(item: string) {
    return this.burner.canAccept(item);
  }
  override insert(item: string) {
    return this.burner.add(item);
  }
  override contents() {
    const bag = super.contents();
    addTo(bag, this.burner.item, this.burner.count);
    return bag;
  }
  override serialize() {
    return { ...super.serialize(), burner: this.burner.serialize() };
  }
  override load(d: Record<string, any>) {
    super.load(d);
    this.burner.load(d.burner);
  }
}

export class ElectricDrill extends MiningDrill {
  readonly type = 'electric-drill';

  get speed() {
    return BALANCE.electricDrillSpeed;
  }
  protected energy() {
    return this.drawPower(BALANCE.electricDrillPower * this.effects().energy);
  }
}

/** Extracts crude oil (as items) from oil wells under its 3x3 footprint. */
export class Pumpjack extends MiningDrill {
  readonly type = 'pumpjack';

  get speed() {
    return BALANCE.pumpjackSpeed;
  }
  protected energy() {
    return this.drawPower(BALANCE.pumpjackPower * this.effects().energy);
  }
}

// ---------------------------------------------------------------- Furnace

export class Furnace extends Entity {
  readonly type: EntityType = 'furnace';
  burner = new Burner();
  input: Slot = { item: null, count: 0 };
  output: Slot = { item: null, count: 0 };
  progress = 0;
  active: string | null = null; // recipe id in progress

  get spec() {
    return FURNACE_SPECS[this.type];
  }

  /** Electric furnaces have no fuel slot. */
  get usesFuel(): boolean {
    return !this.spec.electric;
  }

  private smeltable(item: string): boolean {
    const r = SMELT_BY_INPUT[item];
    return !!r && (this.sim ? this.sim.isUnlocked(r.id) : true);
  }

  override canAccept(item: string) {
    if (this.smeltable(item)) {
      return (this.input.item === null || this.input.item === item) && this.input.count < stackOf(item);
    }
    return this.usesFuel && this.burner.canAccept(item);
  }

  override insert(item: string) {
    if (!this.canAccept(item)) return false;
    if (this.smeltable(item)) {
      this.input.item = item;
      this.input.count++;
      return true;
    }
    return this.burner.add(item);
  }

  override takeOutput(filter: (item: string) => boolean) {
    const o = this.output;
    if (!o.item || o.count <= 0 || !filter(o.item)) return null;
    const item = o.item;
    if (--o.count === 0) o.item = null;
    return item;
  }

  override update(sim: Sim) {
    if (!this.active) {
      const r = this.input.item ? SMELT_BY_INPUT[this.input.item] : undefined;
      if (!r || this.input.count < r.in[this.input.item!]) {
        this.status = 'no-input';
        return;
      }
      const [outId, outN] = Object.entries(r.out)[0];
      if (this.output.item && (this.output.item !== outId || this.output.count + outN > stackOf(outId))) {
        this.status = 'blocked';
        return;
      }
      sim.recordConsumed(this.input.item!, r.in[this.input.item!]);
      this.input.count -= r.in[this.input.item!];
      if (this.input.count === 0) this.input.item = null;
      this.active = r.id;
      this.progress = 0;
    }
    let s = 1;
    const fx = this.effects(productivityAllowed(this.active));
    if (this.usesFuel) {
      if (!this.burner.burn(this.spec.power, sim)) {
        this.status = 'no-fuel';
        return;
      }
    } else {
      s = this.drawPower(this.spec.power * fx.energy);
      if (s <= 0) return;
    }
    this.status = 'working';
    const r = RECIPES[this.active];
    this.progress += (this.spec.speed * fx.speed * s) / (TPS * r.time);
    if (this.progress >= 1) {
      const [outId, outN] = Object.entries(r.out)[0];
      const n = outN * (1 + this.addBonus(fx.prod));
      this.output.item = outId;
      this.output.count += n;
      sim.recordProduced(outId, n);
      this.active = null;
      this.progress = 0;
    }
  }

  override contents() {
    const bag: Record<string, number> = {};
    addTo(bag, this.burner.item, this.burner.count);
    addTo(bag, this.input.item, this.input.count);
    addTo(bag, this.output.item, this.output.count);
    if (this.active) for (const [id, n] of Object.entries(RECIPES[this.active].in)) addTo(bag, id, n);
    return bag;
  }
  override serialize() {
    return {
      ...super.serialize(),
      burner: this.burner.serialize(),
      input: this.input,
      output: this.output,
      progress: this.progress,
      active: this.active,
    };
  }
  override load(d: Record<string, any>) {
    this.burner.load(d.burner);
    this.input = d.input ?? { item: null, count: 0 };
    this.output = d.output ?? { item: null, count: 0 };
    this.progress = d.progress ?? 0;
    this.active = d.active ?? null;
  }
}

// ---------------------------------------------------------------- Assemblers

export class Assembler extends Entity {
  readonly type: EntityType = 'assembler';
  recipe: string | null = null;
  inputs: Record<string, number> = {};
  output: Slot = { item: null, count: 0 };
  progress = 0;
  active = false;

  /** Recipe category this machine can run. */
  get category(): Recipe['category'] {
    return ASSEMBLER_SPECS[this.type].category;
  }
  get speed(): number {
    return ASSEMBLER_SPECS[this.type].speed;
  }
  get power(): number {
    return ASSEMBLER_SPECS[this.type].power;
  }

  /** Change recipe. Returns the items that were inside (to be refunded). */
  setRecipe(recipe: string | null): Record<string, number> {
    const refund = this.contents();
    this.recipe = recipe && RECIPES[recipe]?.category === this.category ? recipe : null;
    this.inputs = {};
    this.output = { item: null, count: 0 };
    this.progress = 0;
    this.active = false;
    return refund;
  }

  override canAccept(item: string) {
    const r = this.recipe ? RECIPES[this.recipe] : undefined;
    if (!r || !r.in[item]) return false;
    return (this.inputs[item] ?? 0) < Math.max(r.in[item] * 2, 2);
  }

  override insert(item: string) {
    if (!this.canAccept(item)) return false;
    this.inputs[item] = (this.inputs[item] ?? 0) + 1;
    return true;
  }

  override takeOutput(filter: (item: string) => boolean) {
    const o = this.output;
    if (!o.item || o.count <= 0 || !filter(o.item)) return null;
    const item = o.item;
    if (--o.count === 0) o.item = null;
    return item;
  }

  override update(sim: Sim) {
    if (!this.recipe) {
      this.status = 'no-recipe';
      return;
    }
    const r = RECIPES[this.recipe];
    const [outId, outN] = Object.entries(r.out)[0];
    if (!this.active) {
      const ready = Object.entries(r.in).every(([id, n]) => (this.inputs[id] ?? 0) >= n);
      if (!ready) {
        this.status = 'no-input';
        return;
      }
      if (this.output.count + outN > stackOf(outId)) {
        this.status = 'blocked';
        return;
      }
      for (const [id, n] of Object.entries(r.in)) {
        this.inputs[id] -= n;
        sim.recordConsumed(id, n);
      }
      this.active = true;
      this.progress = 0;
    }
    const fx = this.effects(productivityAllowed(this.recipe));
    const s = this.drawPower(this.power * fx.energy);
    if (s <= 0) return;
    this.status = 'working';
    this.progress += (this.speed * fx.speed * s) / (TPS * r.time);
    if (this.progress >= 1) {
      // Productivity bonus crafts may briefly exceed one stack in the output slot.
      const n = outN * (1 + this.addBonus(fx.prod));
      this.output.item = outId;
      this.output.count += n;
      sim.recordProduced(outId, n);
      this.active = false;
      this.progress = 0;
    }
  }

  override contents() {
    const bag: Record<string, number> = {};
    for (const [id, n] of Object.entries(this.inputs)) addTo(bag, id, n);
    addTo(bag, this.output.item, this.output.count);
    if (this.active && this.recipe) for (const [id, n] of Object.entries(RECIPES[this.recipe].in)) addTo(bag, id, n);
    return bag;
  }
  override serialize() {
    return {
      ...super.serialize(),
      recipe: this.recipe,
      inputs: this.inputs,
      output: this.output,
      progress: this.progress,
      active: this.active,
    };
  }
  override load(d: Record<string, any>) {
    this.recipe = d.recipe ?? null;
    this.inputs = d.inputs ?? {};
    this.output = d.output ?? { item: null, count: 0 };
    this.progress = d.progress ?? 0;
    this.active = d.active ?? false;
  }
}

export class Assembler2 extends Assembler {
  override readonly type: EntityType = 'assembler-2';
}

export class Assembler3 extends Assembler {
  override readonly type: EntityType = 'assembler-3';
}

export class SteelFurnace extends Furnace {
  override readonly type: EntityType = 'steel-furnace';
}

export class ElectricFurnace extends Furnace {
  override readonly type: EntityType = 'electric-furnace';
}

export class Refinery extends Assembler {
  override readonly type: EntityType = 'refinery';
}

export class ChemicalPlant extends Assembler {
  override readonly type: EntityType = 'chemical-plant';
}

export class Centrifuge extends Assembler {
  override readonly type: EntityType = 'centrifuge';
}

// ---------------------------------------------------------------- Rocket silo

/** Builds rocket parts from LDS + rocket fuel + RCU; launches once all parts are done. */
export class RocketSilo extends Entity {
  readonly type = 'rocket-silo';
  inputs: Record<string, number> = {};
  parts = 0;
  progress = 0;
  active = false;
  /** Remaining ticks of the launch animation. */
  launchTicks = 0;
  /** Payload loaded into the rocket. */
  satellite = false;
  /** Space science packs brought back by satellites (taken by inserters or the player). */
  output: Slot = { item: null, count: 0 };
  /** Launch automatically when the rocket is complete and a satellite is loaded. */
  autoLaunch = false;

  get ready(): boolean {
    return this.parts >= BALANCE.rocketParts;
  }

  /** Room in the output slot for the packs a satellite returns. */
  get canReturnPacks(): boolean {
    return this.output.count + SATELLITE_PACKS <= stackOf('white-science');
  }

  override canAccept(item: string) {
    if (item === 'satellite') return !this.satellite;
    return !!ROCKET_PART[item] && (this.inputs[item] ?? 0) < ROCKET_PART[item] * 4;
  }

  override insert(item: string) {
    if (!this.canAccept(item)) return false;
    if (item === 'satellite') this.satellite = true;
    else this.inputs[item] = (this.inputs[item] ?? 0) + 1;
    return true;
  }

  override takeOutput(filter: (item: string) => boolean) {
    const o = this.output;
    if (!o.item || o.count <= 0 || !filter(o.item)) return null;
    const item = o.item;
    if (--o.count === 0) o.item = null;
    return item;
  }

  /** Start a launch. Returns false unless the rocket is complete (and there is room for returned packs). */
  launch(sim?: Sim | null): boolean {
    if (!this.ready || this.launchTicks > 0) return false;
    if (this.satellite && !this.canReturnPacks) return false;
    this.parts = 0;
    this.launchTicks = BALANCE.launchTicks;
    if (this.satellite) {
      this.satellite = false;
      this.output.item = 'white-science';
      this.output.count += SATELLITE_PACKS;
      sim?.recordConsumed('satellite', 1);
      sim?.recordProduced('white-science', SATELLITE_PACKS);
    }
    return true;
  }

  override update(sim: Sim) {
    if (this.launchTicks > 0) {
      this.launchTicks--;
      this.status = 'working';
      return;
    }
    if (this.ready) {
      if (this.autoLaunch && this.satellite && this.canReturnPacks && sim.launchRocket(this)) return;
      this.status = 'rocket-ready';
      return;
    }
    if (!this.active) {
      if (!Object.entries(ROCKET_PART).every(([id, n]) => (this.inputs[id] ?? 0) >= n)) {
        this.status = 'no-input';
        return;
      }
      for (const [id, n] of Object.entries(ROCKET_PART)) {
        this.inputs[id] -= n;
        sim.recordConsumed(id, n);
      }
      this.active = true;
      this.progress = 0;
    }
    const fx = this.effects();
    const s = this.drawPower(BALANCE.siloPower * fx.energy);
    if (s <= 0) return;
    this.status = 'working';
    this.progress += (s * fx.speed) / (TPS * BALANCE.rocketPartTime);
    if (this.progress >= 1) {
      const n = Math.min(1 + this.addBonus(fx.prod), BALANCE.rocketParts - this.parts);
      this.parts += n;
      this.active = false;
      this.progress = 0;
      sim.recordProduced('rocket-part', n);
    }
  }

  override contents() {
    const bag: Record<string, number> = {};
    for (const [id, n] of Object.entries(this.inputs)) addTo(bag, id, n);
    if (this.active) for (const [id, n] of Object.entries(ROCKET_PART)) addTo(bag, id, n);
    if (this.satellite) addTo(bag, 'satellite', 1);
    addTo(bag, this.output.item, this.output.count);
    return bag;
  }
  override serialize() {
    return {
      ...super.serialize(),
      inputs: this.inputs,
      parts: this.parts,
      progress: this.progress,
      active: this.active,
      launchTicks: this.launchTicks,
      satellite: this.satellite,
      output: this.output,
      autoLaunch: this.autoLaunch,
    };
  }
  override load(d: Record<string, any>) {
    this.inputs = d.inputs ?? {};
    this.parts = d.parts ?? 0;
    this.progress = d.progress ?? 0;
    this.active = d.active ?? false;
    this.launchTicks = d.launchTicks ?? 0;
    this.satellite = !!d.satellite;
    this.output = d.output ?? { item: null, count: 0 };
    this.autoLaunch = !!d.autoLaunch;
  }
}

// ---------------------------------------------------------------- Power

export class Generator extends Entity {
  readonly type = 'generator';
  burner = new Burner();
  /** Power delivered last tick (W). */
  output = 0;

  /** Maximum power this generator can deliver right now (W). */
  available(): number {
    return this.burner.hasFuel() ? BALANCE.generatorPower : 0;
  }

  supply(watts: number) {
    this.output = watts > 0 && this.burner.burn(watts, this.sim) ? watts : 0;
  }

  override update() {
    if (!this.net) this.status = 'disconnected';
    else if (!this.burner.hasFuel()) this.status = 'no-fuel';
    else this.status = this.output > 0 ? 'working' : 'idle';
  }

  override canAccept(item: string) {
    return this.burner.canAccept(item);
  }
  override insert(item: string) {
    return this.burner.add(item);
  }
  override contents() {
    const bag: Record<string, number> = {};
    addTo(bag, this.burner.item, this.burner.count);
    return bag;
  }
  override serialize() {
    return { ...super.serialize(), burner: this.burner.serialize(), output: this.output };
  }
  override load(d: Record<string, any>) {
    this.burner.load(d.burner);
    this.output = d.output ?? 0;
  }
}

export class Pole extends Entity {
  readonly type: EntityType = 'pole';

  override update() {
    this.status = this.net && this.net.capacity > 0 ? 'working' : 'no-power';
  }
}

export class MediumPole extends Pole {
  override readonly type: EntityType = 'medium-pole';
}
export class BigPole extends Pole {
  override readonly type: EntityType = 'big-pole';
}
export class Substation extends Pole {
  override readonly type: EntityType = 'substation';
}

export class SolarPanel extends Entity {
  readonly type = 'solar-panel';
  /** Power produced last tick (W), set by the power system. */
  output = 0;

  override update() {
    if (!this.net) this.status = 'disconnected';
    else this.status = this.output > 0 ? 'working' : 'idle';
  }
}

export class Accumulator extends Entity {
  readonly type = 'accumulator';
  energy = 0;

  /** Max watts it can deliver this tick. */
  dischargeCap(): number {
    return Math.min(this.energy * TPS, ACCUMULATOR.rate);
  }
  /** Max watts it can absorb this tick. */
  chargeCap(): number {
    return Math.min((ACCUMULATOR.capacity - this.energy) * TPS, ACCUMULATOR.rate);
  }
  discharge(watts: number) {
    this.energy = Math.max(0, this.energy - watts / TPS);
  }
  charge(watts: number) {
    this.energy = Math.min(ACCUMULATOR.capacity, this.energy + watts / TPS);
  }

  override update() {
    this.status = this.net ? (this.energy > 0 ? 'working' : 'idle') : 'disconnected';
  }
  override serialize() {
    return { ...super.serialize(), energy: this.energy };
  }
  override load(d: Record<string, any>) {
    this.energy = d.energy ?? 0;
  }
}

// ---------------------------------------------------------------- Lab

export class Lab extends Entity {
  readonly type = 'lab';
  packs: Record<string, number> = {};
  /** Tech whose unit is in progress. */
  active: string | null = null;
  progress = 0;

  override canAccept(item: string) {
    return SCIENCE_PACKS.includes(item) && (this.packs[item] ?? 0) < BALANCE.labPackCap;
  }

  override insert(item: string) {
    if (!this.canAccept(item)) return false;
    this.packs[item] = (this.packs[item] ?? 0) + 1;
    return true;
  }

  override update(sim: Sim) {
    if (this.active && sim.isResearched(this.active)) {
      // The tech finished elsewhere while this unit was running: give the packs back.
      for (const [p, n] of Object.entries(TECHS[this.active].packs)) this.packs[p] = (this.packs[p] ?? 0) + n;
      this.active = null;
      this.progress = 0;
    }
    if (!this.active) {
      const tech = sim.currentTech();
      if (!tech) {
        this.status = 'no-research';
        return;
      }
      if (!Object.entries(tech.packs).every(([p, n]) => (this.packs[p] ?? 0) >= n)) {
        this.status = 'no-input';
        return;
      }
      for (const [p, n] of Object.entries(tech.packs)) {
        this.packs[p] -= n;
        sim.recordConsumed(p, n);
      }
      this.active = tech.id;
      this.progress = 0;
    }
    const fx = this.effects();
    const s = this.drawPower(BALANCE.labPower * fx.energy);
    if (s <= 0) return;
    this.status = 'working';
    this.progress += (s * fx.speed) / (TPS * TECHS[this.active].time);
    if (this.progress >= 1) {
      const id = this.active;
      this.active = null;
      this.progress = 0;
      const n = 1 + this.addBonus(fx.prod);
      for (let i = 0; i < n; i++) sim.addResearchUnit(id);
    }
  }

  override contents() {
    const bag: Record<string, number> = {};
    for (const [id, n] of Object.entries(this.packs)) addTo(bag, id, n);
    if (this.active) for (const [id, n] of Object.entries(TECHS[this.active].packs)) addTo(bag, id, n);
    return bag;
  }
  override serialize() {
    return { ...super.serialize(), packs: this.packs, active: this.active, progress: this.progress };
  }
  override load(d: Record<string, any>) {
    this.packs = d.packs ?? {};
    this.active = d.active && TECHS[d.active] ? d.active : null;
    this.progress = d.progress ?? 0;
  }
}

// ---------------------------------------------------------------- Beacon

/** Shares its modules' speed/energy effects (at reduced strength) with nearby machines. */
export class Beacon extends Entity {
  readonly type = 'beacon';
  /** Powered and holding modules: its effects currently reach nearby machines. */
  active = false;

  override update(sim: Sim) {
    const s = this.drawPower(BEACON.power);
    const on = s > 0 && this.modules.length > 0;
    if (on !== this.active) {
      this.active = on;
      sim.beaconsChanged();
    }
    if (s > 0) this.status = this.modules.length ? 'working' : 'idle';
  }
}

// ---------------------------------------------------------------- Steam power

/** Buildings that pass fluid to touching neighbours. */
abstract class FluidMachine extends Entity {
  private nb: Entity[] = [];
  private nbTopo = -1;

  /** Entities sharing an edge with this one (cached per layout). */
  protected neighbors(sim: Sim): Entity[] {
    if (this.nbTopo === sim.topology) return this.nb;
    const set = new Set<Entity>();
    const s = this.size;
    for (let k = 0; k < s; k++) {
      for (const [x, y] of [
        [this.x + k, this.y - 1],
        [this.x + k, this.y + s],
        [this.x - 1, this.y + k],
        [this.x + s, this.y + k],
      ]) {
        const n = sim.entityAt(x, y);
        if (n && n !== this) set.add(n);
      }
    }
    this.nb = [...set];
    this.nbTopo = sim.topology;
    return this.nb;
  }
}

/** Move fluid downhill from `from` to `to` (half the level difference, limited by room). */
function flow(level: number, other: number, room: number): number {
  return other > level ? Math.min((other - level) / 2, room) : 0;
}

/** Pumps water from the tile it faces. Needs no power. */
export class OffshorePump extends FluidMachine {
  readonly type = 'offshore-pump';
  water = 0;

  override update(sim: Sim) {
    if (!sim.world.isWater(this.x + DX[this.dir], this.y + DY[this.dir])) {
      this.status = 'no-water';
      return;
    }
    this.water = Math.min(STEAM.capacity, this.water + STEAM.pumpRate / TPS);
    this.status = this.neighbors(sim).some((n) => n instanceof Boiler) ? 'working' : 'idle';
  }
  override serialize() {
    return { ...super.serialize(), water: this.water };
  }
  override load(d: Record<string, any>) {
    this.water = d.water ?? 0;
  }
}

/** Burns fuel to turn water into steam. Takes water from touching pumps/boilers. */
export class Boiler extends FluidMachine {
  readonly type = 'boiler';
  burner = new Burner();
  water = 0;
  steam = 0;

  override update(sim: Sim) {
    for (const n of this.neighbors(sim)) {
      if (n instanceof OffshorePump || n instanceof Boiler || n instanceof HeatExchanger) {
        const m = flow(this.water, n.water, STEAM.capacity - this.water);
        n.water -= m;
        this.water += m;
      }
    }
    const want = Math.min(STEAM.boilerRate / TPS, this.water, STEAM.capacity - this.steam);
    // Buffers fill asymptotically; don't flicker "working" for crumbs.
    if (want < 0.05) {
      this.status = this.water <= 0 ? 'no-water' : 'idle';
      return;
    }
    if (!this.burner.burn((STEAM.boilerPower * want * TPS) / STEAM.boilerRate, sim)) {
      this.status = 'no-fuel';
      return;
    }
    this.water -= want;
    this.steam += want;
    this.status = 'working';
  }

  override canAccept(item: string) {
    return this.burner.canAccept(item);
  }
  override insert(item: string) {
    return this.burner.add(item);
  }
  override contents() {
    const bag: Record<string, number> = {};
    addTo(bag, this.burner.item, this.burner.count);
    return bag;
  }
  override serialize() {
    return { ...super.serialize(), burner: this.burner.serialize(), water: this.water, steam: this.steam };
  }
  override load(d: Record<string, any>) {
    this.burner.load(d.burner);
    this.water = d.water ?? 0;
    this.steam = d.steam ?? 0;
  }
}

/** Turns steam from touching boilers/exchangers/engines into electricity. */
export class SteamEngine extends FluidMachine {
  readonly type: EntityType = 'steam-engine';
  steam = 0;
  /** Power delivered last tick (W). */
  output = 0;

  get maxPower(): number {
    return STEAM.enginePower;
  }

  /** Maximum power this engine can deliver right now (W). */
  available(): number {
    return Math.min(this.maxPower, this.steam * STEAM.steamEnergy * TPS);
  }

  supply(watts: number) {
    this.output = Math.max(0, Math.min(watts, this.available()));
    this.steam = Math.max(0, this.steam - this.output / STEAM.steamEnergy / TPS);
  }

  override update(sim: Sim) {
    for (const n of this.neighbors(sim)) {
      if (n instanceof Boiler || n instanceof SteamEngine || n instanceof HeatExchanger) {
        const m = flow(this.steam, n.steam, STEAM.capacity - this.steam);
        n.steam -= m;
        this.steam += m;
      }
    }
    if (!this.net) this.status = 'disconnected';
    else if (this.steam <= 0) this.status = 'no-input';
    else this.status = this.output > 0 ? 'working' : 'idle';
  }
  override serialize() {
    return { ...super.serialize(), steam: this.steam, output: this.output };
  }
  override load(d: Record<string, any>) {
    this.steam = d.steam ?? 0;
    this.output = d.output ?? 0;
  }
}

/** Anything that feeds the electric network on demand. */
export type PowerSource = Generator | SteamEngine;

/** A bigger, faster steam engine for nuclear plants (same steam, 5.8 MW). */
export class SteamTurbine extends SteamEngine {
  override readonly type: EntityType = 'steam-turbine';
  override get maxPower(): number {
    return NUCLEAR.turbinePower;
  }
}

// ---------------------------------------------------------------- Nuclear

/** Buildings that store heat and pass it to touching heat buildings. */
export abstract class HeatEntity extends FluidMachine {
  temp: number = NUCLEAR.ambient;
  abstract get heatCap(): number;

  /** Push heat to every cooler touching heat building (each pair settles once per tick, from the hot side). */
  protected conduct(sim: Sim) {
    for (const n of this.neighbors(sim)) {
      if (!(n instanceof HeatEntity) || n.temp >= this.temp) continue;
      const a = this.heatCap;
      const b = n.heatCap;
      const q = NUCLEAR.conduction * (this.temp - n.temp) * ((a * b) / (a + b));
      this.temp -= q / a;
      n.temp += q / b;
    }
  }
  override serialize() {
    return { ...super.serialize(), temp: this.temp };
  }
  override load(d: Record<string, any>) {
    this.temp = typeof d.temp === 'number' ? d.temp : NUCLEAR.ambient;
  }
}

/**
 * Burns uranium fuel cells into heat (40 MW, +100% per touching reactor that is also burning).
 * Stops consuming fuel while at max temperature, so no fuel is wasted. Depleted cells come out for inserters.
 */
export class NuclearReactor extends HeatEntity {
  readonly type = 'nuclear-reactor';
  fuel = 0;
  /** Energy left in the cell being burnt (J). */
  energy = 0;
  spent = 0;
  /** Neighbour bonus and heat output from the last tick (for the UI). */
  neighbourBonus = 0;
  heatOut = 0;

  get heatCap() {
    return NUCLEAR.reactorHeatCap;
  }

  override update(sim: Sim) {
    let bonus = 0;
    for (const n of this.neighbors(sim)) if (n instanceof NuclearReactor && n.energy > 0) bonus += NUCLEAR.neighbourBonus;
    this.neighbourBonus = bonus;
    this.heatOut = 0;
    if (this.energy <= 0 && this.temp < NUCLEAR.maxTemp) {
      if (this.spent >= stackOf('depleted-uranium-fuel-cell')) {
        this.status = 'blocked';
        this.conduct(sim);
        return;
      }
      if (this.fuel > 0) {
        this.fuel--;
        this.energy = NUCLEAR.fuelCellEnergy;
        sim.recordConsumed('uranium-fuel-cell', 1);
      }
    }
    if (this.energy > 0) {
      const mult = 1 + bonus;
      const heat = Math.min((NUCLEAR.reactorPower * mult) / TPS, (NUCLEAR.maxTemp - this.temp) * this.heatCap, this.energy * mult);
      if (heat > 0) {
        this.energy -= heat / mult;
        this.temp += heat / this.heatCap;
        this.heatOut = heat * TPS;
        this.status = 'working';
        if (this.energy <= 1e-6) {
          this.energy = 0;
          this.spent++;
          sim.recordProduced('depleted-uranium-fuel-cell', 1);
        }
      } else this.status = 'idle';
    } else this.status = 'no-fuel';
    this.conduct(sim);
  }

  override canAccept(item: string) {
    return item === 'uranium-fuel-cell' && this.fuel < stackOf(item);
  }
  override insert(item: string) {
    if (!this.canAccept(item)) return false;
    this.fuel++;
    return true;
  }
  override takeOutput(filter: (item: string) => boolean) {
    if (this.spent <= 0 || !filter('depleted-uranium-fuel-cell')) return null;
    this.spent--;
    return 'depleted-uranium-fuel-cell';
  }
  override contents() {
    const bag: Record<string, number> = {};
    addTo(bag, 'uranium-fuel-cell', this.fuel);
    // A half-burnt cell comes back as a depleted one.
    addTo(bag, 'depleted-uranium-fuel-cell', this.spent + (this.energy > 0 ? 1 : 0));
    return bag;
  }
  override serialize() {
    return { ...super.serialize(), fuel: this.fuel, energy: this.energy, spent: this.spent };
  }
  override load(d: Record<string, any>) {
    super.load(d);
    this.fuel = d.fuel ?? 0;
    this.energy = d.energy ?? 0;
    this.spent = d.spent ?? 0;
  }
}

/** Carries heat between reactors and exchangers. */
export class HeatPipe extends HeatEntity {
  readonly type = 'heat-pipe';
  get heatCap() {
    return NUCLEAR.pipeHeatCap;
  }
  override update(sim: Sim) {
    this.status = this.temp >= NUCLEAR.workTemp ? 'working' : 'idle';
    this.conduct(sim);
  }
}

/** Uses heat above 500°C to boil water into steam (up to 10 MW). Water and steam flow like a boiler's. */
export class HeatExchanger extends HeatEntity {
  readonly type = 'heat-exchanger';
  water = 0;
  steam = 0;
  /** Heat turned into steam last tick (W). */
  output = 0;

  get heatCap() {
    return NUCLEAR.exchangerHeatCap;
  }

  override update(sim: Sim) {
    for (const n of this.neighbors(sim)) {
      if (n instanceof OffshorePump || n instanceof Boiler || n instanceof HeatExchanger) {
        const m = flow(this.water, n.water, STEAM.capacity - this.water);
        n.water -= m;
        this.water += m;
      }
    }
    this.output = 0;
    if (this.temp < NUCLEAR.workTemp) this.status = 'cold';
    else {
      const heat = Math.min(NUCLEAR.exchangerPower / TPS, (this.temp - NUCLEAR.workTemp) * this.heatCap);
      const want = Math.min(heat / STEAM.steamEnergy, this.water, STEAM.capacity - this.steam);
      if (want < 0.05) this.status = this.water <= 0 ? 'no-water' : 'idle';
      else {
        this.water -= want;
        this.steam += want;
        this.temp -= (want * STEAM.steamEnergy) / this.heatCap;
        this.output = want * STEAM.steamEnergy * TPS;
        this.status = 'working';
      }
    }
    this.conduct(sim);
  }
  override serialize() {
    return { ...super.serialize(), water: this.water, steam: this.steam };
  }
  override load(d: Record<string, any>) {
    super.load(d);
    this.water = d.water ?? 0;
    this.steam = d.steam ?? 0;
  }
}

// ---------------------------------------------------------------- Circuit network

/** Puts up to 4 fixed signals on its circuit network. */
export class ConstantCombinator extends Entity {
  readonly type = 'constant-combinator';
  signals: { item: string; count: number }[] = [];

  override update() {
    this.status = this.signals.length ? 'working' : 'idle';
  }
  override circuitSignals(add: (item: string, n: number) => void) {
    for (const s of this.signals) add(s.item, s.count);
  }
  override serialize() {
    return { ...super.serialize(), signals: this.signals };
  }
  override load(d: Record<string, any>) {
    this.signals = Array.isArray(d.signals)
      ? d.signals.filter((s: any) => s && ITEMS[s.item] && Number.isFinite(s.count)).slice(0, CIRCUIT.combinatorSignals)
      : [];
  }
}

/** Lights up when powered (and, when wired, while its condition holds). */
export class SmallLamp extends Entity {
  readonly type = 'small-lamp';
  lit = false;

  override update() {
    this.lit = false;
    if (this.circuitOff) {
      this.status = 'disabled';
      return;
    }
    if (this.drawPower(CIRCUIT.lampPower) <= 0) return;
    this.lit = true;
    this.status = 'working';
  }
}

// ---------------------------------------------------------------- Radar

/** Charts the map around it, and slowly scans further chunks while powered. */
export class Radar extends Entity {
  readonly type = 'radar';
  /** Energy gathered towards scanning the next distant chunk (J). */
  scan = 0;

  override update(sim: Sim) {
    const s = this.drawPower(RADAR.power);
    if (s <= 0) return;
    this.status = 'working';
    if (sim.tick % 60 === this.id % 60) sim.radarNearby(this);
    this.scan += (RADAR.power * s) / TPS;
    if (this.scan >= RADAR.scanEnergy) {
      this.scan -= RADAR.scanEnergy;
      sim.radarScan(this);
    }
  }
  override serialize() {
    return { ...super.serialize(), scan: this.scan };
  }
  override load(d: Record<string, any>) {
    this.scan = d.scan ?? 0;
  }
}

// ---------------------------------------------------------------- Rails

/**
 * A rail tile. Connections to neighbouring rail tiles are implicit. While a train is stopped at a
 * station, inserters next to the track reach the car standing on this tile through it.
 */
export class Rail extends Entity {
  readonly type: EntityType = 'rail';
  /** Connected neighbours as a bitmask of directions (1 << dir, 0=N 1=E 2=S 3=W). */
  links = 0;

  linked(d: number): boolean {
    return (this.links & (1 << d)) !== 0;
  }

  private car(): ItemPort | null {
    return this.sim?.trainCarAt(this.x, this.y) ?? null;
  }
  override canAccept(item: string) {
    return this.car()?.canAccept(item) ?? false;
  }
  override insert(item: string) {
    return this.car()?.insert(item) ?? false;
  }
  override takeOutput(filter: (item: string) => boolean) {
    return this.car()?.takeOutput(filter) ?? null;
  }
  override serialize() {
    return { ...super.serialize(), links: this.links };
  }
  override load(d: Record<string, any>) {
    this.links = typeof d.links === 'number' ? d.links & 15 : 0;
  }
}

/** A named rail tile where trains stop. */
export class TrainStop extends Rail {
  override readonly type: EntityType = 'train-stop';
  name = '';

  override serialize() {
    return { ...super.serialize(), name: this.name };
  }
  override load(d: Record<string, any>) {
    super.load(d);
    this.name = typeof d.name === 'string' ? d.name : '';
  }
}

// ---------------------------------------------------------------- Factory

const CLASSES: Record<EntityType, new (id: number, x: number, y: number, dir: Dir) => Entity> = {
  belt: Belt,
  'fast-belt': FastBelt,
  'express-belt': ExpressBelt,
  splitter: Splitter,
  underground: Underground,
  'fast-underground': FastUnderground,
  'express-underground': ExpressUnderground,
  inserter: Inserter,
  'fast-inserter': FastInserter,
  'long-inserter': LongInserter,
  'filter-inserter': FilterInserter,
  'stack-inserter': StackInserter,
  chest: Chest,
  'steel-chest': SteelChest,
  'burner-drill': BurnerDrill,
  'electric-drill': ElectricDrill,
  furnace: Furnace,
  'steel-furnace': SteelFurnace,
  'electric-furnace': ElectricFurnace,
  assembler: Assembler,
  'assembler-2': Assembler2,
  'assembler-3': Assembler3,
  generator: Generator,
  pole: Pole,
  'medium-pole': MediumPole,
  'big-pole': BigPole,
  substation: Substation,
  'solar-panel': SolarPanel,
  accumulator: Accumulator,
  lab: Lab,
  pumpjack: Pumpjack,
  refinery: Refinery,
  'chemical-plant': ChemicalPlant,
  'rocket-silo': RocketSilo,
  beacon: Beacon,
  'offshore-pump': OffshorePump,
  boiler: Boiler,
  'steam-engine': SteamEngine,
  radar: Radar,
  roboport: Roboport,
  'passive-provider-chest': PassiveProviderChest,
  'active-provider-chest': ActiveProviderChest,
  'storage-chest': StorageChest,
  'requester-chest': RequesterChest,
  rail: Rail,
  'train-stop': TrainStop,
  'constant-combinator': ConstantCombinator,
  'small-lamp': SmallLamp,
  centrifuge: Centrifuge,
  'nuclear-reactor': NuclearReactor,
  'heat-pipe': HeatPipe,
  'heat-exchanger': HeatExchanger,
  'steam-turbine': SteamTurbine,
};

export function createEntity(type: EntityType, id: number, x: number, y: number, dir: Dir): Entity {
  return new CLASSES[type](id, x, y, dir);
}

/** Restore a serialized entity (its own state plus the shared modules / productivity progress). */
export function restoreEntity(d: Record<string, any>): Entity {
  const e = createEntity(d.type, d.id, d.x, d.y, d.dir);
  e.load(d);
  if (Array.isArray(d.modules)) e.setModules(d.modules);
  e.bonus = typeof d.bonus === 'number' ? d.bonus : 0;
  e.cond = parseCond(d.cond);
  return e;
}

const OPS = new Set(['<', '>', '=', '≠', '≥', '≤']);

/** Validate a stored circuit condition. */
export function parseCond(c: any): CircuitCond | null {
  if (!c || typeof c !== 'object' || !OPS.has(c.op) || !Number.isFinite(c.value)) return null;
  return { signal: typeof c.signal === 'string' && ITEMS[c.signal] ? c.signal : null, op: c.op, value: c.value };
}
