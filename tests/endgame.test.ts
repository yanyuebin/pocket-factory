import { describe, expect, it } from 'vitest';
import { BALANCE, GOALS, OIL_CODE } from '../src/core/data';
import type { Dir, EntityType } from '../src/core/data';
import { Assembler, Chest, Entity, Generator, Pumpjack, RocketSilo } from '../src/core/entities';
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

/** Pole at (px, py) plus a fuelled generator with top-left (gx, gy). */
function power(g: Game, px: number, py: number, gx: number, gy: number) {
  put(g, 'pole', px, py);
  const gen = put<Generator>(g, 'generator', gx, gy);
  for (let i = 0; i < 20; i++) gen.insert('coal');
}

describe('oil', () => {
  it('spawns guaranteed wells north of spawn that only pumpjacks can use', () => {
    const g = new Game(SEED);
    expect(g.world.resourceCode(-3, -24)).toBe(OIL_CODE);
    expect(g.world.resourceItem(-3, -24)).toBe('crude-oil');
    expect(g.setManualMine(-3, -24)).toBe(false);
    expect(g.place('burner-drill', -3, -24, 0, false)).toBe('采矿机必须放在矿上');
    expect(g.place('pumpjack', 10, 10, 0, false)).toBe('抽油机必须放在原油井上');
  });

  it('a powered pumpjack outputs crude oil', () => {
    const g = new Game(SEED);
    const pj = put<Pumpjack>(g, 'pumpjack', -4, -25, 1); // covers (-3,-24)
    const chest = put<Chest>(g, 'chest', -1, -24); // output tile east: (x+3, y+1)
    power(g, -5, -27, -8, -30);
    run(g, 5.1);
    expect(pj.status).toBe('working');
    expect(chest.inv.count('crude-oil')).toBeGreaterThanOrEqual(4);
  });
});

describe('oil processing machines', () => {
  it('only accept recipes of their own category', () => {
    const g = new Game(SEED);
    g.completeResearch('oil-processing');
    const ref = put<Assembler>(g, 'refinery', 0, 0);
    const chem = put<Assembler>(g, 'chemical-plant', 4, 0);
    const asm = put<Assembler>(g, 'assembler', 8, 0);
    g.setRecipe(ref, 'plastic');
    g.setRecipe(chem, 'oil-processing');
    g.setRecipe(asm, 'plastic');
    expect([ref.recipe, chem.recipe, asm.recipe]).toEqual([null, null, null]);
    g.setRecipe(ref, 'oil-processing');
    g.setRecipe(chem, 'plastic');
    expect([ref.recipe, chem.recipe]).toEqual(['oil-processing', 'plastic']);
  });

  it('refines crude into petroleum and makes plastic', () => {
    const g = new Game(SEED);
    g.completeResearch('oil-processing');
    const ref = put<Assembler>(g, 'refinery', 0, 0);
    const chem = put<Assembler>(g, 'chemical-plant', 4, 0);
    power(g, 3, 4, 2, 5);
    g.setRecipe(ref, 'oil-processing');
    g.setRecipe(chem, 'plastic');
    for (let i = 0; i < 4; i++) ref.insert('crude-oil');
    for (const it of ['petroleum', 'petroleum', 'coal']) chem.insert(it);
    run(g, 6);
    expect(ref.output).toEqual({ item: 'petroleum', count: 3 });
    expect(chem.output).toEqual({ item: 'plastic', count: 2 });
  });

  it('gates the endgame tech tree', () => {
    const g = new Game(SEED);
    expect(g.techAvailable('oil-processing')).toBe(false);
    g.completeResearch('logistic-science');
    g.completeResearch('steel-processing');
    expect(g.techAvailable('oil-processing')).toBe(true);
    expect(g.techAvailable('rocket-silo')).toBe(false);
  });
});

describe('rocket silo', () => {
  it('builds 20 parts, launches and wins the game', () => {
    const g = new Game(SEED);
    const silo = put<RocketSilo>(g, 'rocket-silo', 0, 0);
    power(g, 6, 2, 7, 3);
    expect(g.launchRocket(silo)).toBe(false);
    for (let p = 0; p < BALANCE.rocketParts; p++) {
      for (const it of ['lds', 'rocket-fuel', 'rcu']) expect(silo.insert(it)).toBe(true);
      run(g, BALANCE.rocketPartTime + 0.1);
    }
    expect(silo.parts).toBe(BALANCE.rocketParts);
    expect(silo.status).toBe('rocket-ready');
    expect(silo.canAccept('lds')).toBe(true);
    const launchGoal = GOALS.find((x) => x.launch)!;
    expect(g.goalProgress(launchGoal)).toBe(1);
    expect(g.goalDone(launchGoal)).toBe(false);
    expect(g.launchRocket(silo)).toBe(true);
    expect([g.launches, g.victory, silo.parts]).toEqual([1, true, 0]);
    expect(g.goalDone(launchGoal)).toBe(true);
    run(g, 1);
    expect(silo.launchTicks).toBeGreaterThan(0);

    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    expect(copy.launches).toBe(1);
    expect((copy.entityAt(0, 0) as RocketSilo).launchTicks).toBe(silo.launchTicks);
  });

  it('solid fuel and rocket fuel burn in generators', () => {
    const g = new Game(SEED);
    const gen = put<Generator>(g, 'generator', 0, 0);
    expect(gen.insert('solid-fuel')).toBe(true);
    expect(gen.canAccept('rocket-fuel')).toBe(false); // one fuel type per slot
  });
});
