import { describe, expect, it } from 'vitest';
import { canMineCode, NUCLEAR, URANIUM_CODE } from '../src/core/data';
import type { Dir, EntityType } from '../src/core/data';
import { Assembler, Chest, Entity, HeatExchanger, HeatPipe, Inserter, NuclearReactor, OffshorePump, SteamTurbine } from '../src/core/entities';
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

function shore(g: Game, y: number): number {
  let x = -8;
  while (!g.world.isWater(x - 1, y)) x--;
  return x;
}

describe('uranium', () => {
  it('has a guaranteed patch east of spawn that only electric drills can mine', () => {
    const g = new Game(SEED);
    expect(g.world.resourceCode(150, 20)).toBe(URANIUM_CODE);
    expect(g.world.resourceItem(150, 20)).toBe('uranium-ore');
    expect(canMineCode('ore', URANIUM_CODE)).toBe(false);
    expect(canMineCode('any-ore', URANIUM_CODE)).toBe(true);
    g.chartArea(4, 0, 1);
    expect(g.place('burner-drill', 150, 20, 0, false)).toBe('铀矿只能用电力采矿机开采');
    expect(typeof g.place('electric-drill', 149, 19, 0, false)).toBe('object');
  });

  it('centrifuges turn ore into U-238 and U-235', () => {
    const g = new Game(SEED);
    g.completeResearch('nuclear-power');
    const c = put<Assembler>(g, 'centrifuge', 0, 20);
    put(g, 'pole', 3, 20);
    const gen = put(g, 'generator', 4, 20);
    for (let i = 0; i < 10; i++) gen.insert('coal');
    expect(g.setRecipe(c, 'uranium-processing')).toBe(true);
    for (let i = 0; i < 20; i++) c.insert('uranium-ore');
    run(g, 25);
    expect(c.output).toEqual({ item: 'uranium-238', count: 2 });
    g.takeFromEntity(c);
    expect(g.setRecipe(c, 'uranium-enrichment')).toBe(true);
    for (let i = 0; i < 50; i++) c.insert('uranium-ore');
    run(g, 61);
    expect(c.output).toEqual({ item: 'uranium-235', count: 1 });
  });
});

describe('nuclear power', () => {
  it('touching burning reactors give each other +100% heat', () => {
    const g = new Game(SEED);
    const a = put<NuclearReactor>(g, 'nuclear-reactor', 0, 20);
    const b = put<NuclearReactor>(g, 'nuclear-reactor', 3, 20);
    const lone = put<NuclearReactor>(g, 'nuclear-reactor', 0, 26);
    for (const r of [a, b, lone]) r.insert('uranium-fuel-cell');
    run(g, 0.1);
    expect(a.neighbourBonus).toBe(1);
    expect(b.neighbourBonus).toBe(1);
    expect(a.heatOut).toBeCloseTo(2 * NUCLEAR.reactorPower, -3);
    expect(lone.heatOut).toBeCloseTo(NUCLEAR.reactorPower, -3);
    expect(a.fuel).toBe(0);
    // Same fuel burnt, double the heat.
    expect(NUCLEAR.fuelCellEnergy - a.energy).toBeCloseTo(NUCLEAR.fuelCellEnergy - lone.energy, -3);
  });

  it('reactor → heat pipes → heat exchanger → turbine powers a load; idles at max temperature without wasting fuel', () => {
    const g = new Game(SEED);
    const y = 3;
    const px = shore(g, y);
    put<OffshorePump>(g, 'offshore-pump', px, y, 1);
    const hx = put<HeatExchanger>(g, 'heat-exchanger', px + 1, y - 1);
    const turbine = put<SteamTurbine>(g, 'steam-turbine', px + 3, y - 2);
    const pipes = [put<HeatPipe>(g, 'heat-pipe', px + 1, y + 1), put<HeatPipe>(g, 'heat-pipe', px + 1, y + 2)];
    const reactor = put<NuclearReactor>(g, 'nuclear-reactor', px + 1, y + 3);
    put(g, 'pole', px + 6, y + 1);
    for (let i = 0; i < 2; i++) reactor.insert('uranium-fuel-cell');

    // 13 MJ/°C of reactor, pipes and exchanger to heat past 500°C at 40 MW: ~160 s.
    run(g, 180);
    expect(reactor.temp).toBeGreaterThan(NUCLEAR.workTemp);
    expect(pipes[1].temp).toBeGreaterThan(NUCLEAR.workTemp);
    expect(hx.temp).toBeGreaterThan(NUCLEAR.workTemp);
    expect(turbine.steam).toBeGreaterThan(100);

    // No load: everything heats to the cap, then the reactor stops burning.
    run(g, 200);
    expect(reactor.temp).toBeCloseTo(NUCLEAR.maxTemp, 0);
    expect(reactor.status).toBe('idle');
    const left = reactor.energy;
    run(g, 5);
    expect(reactor.energy).toBe(left);

    // 3 beacons draw 1.44 MW, more than a steam engine (0.9 MW) could give.
    for (const by of [y - 3, y, y + 3]) put(g, 'beacon', px + 7, by);
    run(g, 5);
    expect(turbine.net!.satisfaction).toBe(1);
    expect(turbine.output).toBeCloseTo(1.44e6, -4);
    expect(hx.status).toBe('working');
    expect(reactor.energy).toBeLessThan(left);
  });

  it('depleted cells come out through inserters; removal refunds a half-burnt cell as depleted; state is saved', () => {
    const g = new Game(SEED);
    const r = put<NuclearReactor>(g, 'nuclear-reactor', 0, 20);
    const ins = put<Inserter>(g, 'inserter', 3, 21, 1);
    const out = put<Chest>(g, 'chest', 4, 21);
    r.insert('uranium-fuel-cell');
    r.insert('uranium-fuel-cell');
    r.update(g); // start the first cell
    r.energy = 1; // and burn it to the end
    run(g, 2);
    expect(r.spent).toBe(0);
    expect(out.inv.count('depleted-uranium-fuel-cell')).toBe(1);
    expect(ins.held).toBeNull();
    expect(r.fuel).toBe(0);
    expect(r.energy).toBeGreaterThan(0);
    const temp = r.temp;

    const g2 = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    const r2 = g2.entityAt(1, 21) as NuclearReactor;
    expect(r2.energy).toBe(r.energy);
    expect(r2.temp).toBe(temp);

    expect(g.remove(r)).toBe(true);
    expect(g.player.count('nuclear-reactor')).toBe(1);
    expect(g.player.count('depleted-uranium-fuel-cell')).toBe(1);
  });
});
