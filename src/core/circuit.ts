import { BELT_TYPES, CIRCUIT, INSERTER_TYPES, LOGISTIC_ROLE } from './data';
import type { EntityType } from './data';
import type { Entity } from './entities';

export type CircuitOp = '<' | '>' | '=' | '≠' | '≥' | '≤';
export const CIRCUIT_OPS: readonly CircuitOp[] = ['<', '>', '=', '≠', '≥', '≤'];

/** "signal op value": e.g. iron-plate < 100. A condition without a signal is always true. */
export interface CircuitCond {
  signal: string | null;
  op: CircuitOp;
  value: number;
}

export function testCond(c: CircuitCond, signals: ReadonlyMap<string, number>): boolean {
  if (!c.signal) return true;
  const v = signals.get(c.signal) ?? 0;
  switch (c.op) {
    case '<':
      return v < c.value;
    case '>':
      return v > c.value;
    case '=':
      return v === c.value;
    case '≠':
      return v !== c.value;
    case '≥':
      return v >= c.value;
    case '≤':
      return v <= c.value;
  }
}

/** Buildings that can be wired: they read their contents onto the network and/or obey a condition. */
export const WIRE_TYPES = new Set<EntityType>([
  ...BELT_TYPES,
  ...INSERTER_TYPES,
  'chest',
  'steel-chest',
  ...(Object.keys(LOGISTIC_ROLE) as EntityType[]),
  'constant-combinator',
  'small-lamp',
]);

/** Buildings that can be switched on/off by a condition. */
export const COND_TYPES = new Set<EntityType>([...BELT_TYPES, ...INSERTER_TYPES, 'small-lamp']);

export interface CircuitNet {
  id: number;
  members: Entity[];
  /** Summed signals from the last update. */
  signals: Map<string, number>;
}

/** Can a wire span the distance between these two buildings (centre to centre)? */
export function wireInReach(a: Entity, b: Entity): boolean {
  const dx = a.x + a.size / 2 - (b.x + b.size / 2);
  const dy = a.y + a.size / 2 - (b.y + b.size / 2);
  return dx * dx + dy * dy <= CIRCUIT.reach * CIRCUIT.reach;
}

/**
 * Circuit network (one wire colour). Wired buildings form networks; every tick each network sums the
 * item counts its chests/belts hold plus constant combinator signals, then inserters, belts and lamps
 * with a condition are switched on or off.
 */
export class CircuitSystem {
  /** Wire endpoints as entity ids, smaller id first. */
  wires: [number, number][] = [];
  nets: CircuitNet[] = [];
  private byId = new Map<number, CircuitNet>();
  private dirty = true;

  constructor(private readonly lookup: (id: number) => Entity | undefined) {}

  private find(a: number, b: number): number {
    const [p, q] = a < b ? [a, b] : [b, a];
    return this.wires.findIndex(([x, y]) => x === p && y === q);
  }

  connected(a: Entity, b: Entity): boolean {
    return this.find(a.id, b.id) >= 0;
  }

  connect(a: Entity, b: Entity) {
    if (a === b || this.connected(a, b)) return;
    this.wires.push(a.id < b.id ? [a.id, b.id] : [b.id, a.id]);
    this.dirty = true;
  }

  disconnect(a: Entity, b: Entity): boolean {
    const i = this.find(a.id, b.id);
    if (i < 0) return false;
    this.wires.splice(i, 1);
    this.dirty = true;
    return true;
  }

  /** Ids of the buildings wired to `id`. */
  partners(id: number): number[] {
    const out: number[] = [];
    for (const [a, b] of this.wires) {
      if (a === id) out.push(b);
      else if (b === id) out.push(a);
    }
    return out;
  }

  /** Drop every wire of a removed building; returns how many were removed. */
  removeEntity(id: number): number {
    const before = this.wires.length;
    this.wires = this.wires.filter(([a, b]) => a !== id && b !== id);
    if (this.wires.length !== before) this.dirty = true;
    return before - this.wires.length;
  }

  netOf(e: Entity): CircuitNet | null {
    if (this.dirty) this.rebuild();
    return this.byId.get(e.id) ?? null;
  }

  private rebuild() {
    for (const n of this.nets) for (const e of n.members) e.circuitOff = false;
    const parent = new Map<number, number>();
    const root = (i: number): number => {
      let r = i;
      while (parent.get(r) !== r) r = parent.get(r)!;
      parent.set(i, r);
      return r;
    };
    for (const [a, b] of this.wires) {
      if (!parent.has(a)) parent.set(a, a);
      if (!parent.has(b)) parent.set(b, b);
      parent.set(root(a), root(b));
    }
    const byRoot = new Map<number, CircuitNet>();
    this.byId.clear();
    let next = 1;
    for (const id of [...parent.keys()].sort((x, y) => x - y)) {
      const e = this.lookup(id);
      if (!e) continue;
      const r = root(id);
      let net = byRoot.get(r);
      if (!net) byRoot.set(r, (net = { id: next++, members: [], signals: new Map() }));
      net.members.push(e);
      this.byId.set(id, net);
    }
    this.nets = [...byRoot.values()];
    this.dirty = false;
  }

  /** Recompute signals and switch conditioned buildings. Runs before buildings update each tick. */
  update() {
    if (this.dirty) this.rebuild();
    for (const net of this.nets) {
      const sig = net.signals;
      sig.clear();
      const add = (item: string, n: number) => sig.set(item, (sig.get(item) ?? 0) + n);
      for (const e of net.members) e.circuitSignals(add);
      for (const e of net.members) e.circuitOff = !!e.cond && COND_TYPES.has(e.type) && !testCond(e.cond, sig);
    }
  }

  serialize(): [number, number][] {
    return this.wires.map(([a, b]) => [a, b]);
  }

  /** Restore wires, keeping only those between existing, wireable buildings. */
  load(list: unknown) {
    this.wires = [];
    if (Array.isArray(list)) {
      for (const w of list) {
        if (!Array.isArray(w)) continue;
        const a = this.lookup(w[0]);
        const b = this.lookup(w[1]);
        if (a && b && a !== b && WIRE_TYPES.has(a.type) && WIRE_TYPES.has(b.type)) this.connect(a, b);
      }
    }
    this.dirty = true;
  }

  markDirty() {
    this.dirty = true;
  }
}
