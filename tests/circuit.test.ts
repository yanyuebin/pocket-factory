import { describe, expect, it } from 'vitest';
import type { Dir, EntityType } from '../src/core/data';
import { decodeBlueprint, encodeBlueprint } from '../src/core/blueprint';
import { testCond } from '../src/core/circuit';
import { Belt, Chest, ConstantCombinator, Entity, Generator, Inserter, SmallLamp } from '../src/core/entities';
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

function wire(g: Game, a: Entity, b: Entity) {
  const r = g.toggleWire(a, b);
  if (!r.ok) throw new Error(r.msg);
}

describe('circuit conditions', () => {
  it('compares a signal with a value', () => {
    const s = new Map([['iron-plate', 5]]);
    expect(testCond({ signal: 'iron-plate', op: '<', value: 10 }, s)).toBe(true);
    expect(testCond({ signal: 'iron-plate', op: '≥', value: 6 }, s)).toBe(false);
    expect(testCond({ signal: 'copper-plate', op: '=', value: 0 }, s)).toBe(true);
    expect(testCond({ signal: null, op: '>', value: 99 }, s)).toBe(true);
  });
});

describe('circuit network', () => {
  it('an inserter wired to its target chest stops when the chest holds enough', () => {
    const g = new Game(SEED);
    g.player.add('red-wire', 5);
    const src = put<Chest>(g, 'chest', 0, 20);
    const ins = put<Inserter>(g, 'inserter', 0, 21, 2);
    const dst = put<Chest>(g, 'chest', 0, 22);
    src.inv.add('iron-plate', 50);
    wire(g, ins, dst);
    expect(g.player.count('red-wire')).toBe(4);
    g.setCondition(ins, { signal: 'iron-plate', op: '<', value: 10 });
    run(g, 30);
    expect(dst.inv.count('iron-plate')).toBe(10);
    expect(ins.status).toBe('disabled');
    expect(g.circuit.netOf(dst)!.signals.get('iron-plate')).toBe(10);
    // Taking some out re-enables it.
    dst.inv.remove('iron-plate', 5);
    run(g, 10);
    expect(dst.inv.count('iron-plate')).toBe(10);
  });

  it('unwired buildings ignore their condition', () => {
    const g = new Game(SEED);
    const src = put<Chest>(g, 'chest', 0, 20);
    const ins = put<Inserter>(g, 'inserter', 0, 21, 2);
    const dst = put<Chest>(g, 'chest', 0, 22);
    src.inv.add('iron-plate', 5);
    g.setCondition(ins, { signal: 'iron-plate', op: '>', value: 100 });
    run(g, 10);
    expect(dst.inv.count('iron-plate')).toBe(5);
  });

  it('belts stop while disabled; constant combinators add to chest contents; lamps follow conditions', () => {
    const g = new Game(SEED);
    g.player.add('red-wire', 10);
    const belt = put<Belt>(g, 'belt', 0, 20, 1);
    put(g, 'belt', 1, 20, 1);
    const cc = put<ConstantCombinator>(g, 'constant-combinator', 0, 22);
    const chest = put<Chest>(g, 'chest', 2, 22);
    const lamp = put<SmallLamp>(g, 'small-lamp', 4, 22);
    put(g, 'pole', 4, 23);
    const gen = put<Generator>(g, 'generator', 5, 23);
    for (let i = 0; i < 5; i++) gen.insert('coal');
    wire(g, belt, cc);
    wire(g, cc, chest);
    wire(g, chest, lamp);
    expect(g.circuit.netOf(lamp)!.members).toHaveLength(4);
    g.setConstant(cc, 'copper-plate', 3);
    chest.inv.add('copper-plate', 4);
    g.setCondition(belt, { signal: 'copper-plate', op: '<', value: 5 });
    g.setCondition(lamp, { signal: 'copper-plate', op: '>', value: 5 });
    belt.insert('coal');
    const pos = belt.items[0].pos;
    run(g, 1);
    expect(g.circuit.netOf(lamp)!.signals.get('copper-plate')).toBe(7);
    expect(belt.status).toBe('disabled');
    expect(belt.items[0].pos).toBe(pos);
    expect(lamp.lit).toBe(true);
    chest.inv.remove('copper-plate', 4);
    run(g, 1);
    expect(lamp.lit).toBe(false);
    expect(lamp.status).toBe('disabled');
    expect(belt.items.length + (g.entityAt(1, 20) as Belt).items.length).toBe(1);
    expect(belt.items.length === 0 || belt.items[0].pos > pos).toBe(true);
  });

  it('wires: reach limit, toggle to unwire, refunded on removal and restored by undo', () => {
    const g = new Game(SEED);
    g.player.add('red-wire', 3);
    const a = put<Chest>(g, 'chest', 0, 20);
    const b = put<Chest>(g, 'chest', 5, 20);
    const far = put<Chest>(g, 'chest', 20, 20);
    const furnace = put(g, 'furnace', 0, 24);
    expect(g.toggleWire(a, far).ok).toBe(false);
    expect(g.toggleWire(a, furnace).ok).toBe(false);
    wire(g, a, b);
    expect(g.circuit.connected(a, b)).toBe(true);
    expect(g.toggleWire(b, a).msg).toBe('已断开导线');
    expect(g.player.count('red-wire')).toBe(3);
    wire(g, a, b);
    g.undoBegin();
    expect(g.remove(b)).toBe(true);
    g.undoEnd();
    expect(g.circuit.wires).toHaveLength(0);
    expect(g.player.count('red-wire')).toBe(3);
    expect(g.player.count('chest')).toBe(1);
    g.undo();
    const back = g.entityAt(5, 20)!;
    expect(g.circuit.connected(a, back)).toBe(true);
    expect(g.player.count('red-wire')).toBe(2);
    expect(g.player.count('chest')).toBe(0);
  });

  it('wires, conditions and constant signals survive save/load and blueprints', () => {
    const g = new Game(SEED);
    g.player.add('red-wire', 3);
    const ins = put<Inserter>(g, 'inserter', 0, 21, 2);
    const cc = put<ConstantCombinator>(g, 'constant-combinator', 1, 21);
    wire(g, ins, cc);
    g.setCondition(ins, { signal: 'coal', op: '≥', value: 2 });
    g.setConstant(cc, 'coal', 1);
    const g2 = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    const ins2 = g2.entityAt(0, 21)!;
    const cc2 = g2.entityAt(1, 21) as ConstantCombinator;
    expect(g2.circuit.connected(ins2, cc2)).toBe(true);
    expect(ins2.cond).toEqual({ signal: 'coal', op: '≥', value: 2 });
    expect(cc2.signals).toEqual([{ item: 'coal', count: 1 }]);
    g2.update();
    expect(ins2.circuitOff).toBe(true);

    const bp = g.createBlueprint(0, 21, 1, 21)!;
    const copy = decodeBlueprint(encodeBlueprint(bp), 9)!;
    expect(copy.entities.find((e) => e.type === 'inserter')!.cond).toEqual({ signal: 'coal', op: '≥', value: 2 });
    expect(copy.entities.find((e) => e.type === 'constant-combinator')!.signals).toEqual([{ item: 'coal', count: 1 }]);
  });
});
