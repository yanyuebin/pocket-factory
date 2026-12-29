import { describe, expect, it } from 'vitest';
import type { Dir, EntityType } from '../src/core/data';
import { Entity, Generator, LogisticChest, Roboport } from '../src/core/entities';
import { Game } from '../src/core/game';
import { deserialize, serialize } from '../src/core/save';
import { Terrain } from '../src/core/world';

const SEED = 12345;

function run(g: Game, seconds: number) {
  for (let i = 0; i < Math.round(seconds * 60); i++) g.update();
}

function put<T extends Entity = Entity>(g: Game, type: EntityType, x: number, y: number, dir: Dir = 0): T {
  const e = g.place(type, x, y, dir, false);
  if (typeof e === 'string') throw new Error(`place ${type} at ${x},${y}: ${e}`);
  return e as T;
}

/** Powered roboport at (0, 20) with some robots parked. */
function network(g: Game, logistic = 0, construction = 0): Roboport {
  const r = put<Roboport>(g, 'roboport', 0, 20);
  put(g, 'pole', 4, 20);
  const gen = put<Generator>(g, 'generator', 5, 20);
  for (let i = 0; i < 30; i++) gen.insert('coal');
  r.logistic = logistic;
  r.construction = construction;
  return r;
}

/** Every iron plate anywhere: chests, backpack and robot cargo. */
function ironEverywhere(g: Game): number {
  let n = g.player.count('iron-plate');
  for (const e of g.entities.values()) n += e.contents()['iron-plate'] ?? 0;
  for (const t of g.logistics.tasks) if (t.item === 'iron-plate') n += t.cargo;
  return n;
}

describe('logistic robots', () => {
  it('stock requester chests from providers, then return to the roboport', () => {
    const g = new Game(SEED);
    const r = network(g, 5);
    const prov = put<LogisticChest>(g, 'passive-provider-chest', 12, 20);
    const req = put<LogisticChest>(g, 'requester-chest', -6, 20);
    prov.inv.add('iron-plate', 30);
    g.setRequest(req, 'iron-plate', 10);
    run(g, 1);
    expect(g.logistics.tasks.length).toBeGreaterThan(0);
    expect(r.flying).toBeGreaterThan(0);
    expect(ironEverywhere(g)).toBe(30);
    run(g, 25);
    expect(req.inv.count('iron-plate')).toBe(10);
    expect(prov.inv.count('iron-plate')).toBe(20);
    expect(g.logistics.tasks).toHaveLength(0);
    expect(r.logistic).toBe(5);
  });

  it('active providers are emptied into storage; chests outside the area are not in the network', () => {
    const g = new Game(SEED);
    network(g, 3);
    const ap = put<LogisticChest>(g, 'active-provider-chest', 10, 24);
    const st = put<LogisticChest>(g, 'storage-chest', -4, 24);
    const far = put<LogisticChest>(g, 'storage-chest', 60, 20);
    ap.inv.add('copper-plate', 9);
    expect(g.logistics.networkOf(far)).toBeNull();
    run(g, 30);
    expect(st.inv.count('copper-plate')).toBe(9);
    expect(ap.inv.isEmpty()).toBe(true);
  });

  it('a removed destination never loses the cargo; with no roboport left robots come back to the backpack', () => {
    const g = new Game(SEED);
    const r = network(g, 2);
    const prov = put<LogisticChest>(g, 'passive-provider-chest', 14, 20);
    const req = put<LogisticChest>(g, 'requester-chest', -10, 20);
    prov.inv.add('iron-plate', 8);
    g.setRequest(req, 'iron-plate', 8);
    run(g, 6); // robots have picked up and are on the way
    expect(g.logistics.tasks.some((t) => t.cargo > 0)).toBe(true);
    expect(g.remove(req)).toBe(true);
    expect(g.remove(r)).toBe(true);
    run(g, 30);
    expect(g.logistics.tasks).toHaveLength(0);
    expect(ironEverywhere(g)).toBe(8);
    expect(g.player.count('logistic-robot')).toBe(2);
  });

  it('keeps robots in flight (with cargo) across save and load', () => {
    const g = new Game(SEED);
    network(g, 4);
    const prov = put<LogisticChest>(g, 'passive-provider-chest', 14, 20);
    const req = put<LogisticChest>(g, 'requester-chest', -8, 20);
    prov.inv.add('iron-plate', 16);
    g.setRequest(req, 'iron-plate', 16);
    run(g, 6);
    const copy = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    expect(copy.logistics.tasks.length).toBe(g.logistics.tasks.length);
    expect(ironEverywhere(copy)).toBe(16);
    run(copy, 30);
    expect((copy.entityAt(-8, 20) as LogisticChest).inv.count('iron-plate')).toBe(16);
    expect((copy.entityAt(0, 20) as Roboport).logistic).toBe(4);
  });

  it('lets the player take items from and store items into the network', () => {
    const g = new Game(SEED);
    const r = network(g);
    const st = put<LogisticChest>(g, 'storage-chest', 8, 24);
    st.inv.add('circuit', 250);
    const n = g.logistics.networkOf(r)!;
    expect(g.logistics.stock(n).get('circuit')).toBe(250);
    expect(g.logistics.takeToPlayer(n, 'circuit')).toBe(200);
    expect(st.inv.count('circuit')).toBe(50);
    g.player.add('stone', 30);
    expect(g.logistics.storeFromPlayer(n, 'stone')).toBe(30);
    expect(st.inv.count('stone')).toBe(30);
  });
});

describe('construction robots', () => {
  it('build ghosts in range from network items, applying their settings', () => {
    const g = new Game(SEED);
    const r = network(g, 0, 2);
    const st = put<LogisticChest>(g, 'storage-chest', 8, 24);
    st.inv.add('assembler', 1);
    g.placeGhost({ type: 'assembler', x: 20, y: 30, dir: 0, recipe: 'iron-gear' });
    g.placeGhost({ type: 'chest', x: 200, y: 200, dir: 0 }); // out of range and uncharted: refused
    run(g, 30);
    const asm = g.entityAt(21, 31);
    expect(asm?.type).toBe('assembler');
    expect((asm as unknown as { recipe: string }).recipe).toBe('iron-gear');
    expect(st.inv.count('assembler')).toBe(0);
    expect(g.player.count('assembler')).toBe(0);
    expect(r.construction).toBe(2);
  });

  it('still build while every logistic robot is busy', () => {
    const g = new Game(SEED);
    network(g, 1, 1);
    const prov = put<LogisticChest>(g, 'passive-provider-chest', 12, 20);
    const req = put<LogisticChest>(g, 'requester-chest', -6, 20);
    prov.inv.add('iron-plate', 100);
    g.setRequest(req, 'iron-plate', 100); // keeps the only logistic robot busy
    const st = put<LogisticChest>(g, 'storage-chest', 8, 24);
    st.inv.add('chest', 1);
    g.placeGhost({ type: 'chest', x: 6, y: 28, dir: 0 });
    run(g, 15);
    expect(g.entityAt(6, 28)?.type).toBe('chest');
  });

  it('never lose the item when the ghost turns out to be blocked', () => {
    const g = new Game(SEED);
    const r = network(g, 0, 1);
    const st = put<LogisticChest>(g, 'storage-chest', 8, 24);
    st.inv.add('chest', 1);
    const gh = { type: 'chest' as const, x: 6, y: 28, dir: 0 as const };
    g.placeGhost(gh);
    run(g, 0.5);
    expect(g.logistics.tasks).toHaveLength(1);
    // Something gets built on the spot before the robot arrives.
    g.removeGhost(g.ghosts[0]);
    put(g, 'chest', 6, 28);
    run(g, 20);
    expect(st.inv.count('chest')).toBe(1);
    expect(r.construction).toBe(1);
  });

  it('keep the item when the spot is still blocked on arrival (tree, backpack too full to clear it)', () => {
    const g = new Game(SEED);
    const r = network(g, 0, 1);
    const st = put<LogisticChest>(g, 'storage-chest', 8, 24);
    st.inv.add('chest', 1);
    let tree: [number, number] | null = null;
    for (let y = 31; y < 70 && !tree; y++) for (let x = -40; x < 40 && !tree; x++) if (g.world.obstacle(x, y) === Terrain.Tree) tree = [x, y];
    g.placeGhost({ type: 'chest', x: tree![0], y: tree![1], dir: 0 });
    g.player.add('stone', g.player.slots * 50); // no room for the wood
    run(g, 40);
    expect(g.world.obstacle(tree![0], tree![1])).toBe(Terrain.Tree);
    expect(st.inv.count('chest') + g.logistics.tasks.reduce((s, t) => s + t.cargo, 0)).toBe(1);
    expect(r.construction + g.logistics.tasks.length).toBe(1);
  });

  it('a requester blueprint keeps its requests', () => {
    const g = new Game(SEED);
    network(g);
    const req = put<LogisticChest>(g, 'requester-chest', 8, 24);
    g.setRequest(req, 'coal', 50);
    const bp = g.createBlueprint(8, 24, 8, 24)!;
    expect(bp.entities[0].requests).toEqual([{ item: 'coal', count: 50 }]);
  });
});
