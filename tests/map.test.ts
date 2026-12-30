import { describe, expect, it } from 'vitest';
import type { Dir, EntityType } from '../src/core/data';
import { Entity, Generator, Radar } from '../src/core/entities';
import { Game } from '../src/core/game';
import { deserialize, serialize } from '../src/core/save';
import { chunkKey, Terrain, tileKey } from '../src/core/world';

const SEED = 12345;

function run(g: Game, seconds: number) {
  for (let i = 0; i < Math.round(seconds * 60); i++) g.update();
}

function put<T extends Entity = Entity>(g: Game, type: EntityType, x: number, y: number, dir: Dir = 0): T {
  const e = g.place(type, x, y, dir, false);
  if (typeof e === 'string') throw new Error(`place ${type} at ${x},${y}: ${e}`);
  return e as T;
}

/** Force a rectangle to plain land so a test layout doesn't depend on generated terrain. */
function clearLand(g: Game, x0: number, y0: number, x1: number, y1: number) {
  const keys: string[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) keys.push(tileKey(x, y));
  g.world.loadCleared(keys);
}

/** Powered radar with top-left (x, y). */
function radarAt(g: Game, x: number, y: number): Radar {
  clearLand(g, x, y, x + 6, y + 3);
  const r = put<Radar>(g, 'radar', x, y);
  put(g, 'pole', x + 3, y);
  const gen = put<Generator>(g, 'generator', x + 4, y);
  for (let i = 0; i < 20; i++) gen.insert('coal');
  return r;
}

describe('map charting', () => {
  it('starts with the area around spawn charted; nothing can be built or planned beyond it', () => {
    const g = new Game(SEED);
    expect(g.isCharted(0, 0)).toBe(true);
    expect(g.isCharted(120, -90)).toBe(true);
    expect(g.isCharted(130, 0)).toBe(false);
    clearLand(g, 130, 0, 130, 0);
    expect(g.place('chest', 130, 0, 0, false)).toMatch('还没探索');
    expect(g.placeGhost({ type: 'chest', x: 130, y: 0, dir: 0 })).toBe(false);
    expect(g.setManualMine(130, 0)).toBe(false);
  });

  it('looking at the fog edge explores it one chunk at a time, only next to charted land', () => {
    const g = new Game(SEED);
    // Screen over chunks (4..5, 0): chunk 4 borders the start area, chunk 5 doesn't yet.
    const view = [140, 5, 180, 25] as const;
    expect(g.explore(...view)).toBe(true);
    expect(g.isCharted(140, 10)).toBe(true);
    expect(g.isCharted(170, 10)).toBe(false);
    expect(g.explore(...view)).toBe(true);
    expect(g.isCharted(170, 10)).toBe(true);
    expect(g.explore(...view)).toBe(false);
    // A view deep in the fog with nothing charted nearby explores nothing.
    expect(g.explore(1000, 1000, 1040, 1040)).toBe(false);
  });

  it('radars chart their surroundings while powered and slowly scan further out', () => {
    const g = new Game(SEED);
    const r = radarAt(g, 90, 0); // chunk (2, 0)
    expect(g.charted.has(chunkKey(5, 0))).toBe(false);
    run(g, 2);
    expect(r.status).toBe('working');
    expect(g.charted.has(chunkKey(5, 0))).toBe(true); // 3 chunks around the radar
    expect(g.charted.has(chunkKey(6, 0))).toBe(false);
    const before = g.charted.size;
    run(g, 21); // ~10 s per distant chunk at full power
    expect(g.charted.size).toBe(before + 2);

    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    expect(copy.charted.size).toBe(g.charted.size);
    expect((copy.entityAt(90, 0) as Radar).scan).toBeCloseTo(r.scan);
  });

  it('older saves chart the area around their buildings', () => {
    const g = new Game(SEED);
    const data = serialize(g);
    delete data.charted;
    data.entities.push({ id: 900, type: 'chest', x: 400, y: 400, dir: 0 });
    const old = deserialize(JSON.parse(JSON.stringify(data)));
    expect(old.isCharted(400, 400)).toBe(true);
    expect(old.isCharted(0, 0)).toBe(true);
    expect(old.isCharted(600, 600)).toBe(false);
  });
});

describe('cliffs', () => {
  it('block building and need cliff explosives (3x3 per blast, by hand or box)', () => {
    const g = new Game(SEED);
    let cliff: [number, number] | null = null;
    for (let r = 31; r < 96 && !cliff; r++) {
      for (let x = -r; x <= r && !cliff; x++) for (const y of [-r, r]) if (g.world.obstacle(x, y) === Terrain.Cliff) cliff = [x, y];
    }
    expect(cliff).not.toBeNull();
    const [cx, cy] = cliff!;
    expect(g.place('chest', cx, cy, 0, false)).toMatch('悬崖');
    expect(g.setManualMine(cx, cy)).toBe(false);
    expect(g.events[g.events.length - 1]).toMatch('悬崖炸药');
    expect(g.world.obstacle(cx, cy)).toBe(Terrain.Cliff);

    g.player.add('cliff-explosives', 2);
    g.setManualMine(cx, cy);
    expect(g.world.obstacle(cx, cy)).toBeNull();
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) expect(g.world.obstacle(cx + dx, cy + dy)).not.toBe(Terrain.Cliff);
    expect(g.player.count('cliff-explosives')).toBe(1);
    put(g, 'chest', cx, cy);

    // The box tool spends explosives on the cliffs it covers.
    let other: [number, number] | null = null;
    for (let r = 31; r < 96 && !other; r++) {
      for (let x = -r; x <= r && !other; x++) {
        for (const y of [-r, r]) if (g.world.obstacle(x, y) === Terrain.Cliff && Math.abs(x - cx) + Math.abs(y - cy) > 4) other = [x, y];
      }
    }
    const [ox, oy] = other!;
    g.deconstructArea(ox, oy, ox, oy);
    expect(g.world.obstacle(ox, oy)).toBeNull();
    expect(g.player.count('cliff-explosives')).toBe(0);
    expect(g.world.cleared.has(tileKey(ox, oy))).toBe(true);
  });
});
