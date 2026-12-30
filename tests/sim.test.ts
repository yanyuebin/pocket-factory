import { describe, expect, it } from 'vitest';
import { Assembler, Belt, BurnerDrill, Chest, Furnace, Generator, Inserter } from '../src/core/entities';
import { Game } from '../src/core/game';
import { Inventory } from '../src/core/inventory';
import { deserialize, serialize } from '../src/core/save';
import type { Dir, EntityType } from '../src/core/data';

const SEED = 12345;

function run(g: Game, seconds: number) {
  for (let i = 0; i < seconds * 60; i++) g.update();
}

function put<T>(g: Game, type: EntityType, x: number, y: number, dir: Dir = 0): T {
  const e = g.place(type, x, y, dir, false);
  if (typeof e === 'string') throw new Error(`place ${type} at ${x},${y}: ${e}`);
  return e as T;
}

/** Find an empty, ore-free area far from spawn for logistics tests. */
const FREE_X = 0;
const FREE_Y = 0;

describe('world', () => {
  it('generates the same guaranteed starter patches for a seed', () => {
    const a = new Game(SEED).world;
    const b = new Game(SEED).world;
    expect(a.resourceItem(-6, -8)).toBe('iron-ore');
    expect(a.resourceItem(6, -8)).toBe('copper-ore');
    expect(a.resourceItem(-6, 8)).toBe('coal');
    expect(a.resourceItem(6, 8)).toBe('stone');
    expect(a.resourceItem(FREE_X, FREE_Y)).toBeNull();
    for (let x = 40; x < 140; x += 7) expect(a.resourceAmount(x, x)).toBe(b.resourceAmount(x, x));
  });

  it('depletes tiles when mined', () => {
    const w = new Game(SEED).world;
    const amount = w.resourceAmount(-6, -8);
    expect(w.mine(-6, -8)).toBe('iron-ore');
    expect(w.resourceAmount(-6, -8)).toBe(amount - 1);
  });
});

describe('inventory', () => {
  it('respects slot and stack limits', () => {
    const inv = new Inventory(2);
    expect(inv.add('coal', 120)).toBe(100); // 2 stacks of 50
    expect(inv.canAdd('stone', 1)).toBe(false);
    inv.remove('coal', 60);
    expect(inv.canAdd('stone', 50)).toBe(true);
  });
});

describe('placement', () => {
  it('rejects overlaps and drills without ore, and consumes items', () => {
    const g = Game.create(SEED);
    expect(g.place('furnace', 0, 0, 0)).toBeTypeOf('object');
    expect(g.player.count('furnace')).toBe(1);
    expect(g.place('furnace', 1, 1, 0)).toBe('位置被占用');
    expect(g.place('burner-drill', 3, 3, 0)).toBe('采矿机必须放在矿上');
    expect(g.place('belt', 5, 5, 0)).toMatch('背包里没有');
  });

  it('refunds the entity and its contents when removed', () => {
    const g = Game.create(SEED);
    const f = g.place('furnace', 0, 0, 0) as Furnace;
    g.transferToEntity(f, 'coal', 4);
    expect(g.player.count('coal')).toBe(6);
    g.remove(f);
    expect(g.player.count('coal')).toBe(10);
    expect(g.player.count('furnace')).toBe(2);
    expect(g.entityAt(0, 0)).toBeUndefined();
  });
});

describe('production chain', () => {
  it('burner drill feeds a furnace that smelts iron plates', () => {
    const g = new Game(SEED);
    // Drill on the iron patch facing east; output tile is (x+2, y) = the furnace.
    const drill = put<BurnerDrill>(g, 'burner-drill', -7, -9, 1);
    const furnace = put<Furnace>(g, 'furnace', -5, -9);
    drill.insert('coal');
    furnace.insert('coal');
    run(g, 30);
    expect(g.produced['iron-ore']).toBeGreaterThanOrEqual(6);
    expect(furnace.output.item).toBe('iron-plate');
    expect(furnace.output.count).toBeGreaterThanOrEqual(5);
  });

  it('drill without fuel does nothing', () => {
    const g = new Game(SEED);
    const drill = put<BurnerDrill>(g, 'burner-drill', -7, -9, 1);
    run(g, 10);
    expect(drill.status).toBe('no-fuel');
    expect(g.produced['iron-ore']).toBeUndefined();
  });

  it('belts carry items and inserters move them into a chest', () => {
    const g = new Game(SEED);
    const first = put<Belt>(g, 'belt', 0, 0, 1);
    put<Belt>(g, 'belt', 1, 0, 1);
    put<Belt>(g, 'belt', 2, 0, 1);
    put<Inserter>(g, 'inserter', 3, 0, 1);
    const chest = put<Chest>(g, 'chest', 4, 0);
    for (let i = 0; i < 3; i++) expect(first.insert('iron-plate')).toBe(true);
    run(g, 8);
    expect(chest.inv.count('iron-plate')).toBe(3);
  });

  it('belts compress items and side-load into perpendicular belts', () => {
    const g = new Game(SEED);
    const side = put<Belt>(g, 'belt', 0, 0, 1); // east, feeding into (1,0)
    const main = put<Belt>(g, 'belt', 1, 0, 2); // south
    side.insert('coal');
    run(g, 1);
    expect(main.items.length).toBe(1);
    // A belt that points into nothing keeps at most 5 items compressed at spacing 0.25.
    const dead = put<Belt>(g, 'belt', 10, 10, 0);
    for (let i = 0; i < 10; i++) {
      dead.insert('coal');
      run(g, 0.2);
    }
    const positions = dead.items.map((i) => i.pos);
    expect(dead.items.length).toBeLessThanOrEqual(5);
    for (let i = 1; i < positions.length; i++) expect(positions[i] - positions[i - 1]).toBeGreaterThanOrEqual(0.249);
  });

  it('inserters only pick items the target can accept', () => {
    const g = new Game(SEED);
    const chest = put<Chest>(g, 'chest', 0, 0);
    chest.insert('iron-plate');
    chest.insert('iron-ore');
    put<Inserter>(g, 'inserter', 1, 0, 1);
    const furnace = put<Furnace>(g, 'furnace', 2, 0);
    run(g, 3);
    expect(furnace.contents()).toEqual({ 'iron-ore': 1 });
    expect(chest.inv.count('iron-plate')).toBe(1);
  });

  it('assembler crafts gears from inserted plates when powered', () => {
    const g = new Game(SEED);
    const src = put<Chest>(g, 'chest', 0, 1);
    for (let i = 0; i < 10; i++) src.insert('iron-plate');
    put<Inserter>(g, 'inserter', 1, 1, 1);
    const asm = put<Assembler>(g, 'assembler', 2, 0);
    g.setRecipe(asm, 'iron-gear');
    put<Inserter>(g, 'inserter', 5, 1, 1);
    const dst = put<Chest>(g, 'chest', 6, 1);
    run(g, 5);
    expect(asm.status).toBe('disconnected');
    put(g, 'pole', 3, 4);
    put<Generator>(g, 'generator', 2, 5).insert('coal');
    run(g, 20);
    expect(dst.inv.count('iron-gear')).toBe(5);
    expect(g.produced['iron-gear']).toBe(5);
  });
});

describe('hand crafting', () => {
  it('recursively crafts intermediates', () => {
    const g = new Game(SEED);
    g.player.add('iron-plate', 10);
    expect(g.craft('belt')).toBe(true);
    expect(g.player.count('iron-plate')).toBe(7);
    run(g, 2);
    expect(g.player.count('belt')).toBe(2);
    expect(g.player.count('iron-gear')).toBe(0);
  });

  it('keeps surplus intermediates and refuses impossible crafts', () => {
    const g = new Game(SEED);
    g.player.add('iron-plate', 1);
    g.player.add('copper-plate', 2);
    expect(g.craft('circuit')).toBe(true);
    run(g, 3);
    expect(g.player.count('circuit')).toBe(1);
    expect(g.player.count('copper-cable')).toBe(1);
    expect(g.craft('circuit')).toBe(false);
    expect(g.craftableCount('iron-gear')).toBe(0);
  });

  it('cancel refunds reserved base materials', () => {
    const g = new Game(SEED);
    g.player.add('iron-plate', 5);
    g.player.add('copper-plate', 3);
    expect(g.craft('inserter')).toBe(true);
    g.cancelCrafting();
    expect(g.player.toJSON()).toEqual({ 'iron-plate': 5, 'copper-plate': 3 });
  });

  it('manual mining adds ore to the player', () => {
    const g = new Game(SEED);
    expect(g.setManualMine(6, 8)).toBe(true);
    run(g, 3.1);
    expect(g.player.count('stone')).toBe(3);
  });

  it('one tap mines a batch of 10, then stops', () => {
    const g = new Game(SEED);
    g.setManualMine(6, 8);
    run(g, 15);
    expect(g.player.count('stone')).toBe(10);
    expect(g.manual).toBeNull();
    expect(g.events.some((e) => e.startsWith('采集完成'))).toBe(true);
  });

  it('never destroys items when the backpack is full', () => {
    const g = new Game(SEED);
    g.player.slots = 2;
    g.player.add('iron-plate', 2);
    expect(g.craft('iron-gear')).toBe(true);
    g.player.add('coal', 100); // both slots full
    run(g, 2);
    expect(g.craftQueue).toHaveLength(1); // finished gear waits instead of vanishing
    expect(g.events).toContain('背包已满，手工制造已暂停');
    g.player.remove('coal', 50);
    run(g, 0.1);
    expect(g.player.count('iron-gear')).toBe(1);

    const chest = put<Chest>(g, 'chest', 0, 0);
    for (let i = 0; i < 30; i++) chest.insert('stone');
    expect(g.remove(chest)).toBe(false);
    expect(g.entityAt(0, 0)).toBe(chest);
    expect(chest.inv.count('stone')).toBe(30);
  });
});

describe('save / load', () => {
  it('round-trips state and stays deterministic', () => {
    const g = Game.create(SEED);
    const drill = put<BurnerDrill>(g, 'burner-drill', -7, -9, 1);
    put<Furnace>(g, 'furnace', -5, -9);
    drill.insert('coal');
    (g.entityAt(-5, -9) as Furnace).insert('coal');
    const b = put<Belt>(g, 'belt', 0, 0, 1);
    b.insert('coal');
    g.craft('iron-gear', 2);
    run(g, 7);

    const json = JSON.parse(JSON.stringify(serialize(g)));
    const copy = deserialize(json);
    run(g, 10);
    run(copy, 10);
    const strip = (s: ReturnType<typeof serialize>) => ({ ...s, savedAt: 0 });
    expect(strip(serialize(copy))).toEqual(strip(serialize(g)));
  });
});
