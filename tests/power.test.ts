import { describe, expect, it } from 'vitest';
import type { Dir, EntityType } from '../src/core/data';
import { Assembler, Chest, ElectricDrill, Entity, Furnace, Generator, Lab } from '../src/core/entities';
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

/** Electric drill on the starter iron patch, outputting east into a chest, with a pole and generator nearby. */
function drillSetup() {
  const g = new Game(SEED);
  const drill = put<ElectricDrill>(g, 'electric-drill', -7, -9, 1);
  const chest = put<Chest>(g, 'chest', -4, -8);
  put(g, 'pole', -4, -6);
  const gen = put<Generator>(g, 'generator', -3, -5);
  return { g, drill, chest, gen };
}

describe('electric network', () => {
  it('powers an electric drill only while the generator has fuel', () => {
    const { g, drill, chest, gen } = drillSetup();
    run(g, 3);
    expect(drill.status).toBe('no-power');
    expect(chest.inv.count('iron-ore')).toBe(0);
    gen.insert('coal');
    run(g, 10);
    expect(drill.status).toBe('working');
    expect(chest.inv.count('iron-ore')).toBeGreaterThanOrEqual(4);
    expect(gen.output).toBeCloseTo(90e3);
  });

  it('connects distant machines only through poles within wire reach', () => {
    const g = new Game(SEED);
    put(g, 'pole', 0, 0);
    put<Generator>(g, 'generator', 1, 1).insert('coal');
    const asm = put<Assembler>(g, 'assembler', 12, -1);
    g.setRecipe(asm, 'iron-gear');
    asm.insert('iron-plate');
    asm.insert('iron-plate');
    run(g, 0.5);
    expect(asm.status).toBe('disconnected');
    const far = put(g, 'pole', 14, 2); // covers the assembler, but 14 tiles from the first pole
    run(g, 0.5);
    expect(asm.status).toBe('no-power');
    expect(g.power.nets.length).toBe(2);
    put(g, 'pole', 7, 1); // bridges both poles
    run(g, 0.5);
    expect(g.power.nets.length).toBe(1);
    expect(far.net).toBe(asm.net);
    expect(asm.status).toBe('working');
  });

  it('scales satisfaction when demand exceeds capacity', () => {
    const g = new Game(SEED);
    put(g, 'pole', 0, 0);
    const gen = put<Generator>(g, 'generator', 1, 1);
    gen.insert('coal');
    g.update();
    const net = g.power.nets[0];
    net.request(1.8e6);
    g.update();
    expect(net.satisfaction).toBeCloseTo(0.5);
    expect(gen.output).toBeCloseTo(900e3);
    g.update();
    expect(net.satisfaction).toBe(1);
  });

  it('fast inserters need power and outpace basic inserters', () => {
    const g = new Game(SEED);
    const a = put<Chest>(g, 'chest', 0, 0);
    put(g, 'fast-inserter', 1, 0, 1);
    const b = put<Chest>(g, 'chest', 2, 0);
    const c = put<Chest>(g, 'chest', 0, 4);
    put(g, 'inserter', 1, 4, 1);
    const d = put<Chest>(g, 'chest', 2, 4);
    for (let i = 0; i < 50; i++) {
      a.insert('iron-plate');
      c.insert('iron-plate');
    }
    run(g, 2);
    expect(b.inv.count('iron-plate')).toBe(0);
    put(g, 'pole', 1, 2);
    put<Generator>(g, 'generator', -2, 1).insert('coal');
    run(g, 6);
    expect(b.inv.count('iron-plate')).toBeGreaterThan(d.inv.count('iron-plate') * 2);
  });
});

describe('research', () => {
  it('labs consume packs to finish research and unlock recipes', () => {
    const g = new Game(SEED);
    g.player.add('circuit', 10);
    g.player.add('iron-gear', 20);
    g.player.add('iron-plate', 50);
    expect(g.craft('electric-drill')).toBe(false);
    put(g, 'pole', 0, 0);
    const gen = put<Generator>(g, 'generator', 1, 1);
    for (let i = 0; i < 3; i++) gen.insert('coal');
    const lab = put<Lab>(g, 'lab', -3, -1);
    for (let i = 0; i < 10; i++) expect(lab.insert('red-science')).toBe(true);
    expect(lab.canAccept('red-science')).toBe(false);
    run(g, 2);
    expect(lab.status).toBe('no-research');
    expect(g.setResearch('automation-2')).toBe(false); // prerequisites missing
    expect(g.setResearch('electric-mining')).toBe(true);
    run(g, 101);
    expect(g.researched.has('electric-mining')).toBe(true);
    expect(g.research).toBeNull();
    expect(g.events).toContain('研究完成：电力采矿！');
    expect(g.craft('electric-drill')).toBe(true);
  });

  it('keeps partial progress when switching research', () => {
    const g = new Game(SEED);
    g.setResearch('fast-inserter');
    g.addResearchUnit('fast-inserter');
    g.setResearch('electric-mining');
    g.setResearch('fast-inserter');
    expect(g.researchUnits['fast-inserter']).toBe(1);
  });

  it('labs get their packs back if the tech finishes elsewhere mid-unit', () => {
    const g = new Game(SEED);
    put(g, 'pole', 0, 0);
    put<Generator>(g, 'generator', 1, 1).insert('coal');
    const lab = put<Lab>(g, 'lab', -3, -1);
    lab.insert('red-science');
    g.setResearch('electric-mining');
    run(g, 1);
    expect(lab.active).toBe('electric-mining');
    g.completeResearch('electric-mining');
    run(g, 0.1);
    expect(lab.active).toBeNull();
    expect(lab.packs['red-science']).toBe(1);
  });

  it('steel smelting is gated by research and mining bonus applies', () => {
    const g = new Game(SEED);
    const f = put<Furnace>(g, 'furnace', 0, 0);
    expect(f.canAccept('iron-plate')).toBe(false);
    g.completeResearch('steel-processing');
    expect(f.canAccept('iron-plate')).toBe(true);
    expect(g.miningBonus()).toBe(0);
    g.completeResearch('mining-productivity');
    expect(g.miningBonus()).toBeCloseTo(0.25);
  });

  it('tracks research goals', () => {
    const g = new Game(SEED);
    expect(g.goalDone({ text: '', tech: 'electric-mining' })).toBe(false);
    g.completeResearch('electric-mining');
    expect(g.goalDone({ text: '', tech: 'electric-mining' })).toBe(true);
    expect(g.goalDone({ text: '', tech: '*' })).toBe(false);
  });
});

describe('save / load with power and research', () => {
  it('round-trips and stays deterministic', () => {
    const { g, gen } = drillSetup();
    gen.insert('coal');
    g.completeResearch('mining-productivity');
    g.setResearch('fast-inserter');
    g.addResearchUnit('fast-inserter');
    run(g, 5);
    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    expect(copy.researched.has('mining-productivity')).toBe(true);
    expect(copy.research).toBe('fast-inserter');
    expect(copy.events).toEqual([]);
    run(g, 10);
    run(copy, 10);
    const strip = (s: ReturnType<typeof serialize>) => ({ ...s, savedAt: 0 });
    expect(strip(serialize(copy))).toEqual(strip(serialize(g)));
  });
});
