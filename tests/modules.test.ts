import { describe, expect, it } from 'vitest';
import { BALANCE, GOALS, TECHS } from '../src/core/data';
import type { Dir, EntityType } from '../src/core/data';
import { Assembler, Beacon, Chest, ElectricDrill, Entity, Generator, Lab, RocketSilo } from '../src/core/entities';
import { Game } from '../src/core/game';
import { deserialize, serialize } from '../src/core/save';

const SEED = 12345;

function run(g: Game, seconds: number) {
  for (let i = 0; i < Math.round(seconds * 60); i++) g.update();
}

function put<T extends Entity = Entity>(g: Game, type: EntityType, x: number, y: number, dir: Dir = 0): T {
  const e = g.place(type, x, y, dir, false);
  if (typeof e === 'string') throw new Error(`place ${type} at ${x},${y}: ${e}`);
  return e as T;
}

function power(g: Game, px: number, py: number, gx: number, gy: number) {
  put(g, 'pole', px, py);
  const gen = put<Generator>(g, 'generator', gx, gy);
  for (let i = 0; i < 20; i++) gen.insert('coal');
}

function withModules<T extends Entity>(g: Game, e: T, ...mods: string[]): T {
  for (const m of mods) {
    g.player.add(m, 1);
    expect(g.insertModule(e, m)).toBeNull();
  }
  return e;
}

/** Powered assembler of `type` making `recipe`, fed by hand. */
function machine(type: EntityType, recipe: string, ...mods: string[]) {
  const g = new Game(SEED);
  const asm = put<Assembler>(g, type, 0, 0);
  power(g, 3, 1, 4, 0);
  g.setRecipe(asm, recipe);
  withModules(g, asm, ...mods);
  return { g, asm };
}

/** Feed exactly `crafts` worth of iron plates, run until done, return how many outputs came out. */
function craftGears(g: Game, asm: Assembler, crafts: number): number {
  let fed = 0;
  let out = 0;
  for (let t = 0; t < crafts * 120 + 600; t++) {
    while (fed < crafts * 2 && asm.insert('iron-plate')) fed++;
    g.update();
    while (asm.takeOutput(() => true)) out++;
  }
  return out;
}

describe('modules', () => {
  it('speed modules craft faster and draw more power; efficiency modules save power (min 20%)', () => {
    const plain = machine('assembler-2', 'iron-gear');
    const fast = machine('assembler-2', 'iron-gear', 'speed-module-3', 'speed-module-3');
    const eco = machine('assembler-2', 'iron-gear', 'efficiency-module-3', 'efficiency-module-3');
    for (const m of [plain, fast, eco]) {
      m.asm.insert('iron-plate');
      m.asm.insert('iron-plate');
      run(m.g, 0.2);
    }
    expect(fast.asm.progress / plain.asm.progress).toBeCloseTo(2);
    expect(eco.asm.progress).toBeCloseTo(plain.asm.progress);
    expect(plain.asm.net!.lastDemand).toBeCloseTo(150e3);
    expect(fast.asm.net!.lastDemand).toBeCloseTo(150e3 * 2.4);
    expect(eco.asm.net!.lastDemand).toBeCloseTo(150e3 * 0.2);
  });

  it('productivity modules give bonus output, but only for intermediate products', () => {
    const prod = ['productivity-module-3', 'productivity-module-3', 'productivity-module-3', 'productivity-module-3'];
    const gears = machine('assembler-3', 'iron-gear', ...prod);
    expect(craftGears(gears.g, gears.asm, 10)).toBe(14);
    expect(gears.g.produced['iron-gear']).toBe(14);

    const chests = machine('assembler-3', 'chest', ...prod);
    const plain = machine('assembler-3', 'chest');
    for (const m of [chests, plain]) {
      for (let i = 0; i < 8; i++) m.asm.insert('iron-plate');
      run(m.g, 0.2);
    }
    // Not an intermediate: no bonus and no speed penalty either.
    expect(chests.asm.progress).toBeCloseTo(plain.asm.progress);
    expect(chests.asm.effects(false).prod).toBe(0);
  });

  it('is limited by slots, refunded on removal, kept by upgrades and saved', () => {
    const g = new Game(SEED);
    const asm = put<Assembler>(g, 'assembler-2', 0, 0);
    const a1 = put<Assembler>(g, 'assembler', 5, 0);
    withModules(g, asm, 'speed-module', 'efficiency-module');
    g.player.add('speed-module', 1);
    expect(g.insertModule(asm, 'speed-module')).toMatch('已满');
    expect(g.insertModule(a1, 'speed-module')).toMatch('没有模块槽');
    expect(g.replaceEntity(asm, 'assembler')).not.toBeNull(); // no assembler in the backpack
    g.player.add('assembler-3', 1);
    expect(g.replaceEntity(asm, 'assembler-3')).toBeNull();
    const up = g.entityAt(0, 0)!;
    expect(up.modules).toEqual(['speed-module', 'efficiency-module']);
    expect(g.insertModule(up, 'speed-module')).toBeNull();
    expect(g.replaceEntity(up, 'assembler-2')).toMatch('模块槽不够');

    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    expect(copy.entityAt(0, 0)!.modules).toEqual(['speed-module', 'efficiency-module', 'speed-module']);

    expect(g.remove(up)).toBe(true);
    expect(g.player.count('speed-module')).toBe(2);
    expect(g.player.count('efficiency-module')).toBe(1);
  });

  it('blueprints carry module requests that the construction drone fills from the backpack', () => {
    const g = new Game(SEED);
    const asm = withModules(g, put<Assembler>(g, 'assembler-2', 0, 0), 'speed-module', 'speed-module');
    const bp = g.createBlueprint(0, 0, 0, 0)!;
    expect(bp.entities[0].modules).toEqual(['speed-module', 'speed-module']);
    g.pasteBlueprint(bp, 10, 0);
    expect(g.ghostNeeds()).toEqual({ 'assembler-2': 1, 'speed-module': 2 });
    g.player.add('assembler-2', 1);
    g.player.add('speed-module', 1);
    run(g, 0.2);
    expect(g.entityAt(10, 0)!.modules).toEqual(['speed-module']);
    expect(asm.modules).toHaveLength(2);
  });

  it('speeds up labs and drills; drill productivity mines extra ore without depleting the patch', () => {
    const g = new Game(SEED);
    const drill = put<ElectricDrill>(g, 'electric-drill', -7, -9, 1);
    const chest = put<Chest>(g, 'chest', -4, -8);
    power(g, -4, -6, -3, -5);
    g.techLevels['mining-productivity-inf'] = 10; // +100%
    const before = ore(g);
    run(g, 20);
    const mined = before - ore(g);
    expect(mined).toBeGreaterThan(5);
    // Every mined ore came out twice (some copies may still be waiting in the drill).
    expect(chest.inv.count('iron-ore') + (drill.contents()['iron-ore'] ?? 0)).toBe(mined * 2);
    expect(drill.status).toBe('working');
  });

  it('labs accept the new science packs', () => {
    const g = new Game(SEED);
    const lab = put<Lab>(g, 'lab', 0, 0);
    for (const p of ['purple-science', 'yellow-science', 'white-science']) expect(lab.insert(p)).toBe(true);
  });
});

function ore(g: Game): number {
  let n = 0;
  for (let y = -11; y <= -5; y++) for (let x = -9; x <= -3; x++) if (g.world.resourceItem(x, y) === 'iron-ore') n += g.world.resourceAmount(x, y);
  return n;
}

describe('beacons', () => {
  it('share half of their speed/efficiency module effects with machines in range while powered', () => {
    const g = new Game(SEED);
    const asm = put<Assembler>(g, 'assembler-2', 0, 0);
    const far = put<Assembler>(g, 'assembler-2', 10, 0);
    const b = put<Beacon>(g, 'beacon', 3, 0);
    put(g, 'pole', 3, 3);
    const gen = put<Generator>(g, 'generator', 3, 4);
    g.player.add('productivity-module', 1);
    expect(g.insertModule(b, 'productivity-module')).toMatch('产能');
    withModules(g, b, 'speed-module-3', 'speed-module-3');
    run(g, 0.1);
    expect([b.active, asm.effects().speed]).toEqual([false, 1]); // no power yet
    for (let i = 0; i < 20; i++) gen.insert('coal');
    run(g, 0.1);
    expect(b.active).toBe(true);
    expect(asm.effects().speed).toBeCloseTo(1.5);
    expect(asm.effects().energy).toBeCloseTo(1.7);
    expect(far.effects().speed).toBe(1);
    expect(g.beaconsAffecting(asm)).toEqual([b]);

    const b2 = withModules(g, put<Beacon>(g, 'beacon', 0, 3), 'efficiency-module-3');
    run(g, 0.1);
    expect(asm.effects().energy).toBeCloseTo(1.45); // effects stack
    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    copy.update();
    copy.update();
    expect(copy.entityAt(0, 0)!.effects().energy).toBeCloseTo(1.45);

    expect(g.removeModule(b, 0)).toBe(true);
    expect(asm.effects().speed).toBeCloseTo(1.25);
    expect(g.remove(b2)).toBe(true);
    expect(asm.effects().energy).toBeCloseTo(1.35);
  });
});

describe('infinite research', () => {
  it('levels up repeatedly with growing cost and keeps researching', () => {
    const g = new Game(SEED);
    const id = 'mining-productivity-inf';
    expect(g.techAvailable(id)).toBe(false);
    for (const p of TECHS[id].prereq) g.queueResearch(p);
    for (const t of [...g.researchQueue, g.research!]) g.completeResearch(t);
    expect(g.setResearch(id)).toBe(true);
    expect(g.techCount(id)).toBe(100);
    for (let i = 0; i < 100; i++) g.addResearchUnit(id);
    expect([g.techLevel(id), g.research, g.techCount(id)]).toEqual([1, id, 200]);
    expect(g.miningProductivity()).toBeCloseTo(0.1);
    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    expect(copy.techLevel(id)).toBe(1);
  });

  it('does not count toward "complete all research"', () => {
    const g = new Game(SEED);
    for (const t of Object.values(TECHS)) if (!t.infinite) g.completeResearch(t.id);
    expect(g.goalDone(GOALS.find((x) => x.tech === '*')!)).toBe(true);
  });
});

describe('satellite', () => {
  it('returns 1000 space science packs per launch and can launch automatically', () => {
    const g = new Game(SEED);
    const silo = put<RocketSilo>(g, 'rocket-silo', 0, 0);
    expect(silo.insert('satellite')).toBe(true);
    expect(silo.canAccept('satellite')).toBe(false);
    silo.parts = BALANCE.rocketParts;
    silo.autoLaunch = true;
    g.update();
    expect([g.launches, silo.satellite, silo.output.count]).toEqual([1, false, 1000]);
    expect(g.produced['white-science']).toBe(1000);
    expect(silo.takeOutput(() => true)).toBe('white-science');

    // Output slot holds 2000: a third launch waits until packs are taken out.
    silo.output.count = 2000;
    silo.launchTicks = 0;
    silo.parts = BALANCE.rocketParts;
    silo.insert('satellite');
    run(g, 0.1);
    expect(g.launches).toBe(1);
    expect(silo.status).toBe('rocket-ready');
    expect(g.launchRocket(silo)).toBe(false);
    for (let i = 0; i < 1000; i++) silo.takeOutput(() => true);
    run(g, 0.1);
    expect(g.launches).toBe(2);
  });
});
