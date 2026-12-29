import { describe, expect, it } from 'vitest';
import type { Dir, EntityType } from '../src/core/data';
import { Assembler, BurnerDrill, Entity, Furnace } from '../src/core/entities';
import { Game } from '../src/core/game';
import { deserialize, serialize } from '../src/core/save';
import { MAX_BUCKETS, ProductionStats } from '../src/core/stats';

const SEED = 12345;

function run(g: Game, seconds: number) {
  for (let i = 0; i < Math.round(seconds * 60); i++) g.update();
}

function put<T extends Entity = Entity>(g: Game, type: EntityType, x: number, y: number, dir: Dir = 0): T {
  const e = g.place(type, x, y, dir, false);
  if (typeof e === 'string') throw new Error(`place ${type} at ${x},${y}: ${e}`);
  return e as T;
}

describe('production statistics', () => {
  it('tracks production and consumption rates per minute', () => {
    const g = new Game(SEED);
    const drill = put<BurnerDrill>(g, 'burner-drill', -7, -9, 1);
    const furnace = put<Furnace>(g, 'furnace', -5, -9);
    for (let i = 0; i < 5; i++) {
      drill.insert('coal');
      furnace.insert('coal');
    }
    run(g, 60);
    const r = g.stats.rates(6); // last minute
    expect(r['iron-ore'].prod).toBeGreaterThan(13); // 0.25/s => 15/min
    expect(r['iron-ore'].prod).toBeLessThan(16);
    expect(r['iron-ore'].cons).toBeGreaterThan(12); // furnace keeps up with the drill
    expect(r['iron-plate'].prod).toBeGreaterThan(12);
    expect(r.coal.cons).toBeGreaterThan(0);
    expect(g.stats.series('iron-plate', 6, 6).filter((v) => v > 0).length).toBeGreaterThanOrEqual(5);
  });

  it('keeps at most one hour of buckets', () => {
    const s = new ProductionStats();
    for (let i = 0; i < (MAX_BUCKETS + 10) * 600; i++) {
      s.add('coal', 1, 0);
      s.tick();
    }
    expect(s.buckets.length).toBe(MAX_BUCKETS);
    expect(s.rates(MAX_BUCKETS).coal.prod).toBeCloseTo(3600, 0); // 60 per second
  });
});

describe('alerts', () => {
  it('groups machines that need attention', () => {
    const g = new Game(SEED);
    const drill = put(g, 'burner-drill', -7, -9, 1);
    const asm = put<Assembler>(g, 'assembler', 0, 0);
    g.setRecipe(asm, 'iron-gear');
    asm.insert('iron-plate');
    asm.insert('iron-plate');
    put(g, 'pole', 10, 10); // a lonely pole is not an alert
    run(g, 0.2);
    const a = g.alerts();
    expect(a.get('no-fuel')).toEqual([drill]);
    expect(a.get('no-power')).toEqual([asm]);
    expect(a.size).toBe(2);
  });
});

describe('research queue', () => {
  it('queues prerequisites first and advances automatically', () => {
    const g = new Game(SEED);
    expect(g.queueResearch('automation-2')).toBe(true);
    expect(g.research).toBe('logistic-science');
    expect(g.researchQueue).toEqual(['steel-processing', 'automation-2']);
    g.completeResearch('logistic-science');
    expect(g.research).toBe('steel-processing');
    g.completeResearch('steel-processing');
    expect(g.research).toBe('automation-2');
    expect(g.researchQueue).toEqual([]);
  });

  it('removing a queued tech also removes techs that need it; saves keep the queue', () => {
    const g = new Game(SEED);
    g.setResearch('electric-mining');
    g.queueResearch('automation-2');
    expect(g.researchQueue).toEqual(['logistic-science', 'steel-processing', 'automation-2']);
    g.dequeueResearch('logistic-science');
    expect(g.researchQueue).toEqual(['steel-processing']);
    run(g, 20);
    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    expect(copy.researchQueue).toEqual(['steel-processing']);
    expect(copy.stats.tickInBucket).toBe(g.stats.tickInBucket);
    expect(copy.stats.buckets.length).toBe(2);
  });
});
