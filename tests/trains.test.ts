import { describe, expect, it } from 'vitest';
import type { Dir, EntityType } from '../src/core/data';
import { Chest, Entity, Inserter, TrainStop } from '../src/core/entities';
import { Game } from '../src/core/game';
import { deserialize, serialize } from '../src/core/save';
import type { Train } from '../src/core/trains';
import { tileKey } from '../src/core/world';

const SEED = 12345;
const E: Dir = 1;
const W: Dir = 3;

function run(g: Game, seconds: number, each?: () => void) {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    g.update();
    each?.();
  }
}

function put<T extends Entity = Entity>(g: Game, type: EntityType, x: number, y: number, dir: Dir = 0): T {
  const e = g.place(type, x, y, dir, false);
  if (typeof e === 'string') throw new Error(`place ${type} at ${x},${y}: ${e}`);
  return e as T;
}

/** East-west track from x0 to x1 on row y, laid like a drag (each tile linked to the previous one). Stops at the listed x. */
function track(g: Game, x0: number, x1: number, y: number, stops: Record<number, string> = {}) {
  const land: string[] = [];
  for (let yy = y - 3; yy <= y + 3; yy++) for (let x = x0 - 2; x <= x1 + 2; x++) land.push(tileKey(x, yy));
  g.world.loadCleared(land);
  for (let x = x0; x <= x1; x++) {
    const type = stops[x] !== undefined ? 'train-stop' : 'rail';
    const e = g.place(type, x, y, 0, false, undefined, x === x0 ? null : W);
    if (typeof e === 'string') throw new Error(`rail at ${x},${y}: ${e}`);
    if (e instanceof TrainStop) e.name = stops[x];
  }
}

function train(g: Game, cars: [number, number][], fuel = 20): Train {
  g.player.add('locomotive', 1);
  const t = g.placeTrainCar('locomotive', cars[0][0], cars[0][1], E);
  if (typeof t === 'string') throw new Error(t);
  for (const [x, y] of cars.slice(1)) {
    g.player.add('cargo-wagon', 1);
    const r = g.placeTrainCar('cargo-wagon', x, y, E);
    if (typeof r === 'string') throw new Error(r);
  }
  for (let i = 0; i < fuel; i++) t.locomotives[0].insert('coal');
  return t;
}

describe('trains', () => {
  it('shuttle between stations: inserters load at one end and unload at the other', () => {
    const g = new Game(SEED);
    track(g, 0, 30, 40, { 0: '矿场', 30: '工厂' });
    const t = train(g, [[0, 40], [1, 40]]);
    // Loading: chest → inserter → wagon at (1,40).
    const src = put<Chest>(g, 'chest', 1, 42);
    src.inv.add('iron-plate', 40);
    put<Inserter>(g, 'inserter', 1, 41, 0);
    // Unloading at the far end: the wagon arrives first, standing on the stop tile (30,40).
    const dst = put<Chest>(g, 'chest', 30, 42);
    put<Inserter>(g, 'inserter', 30, 41, 2);
    t.schedule = [
      { station: '矿场', wait: 'time', seconds: 20 },
      { station: '工厂', wait: 'empty', seconds: 0 },
    ];
    run(g, 21);
    const loaded = t.wagons[0].inv!.count('iron-plate');
    expect(loaded).toBeGreaterThan(5);
    let maxSpeed = 0;
    run(g, 15, () => (maxSpeed = Math.max(maxSpeed, t.speed)));
    expect(maxSpeed).toBeGreaterThan(0.1);
    run(g, 60);
    expect(dst.inv.count('iron-plate')).toBeGreaterThanOrEqual(loaded);
    expect(src.inv.count('iron-plate') + dst.inv.count('iron-plate') + t.wagons[0].inv!.count('iron-plate')).toBe(40);
    expect(t.locomotives[0].burner!.count).toBeLessThan(20);
  });

  it('reserve their route, so trains on one track never run into each other', () => {
    const g = new Game(SEED);
    track(g, 0, 40, 44, { 40: 'B' });
    const a = train(g, [[8, 44], [7, 44]]);
    const b = train(g, [[2, 44], [1, 44]]);
    a.schedule = [{ station: 'B', wait: 'time', seconds: 999 }];
    b.schedule = [{ station: 'B', wait: 'time', seconds: 999 }];
    run(g, 30, () => {
      const taken = new Set<string>();
      for (const tr of [a, b]) for (const [x, y] of tr.tiles) {
        const k = `${x},${y}`;
        expect(taken.has(k)).toBe(false);
        taken.add(k);
      }
    });
    expect(a.state).toBe('station');
    expect(a.tiles[0]).toEqual([40, 44]);
    expect(b.state).toBe('wait-path');
  });

  it('do not jump between parallel tracks laid side by side', () => {
    const g = new Game(SEED);
    track(g, 0, 20, 48);
    track(g, 0, 20, 49, { 20: '对面' });
    const t = train(g, [[5, 48]]);
    t.schedule = [{ station: '对面', wait: 'time', seconds: 1 }];
    run(g, 2);
    expect(t.state).toBe('no-path');
    // Joining the tracks at one end makes the route possible.
    g.linkRails(g.entityAt(0, 48) as TrainStop, 2);
    run(g, 20);
    expect(t.state).toBe('station');
  });

  it('protect the rails under them; box deconstruction removes the train with its cargo; saves keep running trains', () => {
    const g = new Game(SEED);
    track(g, 0, 30, 52, { 0: 'A', 30: 'B' });
    const t = train(g, [[0, 52], [1, 52]]);
    t.wagons[0].inv!.add('copper-plate', 25);
    t.schedule = [
      { station: 'B', wait: 'time', seconds: 1 },
      { station: 'A', wait: 'time', seconds: 1 },
    ];
    expect(g.remove(g.entityAt(1, 52)!)).toBe(false);
    run(g, 3);
    expect(t.state).toBe('moving');
    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    const ct = copy.trains.trains[0];
    expect([ct.state, ct.tiles, ct.wagons[0].inv!.count('copper-plate')]).toEqual([t.state, t.tiles, 25]);
    run(copy, 20);
    expect(ct.state === 'station' || ct.state === 'moving').toBe(true);
    expect(copy.trains.contents()['copper-plate']).toBe(25);

    const res = g.deconstructArea(0, 52, 30, 52);
    expect(res.failed).toBe(0);
    expect(g.trains.trains).toHaveLength(0);
    expect(g.player.count('copper-plate')).toBe(25);
    expect(g.player.count('locomotive')).toBe(1);
    expect(g.player.count('cargo-wagon')).toBe(1);
  });

  it('wagons only couple to a train end along the track', () => {
    const g = new Game(SEED);
    track(g, 0, 10, 56);
    track(g, 0, 10, 57);
    train(g, [[5, 56]]);
    g.player.add('cargo-wagon', 2);
    expect(g.placeTrainCar('cargo-wagon', 5, 57, E)).toMatch('相邻'); // other track
    expect(g.placeTrainCar('cargo-wagon', 0, 56, E)).toMatch('相邻'); // not next to the train
    expect(typeof g.placeTrainCar('cargo-wagon', 6, 56, E)).toBe('object');
    expect(g.placeTrainCar('cargo-wagon', 6, 56, E)).toMatch('已经有火车');
  });
});
