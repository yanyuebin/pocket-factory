import { ENTITIES, POLE_SPECS, SOLAR } from './data';
import type { Accumulator, Entity, PowerSource } from './entities';

/** One connected electric network. Consumers see last tick's satisfaction (one-tick lag). */
export class PowerNet {
  /** Demand accumulated during the current tick (W). */
  demand = 0;
  /** Fraction of demand that is met, applied to consumers this tick. */
  satisfaction = 0;
  /** Stats from the last completed tick (W). */
  capacity = 0;
  lastDemand = 0;
  lastSupplied = 0;
  solarOutput = 0;
  /** Accumulator flow last tick: positive = charging, negative = discharging (W). */
  storageFlow = 0;
  readonly poles: Entity[] = [];
  readonly generators: PowerSource[] = [];
  readonly solars: Entity[] = [];
  readonly accumulators: Accumulator[] = [];
  readonly consumers: Entity[] = [];

  /** Register demand for this tick; returns the fraction of power available (0..1). */
  request(watts: number): number {
    this.demand += watts;
    return this.satisfaction;
  }

  storedEnergy(): number {
    return this.accumulators.reduce((s, a) => s + a.energy, 0);
  }
}

function poleSpec(pole: Entity) {
  return POLE_SPECS[pole.type] ?? POLE_SPECS.pole;
}

/** Does a pole's supply area touch the entity footprint? */
export function poleCovers(pole: Entity, e: Entity): boolean {
  const r = poleSpec(pole).supply;
  const x0 = pole.x - r;
  const y0 = pole.y - r;
  const x1 = pole.x + pole.size - 1 + r;
  const y1 = pole.y + pole.size - 1 + r;
  return e.x <= x1 && e.x + e.size - 1 >= x0 && e.y <= y1 && e.y + e.size - 1 >= y0;
}

/** Can two poles be wired together (distance between centres within the shorter reach)? */
export function poleInReach(a: Entity, b: Entity): boolean {
  const reach = Math.min(poleSpec(a).reach, poleSpec(b).reach);
  const dx = a.x + a.size / 2 - (b.x + b.size / 2);
  const dy = a.y + a.size / 2 - (b.y + b.size / 2);
  return dx * dx + dy * dy <= reach * reach;
}

export class PowerSystem {
  nets: PowerNet[] = [];
  wires: [Entity, Entity][] = [];
  dirty = true;
  private daylight = 1;

  /** Recompute pole connectivity and which network every electric entity belongs to. */
  rebuild(entities: Iterable<Entity>) {
    const poles: Entity[] = [];
    const others: Entity[] = [];
    for (const e of entities) {
      const kind = ENTITIES[e.type].power;
      e.net = null;
      if (kind === 'pole') poles.push(e);
      else if (kind) others.push(e);
    }

    const parent = poles.map((_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
    this.wires = [];
    for (let i = 0; i < poles.length; i++) {
      for (let j = i + 1; j < poles.length; j++) {
        if (!poleInReach(poles[i], poles[j])) continue;
        this.wires.push([poles[i], poles[j]]);
        parent[find(i)] = find(j);
      }
    }

    const byRoot = new Map<number, PowerNet>();
    poles.forEach((p, i) => {
      const root = find(i);
      let net = byRoot.get(root);
      if (!net) byRoot.set(root, (net = new PowerNet()));
      net.poles.push(p);
      p.net = net;
    });

    for (const e of others) {
      const pole = poles.find((p) => poleCovers(p, e));
      if (!pole) continue;
      const net = pole.net!;
      e.net = net;
      if (e.type === 'generator' || e.type === 'steam-engine' || e.type === 'steam-turbine') net.generators.push(e as PowerSource);
      else if (e.type === 'solar-panel') net.solars.push(e);
      else if (e.type === 'accumulator') net.accumulators.push(e as Accumulator);
      else net.consumers.push(e);
    }

    this.nets = [...byRoot.values()];
    for (const net of this.nets) {
      net.capacity =
        net.generators.reduce((s, g) => s + g.available(), 0) +
        net.solars.length * SOLAR.peak * this.daylight +
        net.accumulators.reduce((s, a) => s + a.dischargeCap(), 0);
      net.satisfaction = net.capacity > 0 ? 1 : 0;
    }
    this.dirty = false;
  }

  /**
   * Settle this tick. Consumers drew `demand * satisfaction`; it is supplied by solar first,
   * then generators, then accumulators. Leftover solar/generator capacity charges accumulators.
   */
  tick(daylight: number) {
    this.daylight = daylight;
    for (const net of this.nets) {
      const solar = net.solars.length * SOLAR.peak * daylight;
      let gens = 0;
      for (const g of net.generators) gens += g.available();
      let accOut = 0;
      for (const a of net.accumulators) accOut += a.dischargeCap();
      const cap = solar + gens + accOut;

      let rest = Math.min(net.demand * net.satisfaction, cap);
      const drawn = rest;
      const fromSolar = Math.min(solar, rest);
      rest -= fromSolar;
      const fromGen = Math.min(gens, rest);
      rest -= fromGen;
      const fromAcc = Math.min(accOut, rest);

      let room = 0;
      for (const a of net.accumulators) room += a.chargeCap();
      const chargeSolar = Math.min(room, solar - fromSolar);
      const chargeGen = Math.min(room - chargeSolar, gens - fromGen);

      const genLoad = fromGen + chargeGen;
      for (const g of net.generators) {
        const a = g.available();
        g.supply(gens > 0 ? (genLoad * a) / gens : 0);
      }
      const charge = chargeSolar + chargeGen;
      for (const a of net.accumulators) {
        if (fromAcc > 0 && accOut > 0) a.discharge((fromAcc * a.dischargeCap()) / accOut);
        else if (charge > 0 && room > 0) a.charge((charge * a.chargeCap()) / room);
      }
      for (const s of net.solars) (s as { output?: number }).output = net.solars.length ? solar / net.solars.length : 0;

      net.capacity = cap;
      net.solarOutput = solar;
      net.storageFlow = charge - fromAcc;
      net.lastDemand = net.demand;
      net.lastSupplied = drawn;
      net.satisfaction = cap <= 0 ? 0 : net.demand <= 0 ? 1 : Math.min(1, cap / net.demand);
      net.demand = 0;
    }
  }
}
