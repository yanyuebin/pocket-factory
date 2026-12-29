import { describe, expect, it } from 'vitest';
import type { Dir, EntityType } from '../src/core/data';
import { Boiler, Entity, OffshorePump, SteamEngine } from '../src/core/entities';
import { Game } from '../src/core/game';
import { deserialize, serialize } from '../src/core/save';
import { Terrain } from '../src/core/world';

const SEED = 12345;

function run(g: Game, seconds: number) {
  for (let i = 0; i < Math.round(seconds * 60); i++) g.update();
}

function put<T extends Entity = Entity>(g: Game, type: EntityType, x: number, y: number, dir: Dir = 0): T {
  const e = g.place(type, x, y, dir, false);
  if (typeof e === 'string') throw new Error(`place ${type} at ${x},${y}: ${e}`);
  return e as T;
}

/** First land tile east of the starter lake on row y (the lake is west of spawn). */
function shore(g: Game, y: number): number {
  let x = -8;
  while (!g.world.isWater(x - 1, y)) x--;
  return x;
}

/** A tile with the given obstacle outside the cleared start area. */
function findObstacle(g: Game, kind: Terrain): [number, number] {
  for (let r = 31; r < 200; r++) {
    for (let x = -r; x <= r; x++) {
      for (const y of [-r, r]) if (g.world.obstacle(x, y) === kind) return [x, y];
    }
  }
  throw new Error('no obstacle found');
}

/** Offshore pump → boiler → two steam engines, with a pole. Returns the parts. */
function steamPlant(g: Game) {
  const y = 3;
  const px = shore(g, y);
  const pump = put<OffshorePump>(g, 'offshore-pump', px, y, 1); // asked to face east, auto-turns to the water
  const boiler = put<Boiler>(g, 'boiler', px + 1, y);
  const e1 = put<SteamEngine>(g, 'steam-engine', px + 3, y - 1);
  const e2 = put<SteamEngine>(g, 'steam-engine', px + 6, y - 1);
  put(g, 'pole', px + 5, y + 2);
  return { px, y, pump, boiler, e1, e2 };
}

describe('water', () => {
  it('has a starter lake; nothing can be built on water and pumps must touch it', () => {
    const g = new Game(SEED);
    const px = shore(g, 3);
    expect(g.world.isWater(px - 1, 3)).toBe(true);
    expect(g.world.resourceCode(px - 1, 3)).toBe(0);
    expect(g.place('chest', px - 1, 3, 0, false)).toBe('不能建在水上');
    expect(g.place('offshore-pump', px + 3, 3, 0, false)).toBe('抽水机必须紧挨水边');
    const pump = put<OffshorePump>(g, 'offshore-pump', px, 3, 1);
    expect(pump.dir).toBe(3);
    run(g, 0.1);
    expect(pump.water).toBeGreaterThan(0);
  });
});

describe('steam power', () => {
  it('pump → boiler → engines powers the grid, burning fuel only for steam that is used', () => {
    const g = new Game(SEED);
    const { px, y, boiler, e1, e2 } = steamPlant(g);
    for (let i = 0; i < 10; i++) boiler.insert('coal');
    run(g, 12);
    expect(boiler.status).toBe('idle'); // steam buffers full, nobody draws power
    expect(e1.steam).toBeGreaterThan(100);
    expect(e2.steam).toBeGreaterThan(100); // passed through the first engine
    const fuelLeft = () => boiler.burner.count * 4e6 + boiler.burner.energy;
    const idleFuel = fuelLeft();
    run(g, 5);
    expect(fuelLeft()).toBeCloseTo(idleFuel, -4);

    // An electric furnace smelting (180 kW).
    const f = put(g, 'electric-furnace', px + 3, y + 3);
    for (let i = 0; i < 10; i++) f.insert('iron-ore');
    run(g, 5);
    expect(f.status).toBe('working');
    expect(e1.net!.satisfaction).toBe(1);
    expect(e1.output + e2.output).toBeCloseTo(180e3, -3);
    // ~5 s × 180 kW of fuel burnt (within the slack of the steam buffers).
    expect(idleFuel - fuelLeft()).toBeGreaterThan(0.5e6);
    expect(e1.net!.generators).toHaveLength(2);
  });

  it('one boiler sustains two engines at full load (1.8 MW)', () => {
    const g = new Game(SEED);
    const { boiler, e1, e2 } = steamPlant(g);
    for (let i = 0; i < 50; i++) boiler.insert('coal');
    run(g, 2);
    // Drain both engines at full power; after the buffers run dry, steam must still keep up.
    let energy = 0;
    for (let t = 0; t < 1800; t++) {
      const w = e1.available() + e2.available();
      e1.supply(e1.available());
      e2.supply(e2.available());
      if (t >= 1200) energy += w;
      g.update();
    }
    expect(energy / 600).toBeGreaterThan(1.75e6);
  });
});

describe('trees and rocks', () => {
  it('block building until cleared by hand, the box tool or the construction drone', () => {
    const g = new Game(SEED);
    const [tx, ty] = findObstacle(g, Terrain.Tree);
    expect(g.place('chest', tx, ty, 0, false)).toMatch('有树或石头');
    expect(g.setManualMine(tx, ty)).toBe(true);
    run(g, 1);
    expect(g.player.count('wood')).toBe(4);
    expect(g.world.obstacle(tx, ty)).toBeNull();
    put(g, 'chest', tx, ty);

    const [rx, ry] = findObstacle(g, Terrain.Rock);
    expect(g.deconstructArea(rx, ry, rx, ry)).toEqual({ removed: 0, failed: 0, cleared: 1 });
    expect(g.player.count('stone')).toBe(20);

    const [hx, hy] = findObstacle(g, Terrain.Tree);
    g.placeGhost({ type: 'chest', x: hx, y: hy, dir: 0 });
    g.player.add('chest', 1);
    run(g, 0.2);
    expect(g.entityAt(hx, hy)?.type).toBe('chest');

    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    expect([copy.world.obstacle(tx, ty), copy.world.obstacle(rx, ry), copy.world.obstacle(hx, hy)]).toEqual([null, null, null]);
  });

  it('wood is fuel', () => {
    const g = new Game(SEED);
    const f = put(g, 'furnace', 0, 0);
    expect(f.insert('wood')).toBe(true);
  });
});

describe('older saves', () => {
  it('keep land (and ore) under existing buildings when terrain is added', () => {
    const g = new Game(SEED);
    const px = shore(g, 3);
    const data = serialize(g);
    // A chest built on what is now the lake, from a save made before water existed.
    data.entities.push({ id: 500, type: 'chest', x: px - 1, y: 3, dir: 0, inv: { coal: 3 } });
    delete data.worldVersion;
    data.cleared = [];
    const old = deserialize(JSON.parse(JSON.stringify(data)));
    expect(old.world.isWater(px - 1, 3)).toBe(false);
    expect(old.entityAt(px - 1, 3)?.type).toBe('chest');
    expect(old.world.isWater(px - 2, 3)).toBe(true);
  });
});
