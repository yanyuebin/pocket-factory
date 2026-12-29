import { BALANCE, DEFAULT_RECIPES, ENTITIES, GOALS, HAND_RECIPE_FOR, ITEMS, RECIPES, TECHS, TPS } from './data';
import type { Dir, EntityType, Goal, Tech } from './data';
import { Assembler, BurnerDrill, createEntity, Entity, Furnace, Generator } from './entities';
import type { Sim, Slot } from './entities';
import { Inventory } from './inventory';
import { PowerSystem } from './power';
import { World } from './world';

export interface CraftJob {
  recipe: string;
  ticks: number;
  total: number;
  give: Record<string, number>;
}

export interface ManualMine {
  x: number;
  y: number;
  progress: number;
}

const gridKey = (x: number, y: number) => (x + 32768) * 65536 + (y + 32768);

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
  readonly unlocked = new Set<string>(DEFAULT_RECIPES);
  readonly researched = new Set<string>();
  /** Completed units per tech (kept when switching research). */
  researchUnits: Record<string, number> = {};
  research: string | null = null;

  constructor(readonly seed: number) {
    this.world = new World(seed);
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

  recordProduced(item: string, n = 1) {
    this.produced[item] = (this.produced[item] ?? 0) + n;
  }

  isUnlocked(recipe: string): boolean {
    return this.unlocked.has(recipe);
  }

  miningBonus(): number {
    let b = 0;
    for (const t of this.researched) b += TECHS[t]?.miningBonus ?? 0;
    return b;
  }

  currentTech(): Tech | null {
    return this.research ? TECHS[this.research] : null;
  }

  techAvailable(id: string): boolean {
    const t = TECHS[id];
    return !!t && !this.researched.has(id) && t.prereq.every((p) => this.researched.has(p));
  }

  setResearch(id: string | null): boolean {
    if (id !== null && !this.techAvailable(id)) return false;
    this.research = id;
    return true;
  }

  addResearchUnit(id: string) {
    const t = TECHS[id];
    if (!t || this.researched.has(id)) return;
    this.researchUnits[id] = (this.researchUnits[id] ?? 0) + 1;
    if (this.researchUnits[id] >= t.count) this.completeResearch(id);
  }

  completeResearch(id: string) {
    const t = TECHS[id];
    this.researched.add(id);
    for (const r of t.unlocks) this.unlocked.add(r);
    delete this.researchUnits[id];
    if (this.research === id) this.research = null;
    this.events.push(`研究完成：${t.name}！`);
  }

  goalDone(goal: Goal): boolean {
    if (goal.tech === '*') return Object.keys(TECHS).every((t) => this.researched.has(t));
    if (goal.tech) return this.researched.has(goal.tech);
    return (this.produced[goal.item!] ?? 0) >= goal.count!;
  }

  /** Progress (0..1) toward a goal. */
  goalProgress(goal: Goal): number {
    if (goal.tech === '*') return this.researched.size / Object.keys(TECHS).length;
    if (goal.tech) return this.researched.has(goal.tech) ? 1 : (this.researchUnits[goal.tech] ?? 0) / TECHS[goal.tech].count;
    return Math.min(1, (this.produced[goal.item!] ?? 0) / goal.count!);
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
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        if (this.entityAt(x + dx, y + dy)) return '位置被占用';
      }
    }
    if (def.miningArea) {
      const off = (def.miningArea - size) / 2;
      let hasOre = false;
      for (let dy = 0; dy < def.miningArea && !hasOre; dy++) {
        for (let dx = 0; dx < def.miningArea && !hasOre; dx++) {
          if (this.world.resourceAmount(x - off + dx, y - off + dy) > 0) hasOre = true;
        }
      }
      if (!hasOre) return '采矿机必须放在矿上';
    }
    return null;
  }

  // ------------------------------------------------------------ commands

  /** Place an entity with top-left at (x, y). Returns the entity or an error message. */
  place(type: EntityType, x: number, y: number, dir: Dir, useItem = true): Entity | string {
    const err = this.canPlace(type, x, y, useItem);
    if (err) return err;
    if (useItem) this.player.remove(type, 1);
    const e = createEntity(type, this.nextId++, x, y, ENTITIES[type].rotatable ? dir : 0);
    this.addEntity(e);
    return e;
  }

  addEntity(e: Entity) {
    this.entities.set(e.id, e);
    for (let dy = 0; dy < e.size; dy++) for (let dx = 0; dx < e.size; dx++) this.grid.set(gridKey(e.x + dx, e.y + dy), e);
    this.nextId = Math.max(this.nextId, e.id + 1);
    e.sim = this;
    if (ENTITIES[e.type].power) this.power.dirty = true;
  }

  /** Remove an entity, returning it and its contents to the player. */
  remove(e: Entity): void {
    this.entities.delete(e.id);
    for (let dy = 0; dy < e.size; dy++) for (let dx = 0; dx < e.size; dx++) this.grid.delete(gridKey(e.x + dx, e.y + dy));
    if (ENTITIES[e.type].power) this.power.dirty = true;
    e.sim = null;
    e.net = null;
    const refund = { ...e.contents() };
    refund[e.type] = (refund[e.type] ?? 0) + 1;
    this.giveToPlayer(refund);
  }

  rotate(e: Entity, dir?: Dir) {
    if (!ENTITIES[e.type].rotatable) return;
    e.dir = dir ?? (((e.dir + 1) % 4) as Dir);
  }

  setRecipe(e: Assembler, recipe: string | null) {
    if (recipe !== null && !this.isUnlocked(recipe)) return;
    this.giveToPlayer(e.setRecipe(recipe));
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
      slot === 'fuel' && (e instanceof Furnace || e instanceof BurnerDrill || e instanceof Generator)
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
    this.player.items.clear();
    for (const [id, n] of plan.remaining) if (n > 0) this.player.items.set(id, n);
    this.craftQueue.push(...plan.jobs);
    return true;
  }

  /** How many times a recipe could be hand-crafted right now (capped). */
  craftableCount(recipeId: string, cap = 99): number {
    let lo = 0;
    let hi = cap;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (planCraft(this.player.items, recipeId, mid, this.unlocked)) lo = mid;
      else hi = mid - 1;
    }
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
    if (this.world.resourceAmount(x, y) <= 0 || this.entityAt(x, y)) return false;
    this.manual = { x, y, progress: 0 };
    return true;
  }

  // ------------------------------------------------------------ simulation

  update() {
    this.tick++;
    if (this.power.dirty) this.power.rebuild(this.entities.values());
    for (const e of this.entities.values()) e.update(this);
    this.power.tick();
    this.updateCrafting();
    this.updateManualMining();
  }

  private updateCrafting() {
    const job = this.craftQueue[0];
    if (!job) return;
    if (--job.ticks > 0) return;
    this.craftQueue.shift();
    this.giveToPlayer(job.give);
    const r = RECIPES[job.recipe];
    for (const [id, n] of Object.entries(r.out)) this.recordProduced(id, n);
  }

  private updateManualMining() {
    const m = this.manual;
    if (!m) return;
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
  }
}
