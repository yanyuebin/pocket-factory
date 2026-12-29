import { describe, expect, it } from 'vitest';
import { ACCUMULATOR, daylightAt, SOLAR } from '../src/core/data';
import type { Dir, EntityType } from '../src/core/data';
import { Accumulator, Assembler, Entity, Generator, Lab } from '../src/core/entities';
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

/** A busy lab (60 kW) powered by one solar panel (60 kW peak) via a substation. */
function solarLab() {
  const g = new Game(SEED);
  put(g, 'substation', 0, 0);
  put(g, 'solar-panel', 3, 0);
  const lab = put<Lab>(g, 'lab', -4, 0);
  for (let i = 0; i < 10; i++) lab.insert('red-science');
  g.setResearch('electric-mining');
  return { g, lab };
}

describe('day/night cycle', () => {
  it('follows day, dusk, night and dawn', () => {
    const t = SOLAR.dayTicks;
    expect(daylightAt(0)).toBe(1);
    expect(daylightAt(t * 0.6)).toBeCloseTo(0.5);
    expect(daylightAt(t * 0.75)).toBe(0);
    expect(daylightAt(t * 0.9)).toBeCloseTo(0.5);
    expect(daylightAt(t)).toBe(1);
  });
});

describe('solar and accumulators', () => {
  it('solar powers machines by day only', () => {
    const { g, lab } = solarLab();
    run(g, 1);
    expect(lab.status).toBe('working');
    g.tick = Math.round(SOLAR.dayTicks * 0.72); // night
    run(g, 1);
    expect(lab.status).toBe('no-power');
  });

  it('accumulators charge from surplus by day and carry the factory through the night', () => {
    const g = new Game(SEED);
    put(g, 'substation', 0, 0);
    for (let i = 0; i < 3; i++) put(g, 'solar-panel', 3 + i * 3, 0);
    const acc = put<Accumulator>(g, 'accumulator', 0, 3);
    const asm = put<Assembler>(g, 'assembler', -4, 0); // 75 kW while working
    g.setRecipe(asm, 'iron-gear');
    run(g, 10);
    // 180 kW of panels, no load -> charges at up to 180 kW.
    expect(acc.energy).toBeGreaterThan(1.7e6);
    expect(acc.energy).toBeLessThanOrEqual(ACCUMULATOR.capacity);
    g.tick = Math.round(SOLAR.dayTicks * 0.72); // night
    const before = acc.energy;
    asm.inputs['iron-plate'] = 4;
    run(g, 2);
    expect(asm.status).toBe('working');
    expect(acc.energy).toBeLessThan(before);
    expect(acc.net!.storageFlow).toBeLessThan(0);
  });

  it('uses solar before burning coal', () => {
    const g = new Game(SEED);
    put(g, 'substation', 0, 0);
    put(g, 'solar-panel', 3, 0);
    const gen = put<Generator>(g, 'generator', 0, 3);
    gen.insert('coal');
    const lab = put<Lab>(g, 'lab', -4, 0);
    lab.insert('red-science');
    g.setResearch('electric-mining');
    run(g, 2);
    expect(lab.status).toBe('working');
    expect(gen.output).toBe(0); // 60 kW lab fully covered by the 60 kW panel
    g.tick = Math.round(SOLAR.dayTicks * 0.72);
    run(g, 1);
    expect(gen.output).toBeCloseTo(60e3);
  });
});

describe('pole types', () => {
  it('medium poles cover 7x7 and reach 9; big poles reach 30', () => {
    const g = new Game(SEED);
    const m1 = put(g, 'medium-pole', 0, 0);
    const m2 = put(g, 'medium-pole', 9, 0);
    put(g, 'medium-pole', 19, 0); // 10 away: not connected
    run(g, 0.1);
    expect(m1.net).toBe(m2.net);
    expect(g.power.nets.length).toBe(2);
    const b1 = put(g, 'big-pole', 0, 20);
    const b2 = put(g, 'big-pole', 30, 20);
    run(g, 0.1);
    expect(b1.net).toBe(b2.net);
    const asm = put(g, 'assembler', 3, 3); // touches the 7x7 area of the pole at (0,0)
    run(g, 0.1);
    expect(asm.net).toBe(m1.net);
  });

  it('substations power a large area; saves keep accumulator charge', () => {
    const g = new Game(SEED);
    put(g, 'substation', 0, 0);
    const far = put(g, 'assembler', 9, 9); // within 8 tiles of the 2x2 footprint
    const acc = put<Accumulator>(g, 'accumulator', -9, -9);
    acc.energy = 1234567;
    run(g, 0.1);
    expect(far.net).not.toBeNull();
    expect(acc.net).toBe(far.net);
    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    expect((copy.entityAt(-9, -9) as Accumulator).energy).toBeCloseTo(acc.energy);
  });
});
