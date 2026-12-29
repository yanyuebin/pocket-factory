import { describe, expect, it } from 'vitest';
import { rotateBlueprint } from '../src/core/blueprint';
import type { Dir, EntityType } from '../src/core/data';
import { Assembler, Belt, Chest, Entity, Splitter, Underground } from '../src/core/entities';
import { Game } from '../src/core/game';
import { deserialize, serialize } from '../src/core/save';

const SEED = 12345;
const N = 0, E = 1, S = 2, W = 3;

function run(g: Game, seconds: number) {
  for (let i = 0; i < Math.round(seconds * 60); i++) g.update();
}

function put<T extends Entity = Entity>(g: Game, type: EntityType, x: number, y: number, dir: Dir = 0): T {
  const e = g.place(type, x, y, dir, false);
  if (typeof e === 'string') throw new Error(`place ${type} at ${x},${y}: ${e}`);
  return e as T;
}

describe('two-lane belts', () => {
  it('inserters drop onto the far lane', () => {
    const g = new Game(SEED);
    const belt = put<Belt>(g, 'belt', 5, 0, N);
    const a = put<Chest>(g, 'chest', 7, 0);
    put(g, 'inserter', 6, 0, W); // from the east side, dropping westward -> far = left lane
    const b = put<Chest>(g, 'chest', 3, 0);
    put(g, 'inserter', 4, 0, E); // from the west side -> far = right lane
    a.insert('coal');
    b.insert('iron-plate');
    run(g, 1.5);
    const lanes = Object.fromEntries(belt.items.map((i) => [i.item, i.lane]));
    expect(lanes).toEqual({ coal: 0, 'iron-plate': 1 });
  });

  it('each lane holds its own items', () => {
    const g = new Game(SEED);
    const belt = put<Belt>(g, 'belt', 0, 0, N);
    for (let i = 0; i < 12; i++) {
      for (const lane of [0, 1] as const) if (belt.gapAt(0, lane)) belt.insertAt('coal', 0, lane);
      run(g, 0.2);
    }
    expect(belt.items.filter((i) => i.lane === 0).length).toBe(5);
    expect(belt.items.filter((i) => i.lane === 1).length).toBe(5);
  });

  it('curves keep lanes, side-loading uses the near lane', () => {
    const g = new Game(SEED);
    // Curve: A(0,0)->E into B(1,0) facing S with nothing behind B.
    const a = put<Belt>(g, 'belt', 0, 0, E);
    const b = put<Belt>(g, 'belt', 1, 0, S);
    a.insertAt('coal', 0.9, 0);
    run(g, 0.2);
    expect(b.items).toMatchObject([{ item: 'coal', lane: 0 }]);
    expect(b.curve).toBe(W);

    // Side-load: same layout but B has a straight feeder behind it.
    const h = new Game(SEED);
    const s = put<Belt>(h, 'belt', 0, 0, E);
    put<Belt>(h, 'belt', 1, -1, S);
    const m = put<Belt>(h, 'belt', 1, 0, S);
    s.insertAt('coal', 0.9, 0);
    run(h, 0.2);
    expect(m.curve).toBeNull();
    expect(m.items).toMatchObject([{ item: 'coal', lane: 1 }]); // west side of a south belt is its right lane
  });
});

describe('splitter', () => {
  function layout(g: Game) {
    const feeder = put<Belt>(g, 'belt', 0, 0, E);
    const sp = put<Splitter>(g, 'splitter', 1, 0, E);
    const front = put<Belt>(g, 'belt', 2, 0, E);
    const left = put<Belt>(g, 'belt', 1, -1, N);
    const right = put<Belt>(g, 'belt', 1, 1, S);
    return { feeder, sp, front, left, right };
  }

  it('distributes round-robin to front, left and right', () => {
    const g = new Game(SEED);
    const { feeder, front, left, right } = layout(g);
    for (let i = 0; i < 6; i++) {
      feeder.insertAt('coal', 0.5, 1);
      run(g, 0.4);
    }
    run(g, 1);
    expect([front.items.length, left.items.length, right.items.length]).toEqual([2, 2, 2]);
  });

  it('sends the filtered item forward and everything else sideways', () => {
    const g = new Game(SEED);
    const { feeder, sp, front, left, right } = layout(g);
    g.setFilter(sp, 'coal');
    for (let i = 0; i < 6; i++) {
      feeder.insertAt(i % 2 ? 'coal' : 'stone', 0.5, 1);
      run(g, 0.4);
    }
    run(g, 1);
    expect(front.items.map((i) => i.item)).toEqual(['coal', 'coal', 'coal']);
    expect([...left.items, ...right.items].every((i) => i.item === 'stone')).toBe(true);
    expect(left.items.length + right.items.length).toBe(3);
  });
});

describe('underground belt', () => {
  it('pairs automatically within range and carries items under the gap', () => {
    const g = new Game(SEED);
    const feeder = put<Belt>(g, 'belt', 0, 0, E);
    const entrance = put<Underground>(g, 'underground', 1, 0, E);
    put<Chest>(g, 'chest', 3, 0); // obstacle under the tunnel
    const exit = put<Underground>(g, 'underground', 5, 0, E);
    const after = put<Belt>(g, 'belt', 6, 0, E);
    expect(entrance.mode).toBe('in');
    expect(exit.mode).toBe('out');
    expect(entrance.partner).toBe(exit.id);
    feeder.insertAt('coal', 0.5, 0);
    run(g, 4);
    expect(after.items).toMatchObject([{ item: 'coal', lane: 0 }]);

    const far = put<Underground>(g, 'underground', 10, 0, E);
    const tooFar = put<Underground>(g, 'underground', 16, 0, E);
    expect([far.mode, tooFar.mode, far.partner]).toEqual(['in', 'in', null]);
  });

  it('inserters can load an underground entrance (but not an exit)', () => {
    const g = new Game(SEED);
    const src = put<Chest>(g, 'chest', 1, 2);
    put(g, 'inserter', 1, 1, N);
    const entrance = put<Underground>(g, 'underground', 1, 0, E);
    put<Underground>(g, 'underground', 4, 0, E);
    const after = put<Belt>(g, 'belt', 5, 0, E);
    src.insert('coal');
    run(g, 4);
    expect(entrance.canAccept('coal')).toBe(true);
    expect(after.items).toMatchObject([{ item: 'coal', lane: 0 }]); // dropped northward onto an east belt = far (left) lane
    const exit = g.entityAt(4, 0) as Underground;
    expect(exit.canAccept('coal')).toBe(false);
  });

  it('refunds items in the tunnel when the exit is removed', () => {
    const g = new Game(SEED);
    const entrance = put<Underground>(g, 'underground', 0, 0, E);
    const exit = put<Underground>(g, 'underground', 5, 0, E);
    entrance.insertAt('coal', 3, 1);
    g.remove(exit);
    expect(entrance.partner).toBeNull();
    expect(entrance.items).toEqual([]);
    expect(g.player.count('coal')).toBe(1);
    expect(g.player.count('underground')).toBe(1);
  });
});

describe('blueprints and ghosts', () => {
  function sample(g: Game) {
    put<Belt>(g, 'belt', 0, 0, E);
    put<Underground>(g, 'underground', 1, 0, E);
    put<Underground>(g, 'underground', 4, 0, E);
    const sp = put<Splitter>(g, 'splitter', 5, 0, E);
    g.setFilter(sp, 'coal');
    const asm = put<Assembler>(g, 'assembler', 0, 2);
    g.setRecipe(asm, 'iron-gear');
  }

  it('copies a selection and rotating four times is the identity', () => {
    const g = new Game(SEED);
    sample(g);
    const bp = g.createBlueprint(0, 0, 5, 4)!;
    expect(bp.w).toBe(6);
    expect(bp.h).toBe(5);
    expect(bp.entities).toHaveLength(5);
    const r1 = rotateBlueprint(bp);
    expect([r1.w, r1.h]).toEqual([5, 6]);
    expect(r1.entities.find((e) => e.type === 'belt')).toMatchObject({ x: 4, y: 0, dir: S });
    const r4 = rotateBlueprint(rotateBlueprint(rotateBlueprint(r1)));
    const sort = (es: typeof bp.entities) => [...es].sort((a, b) => a.x - b.x || a.y - b.y);
    expect(sort(r4.entities)).toEqual(sort(bp.entities));
  });

  it('pasted ghosts are built by the drone as items become available', () => {
    const g = new Game(SEED);
    sample(g);
    const bp = g.createBlueprint(0, 0, 5, 4)!;
    expect(g.pasteBlueprint(bp, 20, 20)).toEqual({ placed: 5, skipped: 0 });
    expect(g.ghostNeeds()).toEqual({ belt: 1, underground: 2, splitter: 1, assembler: 1 });
    run(g, 1);
    expect(g.ghosts).toHaveLength(5);
    g.player.add('belt', 1);
    g.player.add('underground', 2);
    g.player.add('splitter', 1);
    g.player.add('assembler', 1);
    run(g, 1);
    expect(g.ghosts).toHaveLength(0);
    const inn = g.entityAt(21, 20) as Underground;
    const out = g.entityAt(24, 20) as Underground;
    expect([inn.mode, out.mode, inn.partner]).toEqual(['in', 'out', out.id]);
    expect((g.entityAt(25, 20) as Splitter).filter).toBe('coal');
    expect((g.entityAt(21, 23) as Assembler).recipe).toBe('iron-gear');
    expect(g.pasteBlueprint(bp, 20, 20)).toEqual({ placed: 0, skipped: 5 });
  });

  it('manual placement replaces a ghost; save keeps ghosts, blueprints and lanes', () => {
    const g = new Game(SEED);
    g.placeGhost({ type: 'chest', x: 3, y: 3, dir: 0 });
    g.placeGhost({ type: 'belt', x: 9, y: 9, dir: 1 });
    put(g, 'chest', 3, 3);
    expect(g.ghosts.map((x) => x.type)).toEqual(['belt']);
    const b = put<Belt>(g, 'belt', 0, 0, E);
    b.insertAt('coal', 0.3, 0);
    expect(g.createBlueprint(0, 0, 3, 3)).not.toBeNull();
    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    expect(copy.ghosts).toEqual(g.ghosts);
    expect(copy.blueprints).toEqual(g.blueprints);
    expect(copy.ghostAt(9, 9)).toBeDefined();
    expect((copy.entityAt(0, 0) as Belt).items).toEqual(b.items);
    run(g, 3);
    run(copy, 3);
    const strip = (s: ReturnType<typeof serialize>) => ({ ...s, savedAt: 0 });
    expect(strip(serialize(copy))).toEqual(strip(serialize(g)));
  });
});
