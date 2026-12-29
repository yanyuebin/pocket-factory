import { describe, expect, it } from 'vitest';
import type { Dir, EntityType } from '../src/core/data';
import { Assembler, Chest, Entity } from '../src/core/entities';
import { Game } from '../src/core/game';
import { loadFromStorage, SAVE_KEY } from '../src/core/save';
import type { Storage } from '../src/core/save';
import { Terrain } from '../src/core/world';

const SEED = 12345;

function put<T extends Entity = Entity>(g: Game, type: EntityType, x: number, y: number, dir: Dir = 0): T {
  const e = g.place(type, x, y, dir, false);
  if (typeof e === 'string') throw new Error(`place ${type} at ${x},${y}: ${e}`);
  return e as T;
}

/** Fill every backpack slot with stone. */
function fillBackpack(g: Game) {
  g.player.add('stone', g.player.slots * 50);
  expect(g.player.canAdd('iron-plate', 1)).toBe(false);
}

function memoryStorage(data: Record<string, string>): Storage {
  return {
    getItem: (k) => data[k] ?? null,
    setItem: (k, v) => void (data[k] = v),
    removeItem: (k) => void delete data[k],
  };
}

describe('item conservation with a full backpack (QA F4–F7)', () => {
  it('box deconstruction keeps what does not fit and reports it once', () => {
    const g = new Game(SEED);
    for (let x = 0; x < 5; x++) put<Chest>(g, 'chest', x, 0).insert('coal');
    fillBackpack(g);
    g.events.length = 0;
    expect(g.deconstructArea(0, 0, 4, 0)).toEqual({ removed: 0, failed: 5, cleared: 0 });
    expect(g.entities.size).toBe(5);
    expect(g.events.length).toBeLessThanOrEqual(1);
  });

  it('upgrades are refused when the old building cannot be returned', () => {
    const g = new Game(SEED);
    const asm = put<Assembler>(g, 'assembler', 0, 0);
    g.player.add('assembler-2', 2); // using one still leaves that slot occupied
    g.player.add('stone', (g.player.slots - 1) * 50);
    expect(g.replaceEntity(asm, 'assembler-2')).toMatch('背包空间不足');
    expect(g.entityAt(0, 0)!.type).toBe('assembler');
    expect(g.player.count('assembler-2')).toBe(2);
  });

  it('modules stay in the machine when they cannot be taken out', () => {
    const g = new Game(SEED);
    const asm = put<Assembler>(g, 'assembler-2', 0, 0);
    g.player.add('speed-module', 1);
    g.insertModule(asm, 'speed-module');
    fillBackpack(g);
    expect(g.removeModule(asm, 0)).toBe(false);
    expect(asm.modules).toEqual(['speed-module']);
  });

  it('trees and rocks are not cleared if their drops do not fit', () => {
    const g = new Game(SEED);
    let tree: [number, number] | null = null;
    for (let r = 31; r < 90 && !tree; r++) for (let x = -r; x <= r && !tree; x++) if (g.world.obstacle(x, r) === Terrain.Tree) tree = [x, r];
    fillBackpack(g);
    expect(g.clearObstacle(tree![0], tree![1])).toBe(false);
    expect(g.world.obstacle(tree![0], tree![1])).toBe(Terrain.Tree);
  });
});

describe('save storage (QA B5)', () => {
  it('reports an unreadable save instead of treating it as missing', () => {
    expect(loadFromStorage(memoryStorage({}))).toBeNull();
    expect(() => loadFromStorage(memoryStorage({ [SAVE_KEY]: '{"version":1, broken' }))).toThrow();
  });
});

describe('ghost needs (QA D3)', () => {
  it('ask for cliff explosives when a planned building sits on a cliff', () => {
    const g = new Game(SEED);
    let cliff: [number, number] | null = null;
    for (let r = 31; r < 96 && !cliff; r++) for (let x = -r; x <= r && !cliff; x++) if (g.world.obstacle(x, r) === Terrain.Cliff) cliff = [x, r];
    expect(g.placeGhost({ type: 'chest', x: cliff![0], y: cliff![1], dir: 0 })).toBe(true);
    expect(g.ghostNeeds()).toEqual({ chest: 1, 'cliff-explosives': 1 });
  });
});
