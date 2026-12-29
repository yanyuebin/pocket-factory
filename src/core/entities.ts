import { BALANCE, DX, DY, ENTITIES, ITEMS, RECIPES, SCIENCE_PACKS, SMELT_BY_INPUT, TECHS, TPS } from './data';
import type { Dir, EntityType, Tech } from './data';
import { Inventory } from './inventory';
import type { PowerNet } from './power';
import type { World } from './world';

/** The subset of Game that entities need. Keeps entities free of a circular import. */
export interface Sim {
  world: World;
  entityAt(x: number, y: number): Entity | undefined;
  recordProduced(item: string, n?: number): void;
  isUnlocked(recipe: string): boolean;
  currentTech(): Tech | null;
  addResearchUnit(tech: string): void;
  miningBonus(): number;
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
  | 'no-input';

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

  constructor(
    public id: number,
    public x: number,
    public y: number,
    public dir: Dir,
  ) {}

  get size(): number {
    return ENTITIES[this.type].size;
  }

  update(_sim: Sim): void {}
  canAccept(_item: string): boolean {
    return false;
  }
  insert(_item: string): boolean {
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
  serialize(): Record<string, unknown> {
    return { id: this.id, type: this.type, x: this.x, y: this.y, dir: this.dir };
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
  burn(power: number): boolean {
    const need = power / TPS;
    if (this.energy < need && this.count > 0 && this.item) {
      this.energy += ITEMS[this.item].fuel!;
      if (--this.count === 0) this.item = null;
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

// ---------------------------------------------------------------- Belt

export interface BeltItem {
  item: string;
  pos: number; // 0 = entry edge, 1 = exit edge
}

export class Belt extends Entity {
  readonly type = 'belt';
  /** Sorted by ascending pos. */
  items: BeltItem[] = [];

  gapAt(pos: number): boolean {
    const s = BALANCE.beltSpacing - 1e-6;
    return this.items.every((it) => Math.abs(it.pos - pos) >= s);
  }

  insertAt(item: string, pos: number) {
    this.items.push({ item, pos });
    this.items.sort((a, b) => a.pos - b.pos);
  }

  private findInsertPos(): number | null {
    for (const p of [0.5, 0.25, 0.75, 0]) if (this.gapAt(p)) return p;
    return null;
  }

  override canAccept(): boolean {
    return this.findInsertPos() !== null;
  }

  override insert(item: string): boolean {
    const p = this.findInsertPos();
    if (p === null) return false;
    this.insertAt(item, p);
    return true;
  }

  override takeOutput(filter: (item: string) => boolean): string | null {
    for (let i = this.items.length - 1; i >= 0; i--) {
      if (filter(this.items[i].item)) return this.items.splice(i, 1)[0].item;
    }
    return null;
  }

  override update(sim: Sim) {
    const items = this.items;
    if (items.length === 0) {
      this.status = 'idle';
      return;
    }
    let limit = 1;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      it.pos = Math.max(it.pos, Math.min(it.pos + BALANCE.beltSpeed, limit));
      limit = it.pos - BALANCE.beltSpacing;
    }
    const front = items[items.length - 1];
    if (front.pos >= 1) {
      const next = sim.entityAt(this.x + DX[this.dir], this.y + DY[this.dir]);
      if (next instanceof Belt && next.dir !== (this.dir + 2) % 4) {
        const entry = next.dir === this.dir ? 0 : 0.5;
        if (next.gapAt(entry)) {
          next.insertAt(front.item, entry);
          items.pop();
        }
      }
    }
    this.status = 'working';
  }

  override contents() {
    const bag: Record<string, number> = {};
    for (const it of this.items) addTo(bag, it.item, 1);
    return bag;
  }

  override serialize() {
    return { ...super.serialize(), items: this.items.map((i) => [i.item, i.pos]) };
  }
  override load(d: Record<string, any>) {
    this.items = ((d.items ?? []) as [string, number][]).map(([item, pos]) => ({ item, pos }));
  }
}

// ---------------------------------------------------------------- Inserters

export class Inserter extends Entity {
  readonly type: EntityType = 'inserter';
  held: string | null = null;
  /** 0 = waiting at pickup, 1 = swinging to drop with item, 2 = returning. */
  phase = 0;
  timer = 0;

  get swingTicks(): number {
    return this.type === 'fast-inserter' ? BALANCE.fastInserterSwingTicks : BALANCE.inserterSwingTicks;
  }

  get power(): number {
    return this.type === 'fast-inserter' ? BALANCE.fastInserterPower : 0;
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

  override update(sim: Sim) {
    const fx = this.x + DX[this.dir];
    const fy = this.y + DY[this.dir];
    if (this.phase === 0) {
      if (this.power && (!this.net || this.net.satisfaction <= 0)) {
        this.status = this.net ? 'no-power' : 'disconnected';
        return;
      }
      const src = sim.entityAt(this.x - DX[this.dir], this.y - DY[this.dir]);
      const dst = sim.entityAt(fx, fy);
      if (!src || !dst || src === dst) {
        this.status = 'idle';
        return;
      }
      const item = src.takeOutput((i) => dst.canAccept(i));
      if (!item) {
        this.status = 'idle';
        return;
      }
      this.held = item;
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
      if (dst && this.held && dst.insert(this.held)) {
        this.held = null;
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
    addTo(bag, this.held, 1);
    return bag;
  }
  override serialize() {
    return { ...super.serialize(), held: this.held, phase: this.phase, timer: this.timer };
  }
  override load(d: Record<string, any>) {
    this.held = d.held ?? null;
    this.phase = d.phase ?? 0;
    this.timer = d.timer ?? 0;
  }
}

export class FastInserter extends Inserter {
  override readonly type: EntityType = 'fast-inserter';
}

// ---------------------------------------------------------------- Chests

export class Chest extends Entity {
  readonly type: EntityType = 'chest';
  inv = new Inventory(BALANCE.chestSlots);

  override canAccept(item: string) {
    return this.inv.canAdd(item, 1);
  }
  override insert(item: string) {
    return this.inv.add(item, 1) === 1;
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
  override contents() {
    return this.inv.toJSON();
  }
  override serialize() {
    return { ...super.serialize(), inv: this.inv.toJSON() };
  }
  override load(d: Record<string, any>) {
    this.inv.load(d.inv);
  }
}

export class SteelChest extends Chest {
  override readonly type: EntityType = 'steel-chest';
  override inv = new Inventory(BALANCE.steelChestSlots);
}

// ---------------------------------------------------------------- Mining drills

export abstract class MiningDrill extends Entity {
  progress = 0;
  out: string | null = null;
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
    for (let k = 0; k < n; k++) {
      const i = (this.cursor + k) % n;
      const tx = ox + (i % this.area);
      const ty = oy + Math.floor(i / this.area);
      if (sim.world.resourceAmount(tx, ty) > 0) {
        this.cursor = i;
        return [tx, ty];
      }
    }
    return null;
  }

  private tryOutput(sim: Sim): boolean {
    if (!this.out) return true;
    const [ox, oy] = this.outputTile();
    const target = sim.entityAt(ox, oy);
    if (target && target !== this && target.insert(this.out)) {
      this.out = null;
      return true;
    }
    return false;
  }

  override update(sim: Sim) {
    if (!this.tryOutput(sim)) {
      this.status = 'blocked';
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
    this.progress += (this.speed * (1 + sim.miningBonus()) * e) / TPS;
    if (this.progress >= 1) {
      this.progress -= 1;
      const item = sim.world.mine(tile[0], tile[1]);
      this.cursor = (this.cursor + 1) % (this.area * this.area);
      if (item) {
        this.out = item;
        sim.recordProduced(item);
        this.tryOutput(sim);
      }
    }
  }

  override contents() {
    const bag: Record<string, number> = {};
    addTo(bag, this.out, 1);
    return bag;
  }
  override serialize() {
    return { ...super.serialize(), progress: this.progress, out: this.out, cursor: this.cursor };
  }
  override load(d: Record<string, any>) {
    this.progress = d.progress ?? 0;
    this.out = d.out ?? null;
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
    if (this.burner.burn(BALANCE.drillPower)) return 1;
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
    return this.drawPower(BALANCE.electricDrillPower);
  }
}

// ---------------------------------------------------------------- Furnace

export class Furnace extends Entity {
  readonly type = 'furnace';
  burner = new Burner();
  input: Slot = { item: null, count: 0 };
  output: Slot = { item: null, count: 0 };
  progress = 0;
  active: string | null = null; // recipe id in progress

  private smeltable(item: string): boolean {
    const r = SMELT_BY_INPUT[item];
    return !!r && (this.sim ? this.sim.isUnlocked(r.id) : true);
  }

  override canAccept(item: string) {
    if (this.smeltable(item)) {
      return (this.input.item === null || this.input.item === item) && this.input.count < stackOf(item);
    }
    return this.burner.canAccept(item);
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
      this.input.count -= r.in[this.input.item!];
      if (this.input.count === 0) this.input.item = null;
      this.active = r.id;
      this.progress = 0;
    }
    if (!this.burner.burn(BALANCE.furnacePower)) {
      this.status = 'no-fuel';
      return;
    }
    this.status = 'working';
    const r = RECIPES[this.active];
    this.progress += BALANCE.furnaceSpeed / (TPS * r.time);
    if (this.progress >= 1) {
      const [outId, outN] = Object.entries(r.out)[0];
      this.output.item = outId;
      this.output.count += outN;
      sim.recordProduced(outId, outN);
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

  get speed(): number {
    return this.type === 'assembler-2' ? BALANCE.assembler2Speed : BALANCE.assemblerSpeed;
  }
  get power(): number {
    return this.type === 'assembler-2' ? BALANCE.assembler2Power : BALANCE.assemblerPower;
  }

  /** Change recipe. Returns the items that were inside (to be refunded). */
  setRecipe(recipe: string | null): Record<string, number> {
    const refund = this.contents();
    this.recipe = recipe && RECIPES[recipe]?.category === 'craft' ? recipe : null;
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
      for (const [id, n] of Object.entries(r.in)) this.inputs[id] -= n;
      this.active = true;
      this.progress = 0;
    }
    const s = this.drawPower(this.power);
    if (s <= 0) return;
    this.status = 'working';
    this.progress += (this.speed * s) / (TPS * r.time);
    if (this.progress >= 1) {
      this.output.item = outId;
      this.output.count += outN;
      sim.recordProduced(outId, outN);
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
    this.output = watts > 0 && this.burner.burn(watts) ? watts : 0;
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
  readonly type = 'pole';

  override update() {
    this.status = this.net && this.net.capacity > 0 ? 'working' : 'no-power';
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
      for (const [p, n] of Object.entries(tech.packs)) this.packs[p] -= n;
      this.active = tech.id;
      this.progress = 0;
    }
    const s = this.drawPower(BALANCE.labPower);
    if (s <= 0) return;
    this.status = 'working';
    this.progress += s / (TPS * TECHS[this.active].time);
    if (this.progress >= 1) {
      sim.addResearchUnit(this.active);
      this.active = null;
      this.progress = 0;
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

// ---------------------------------------------------------------- Factory

const CLASSES: Record<EntityType, new (id: number, x: number, y: number, dir: Dir) => Entity> = {
  belt: Belt,
  inserter: Inserter,
  'fast-inserter': FastInserter,
  chest: Chest,
  'steel-chest': SteelChest,
  'burner-drill': BurnerDrill,
  'electric-drill': ElectricDrill,
  furnace: Furnace,
  assembler: Assembler,
  'assembler-2': Assembler2,
  generator: Generator,
  pole: Pole,
  lab: Lab,
};

export function createEntity(type: EntityType, id: number, x: number, y: number, dir: Dir): Entity {
  return new CLASSES[type](id, x, y, dir);
}
