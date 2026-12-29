import { BALANCE, ENTITIES } from './data';
import type { Entity, Generator } from './entities';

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
  readonly poles: Entity[] = [];
  readonly generators: Generator[] = [];
  readonly consumers: Entity[] = [];

  /** Register demand for this tick; returns the fraction of power available (0..1). */
  request(watts: number): number {
    this.demand += watts;
    return this.satisfaction;
  }
}

const isGenerator = (e: Entity): e is Generator => e.type === 'generator';

/** Does a pole's supply square touch the entity footprint? */
export function poleCovers(pole: Entity, e: Entity): boolean {
  const r = BALANCE.poleSupply;
  return e.x <= pole.x + r && e.x + e.size - 1 >= pole.x - r && e.y <= pole.y + r && e.y + e.size - 1 >= pole.y - r;
}

export function poleInReach(a: Entity, b: Entity): boolean {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy <= BALANCE.poleReach * BALANCE.poleReach;
}

export class PowerSystem {
  nets: PowerNet[] = [];
  wires: [Entity, Entity][] = [];
  dirty = true;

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
      e.net = pole.net;
      if (isGenerator(e)) pole.net!.generators.push(e);
      else pole.net!.consumers.push(e);
    }

    this.nets = [...byRoot.values()];
    for (const net of this.nets) {
      net.capacity = net.generators.reduce((s, g) => s + g.available(), 0);
      net.satisfaction = net.capacity > 0 ? 1 : 0;
    }
    this.dirty = false;
  }

  /** Settle this tick: generators supply what consumers drew, then compute next tick's satisfaction. */
  tick() {
    for (const net of this.nets) {
      let cap = 0;
      for (const g of net.generators) cap += g.available();
      const drawn = Math.min(net.demand * net.satisfaction, cap);
      for (const g of net.generators) {
        const a = g.available();
        g.supply(cap > 0 ? (drawn * a) / cap : 0);
      }
      net.capacity = cap;
      net.lastDemand = net.demand;
      net.lastSupplied = drawn;
      net.satisfaction = cap <= 0 ? 0 : net.demand <= 0 ? 1 : Math.min(1, cap / net.demand);
      net.demand = 0;
    }
  }
}
