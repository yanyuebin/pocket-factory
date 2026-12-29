import { describe, expect, it } from 'vitest';
import type { Dir, EntityType } from '../src/core/data';
import { Assembler, Belt, Chest, Entity, Furnace, Generator, Inserter, Underground } from '../src/core/entities';
import { Game } from '../src/core/game';
import { deserialize, serialize } from '../src/core/save';

const SEED = 12345;
const E = 1, S = 2;

function run(g: Game, seconds: number) {
  for (let i = 0; i < Math.round(seconds * 60); i++) g.update();
}

function put<T extends Entity = Entity>(g: Game, type: EntityType, x: number, y: number, dir: Dir = 0): T {
  const e = g.place(type, x, y, dir, false);
  if (typeof e === 'string') throw new Error(`place ${type} at ${x},${y}: ${e}`);
  return e as T;
}

/** Pole at (px, py) and a fuelled generator with top-left (gx, gy). */
function power(g: Game, px: number, py: number, gx: number, gy: number) {
  put(g, 'pole', px, py);
  const gen = put<Generator>(g, 'generator', gx, gy);
  for (let i = 0; i < 20; i++) gen.insert('coal');
}

/** Tiles an item travels in `seconds` along a straight line of `type` belts. */
function travel(type: EntityType, seconds: number, buildReversed = false): number {
  const g = new Game(SEED);
  const belts: Belt[] = [];
  for (let x = 0; x < 30; x++) belts.push(put<Belt>(g, type, buildReversed ? 29 - x : x, 0, E));
  if (buildReversed) belts.reverse();
  belts[0].insertAt('coal', 0, 0);
  run(g, seconds);
  const i = belts.findIndex((b) => b.items.length);
  return i + belts[i].items[0].pos;
}

describe('belt tiers', () => {
  it('fast and express belts are 2x and 3x faster', () => {
    expect(travel('belt', 2)).toBeCloseTo(3.75, 0);
    expect(travel('fast-belt', 2)).toBeCloseTo(7.5, 0);
    expect(travel('express-belt', 2)).toBeCloseTo(11.25, 0);
  });

  it('belt speed does not depend on the order belts were built in', () => {
    expect(travel('express-belt', 2, true)).toBeCloseTo(travel('express-belt', 2), 5);
  });

  it('undergrounds only pair with the same tier and respect its range', () => {
    const g = new Game(SEED);
    const a = put<Underground>(g, 'fast-underground', 0, 0, E);
    const b = put<Underground>(g, 'fast-underground', 7, 0, E);
    expect(a.partner).toBe(b.id);
    const c = put<Underground>(g, 'underground', 0, 2, E);
    const d = put<Underground>(g, 'fast-underground', 3, 2, E);
    expect([c.partner, d.mode]).toEqual([null, 'in']);
    const e = put<Underground>(g, 'express-underground', 0, 4, E);
    const f = put<Underground>(g, 'express-underground', 9, 4, E);
    expect(e.partner).toBe(f.id);
  });
});

describe('inserter variants', () => {
  it('long-handed inserters reach two tiles', () => {
    const g = new Game(SEED);
    power(g, 2, 2, 3, 3);
    const src = put<Chest>(g, 'chest', 0, 0);
    put(g, 'long-inserter', 2, 0, E); // picks from (0,0), drops into (4,0)
    const dst = put<Chest>(g, 'chest', 4, 0);
    src.insert('coal');
    run(g, 2);
    expect(dst.inv.count('coal')).toBe(1);
  });

  it('filter inserters only move the chosen item', () => {
    const g = new Game(SEED);
    power(g, 1, 2, 2, 3);
    const src = put<Chest>(g, 'chest', 0, 0);
    const ins = put<Inserter>(g, 'filter-inserter', 1, 0, E);
    const dst = put<Chest>(g, 'chest', 2, 0);
    for (const it of ['coal', 'stone', 'coal', 'stone']) src.insert(it);
    run(g, 1);
    expect(ins.status).toBe('no-recipe');
    g.setFilter(ins, 'stone');
    run(g, 3);
    expect(dst.inv.toJSON()).toEqual({ stone: 2 });
  });

  it('stack inserters move several items per swing', () => {
    const g = new Game(SEED);
    power(g, 1, 2, 2, 3);
    const a = put<Chest>(g, 'chest', 0, 0);
    put(g, 'stack-inserter', 1, 0, E);
    const b = put<Chest>(g, 'chest', 2, 0);
    for (let i = 0; i < 20; i++) a.insert('iron-plate');
    run(g, 0.5); // one swing (12 ticks each way)
    expect(b.inv.count('iron-plate')).toBe(4);
  });
});

describe('chest limit', () => {
  it('stops inserters once the limited slots are full', () => {
    const g = new Game(SEED);
    const src = put<Chest>(g, 'chest', 0, 0);
    put(g, 'inserter', 1, 0, E);
    const dst = put<Chest>(g, 'chest', 2, 0);
    g.setChestLimit(dst, 1);
    for (let i = 0; i < 16; i++) src.insert('stone'); // stone stacks to 50
    for (let i = 0; i < 4; i++) src.insert('coal');
    run(g, 30);
    expect(dst.inv.usedSlots()).toBe(1);
    expect(dst.canAccept('coal')).toBe(false);
  });
});

describe('furnace and assembler tiers', () => {
  it('steel furnaces smelt twice as fast; electric furnaces need power, not fuel', () => {
    const g = new Game(SEED);
    const stone = put<Furnace>(g, 'furnace', 0, 0);
    const steel = put<Furnace>(g, 'steel-furnace', 3, 0);
    const elec = put<Furnace>(g, 'electric-furnace', 6, 0);
    for (const f of [stone, steel, elec]) for (let i = 0; i < 10; i++) f.insert('iron-ore');
    stone.insert('coal');
    steel.insert('coal');
    expect(elec.canAccept('coal')).toBe(false);
    run(g, 7);
    expect(elec.status).toBe('disconnected');
    power(g, 7, 4, 8, 5);
    run(g, 6.5);
    expect(stone.output.count).toBe(4);
    expect(steel.output.count).toBe(8);
    expect(elec.output.count).toBe(4);
  });

  it('assembler 3 crafts 2.5x faster than assembler 1', () => {
    const g = new Game(SEED);
    power(g, 3, 4, 2, 5);
    const a1 = put<Assembler>(g, 'assembler', 0, 0);
    const a3 = put<Assembler>(g, 'assembler-3', 4, 0);
    for (const a of [a1, a3]) {
      g.setRecipe(a, 'copper-cable');
      a.insert('copper-plate');
    }
    run(g, 0.45);
    expect([a1.output.count, a3.output.count]).toEqual([0, 2]);
  });

  it('blueprints and saves keep filters and chest limits', () => {
    const g = new Game(SEED);
    const ins = put<Inserter>(g, 'filter-inserter', 0, 0, S);
    g.setFilter(ins, 'coal');
    const c = put<Chest>(g, 'chest', 0, 1);
    g.setChestLimit(c, 3);
    const bp = g.createBlueprint(0, 0, 0, 1)!;
    expect(bp.entities).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'filter-inserter', filter: 'coal' }), expect.objectContaining({ type: 'chest', limit: 3 })]),
    );
    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    expect((copy.entityAt(0, 0) as Inserter).filter).toBe('coal');
    expect((copy.entityAt(0, 1) as Chest).limit).toBe(3);
  });
});
