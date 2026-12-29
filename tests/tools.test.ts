import { describe, expect, it } from 'vitest';
import { decodeBlueprint, encodeBlueprint } from '../src/core/blueprint';
import type { Dir, EntityType } from '../src/core/data';
import { Assembler, Belt, Chest, Entity, Underground } from '../src/core/entities';
import { Game } from '../src/core/game';
import { deserialize, serialize } from '../src/core/save';

const SEED = 12345;
const E = 1;

function put<T extends Entity = Entity>(g: Game, type: EntityType, x: number, y: number, dir: Dir = 0): T {
  const e = g.place(type, x, y, dir, false);
  if (typeof e === 'string') throw new Error(`place ${type} at ${x},${y}: ${e}`);
  return e as T;
}

describe('deconstruction planner', () => {
  it('removes every building and ghost touching the box and refunds them', () => {
    const g = new Game(SEED);
    put(g, 'belt', 0, 0, E);
    put(g, 'belt', 1, 0, E);
    const c = put<Chest>(g, 'chest', 2, 1);
    c.insert('coal');
    put(g, 'assembler', 1, 2); // partly inside the box
    put(g, 'belt', 9, 9); // outside
    g.placeGhost({ type: 'chest', x: 0, y: 1, dir: 0 });
    expect(g.deconstructArea(2, 2, 0, 0)).toEqual({ removed: 4, failed: 0, cleared: 0 });
    expect(g.ghosts).toEqual([]);
    expect(g.entities.size).toBe(1);
    expect(g.player.toJSON()).toEqual({ belt: 2, chest: 1, coal: 1, assembler: 1 });
  });
});

describe('undo', () => {
  it('undoes a whole drag gesture at once', () => {
    const g = Game.create(SEED);
    g.player.add('belt', 3);
    g.undoBegin();
    for (let x = 0; x < 3; x++) g.place('belt', x, 0, E);
    g.undoEnd();
    expect(g.player.count('belt')).toBe(0);
    expect(g.undo()).toBe('已撤销');
    expect(g.entities.size).toBe(0);
    expect(g.player.count('belt')).toBe(3);
    expect(g.canUndo()).toBe(false);
  });

  it('restores a removed machine with its contents, taking them back from the backpack', () => {
    const g = new Game(SEED);
    const asm = put<Assembler>(g, 'assembler', 0, 0);
    g.setRecipe(asm, 'iron-gear');
    asm.insert('iron-plate');
    g.undoBegin();
    expect(g.remove(asm)).toBe(true);
    g.undoEnd();
    expect(g.player.toJSON()).toEqual({ assembler: 1, 'iron-plate': 1 });
    g.undo();
    const back = g.entityAt(1, 1) as Assembler;
    expect(back.recipe).toBe('iron-gear');
    expect(back.inputs['iron-plate']).toBe(1);
    expect(g.player.isEmpty()).toBe(true);
  });

  it('undoes rotations, belt upgrades and ghost pastes; re-pairs undergrounds', () => {
    const g = new Game(SEED);
    const b = put<Belt>(g, 'belt', 0, 0, E);
    g.undoBegin();
    g.rotate(b);
    g.undoEnd();
    g.undo();
    expect(b.dir).toBe(E);

    g.player.add('fast-belt', 1);
    g.undoBegin();
    g.replaceEntity(b, 'fast-belt');
    g.undoEnd();
    expect(g.entityAt(0, 0)!.type).toBe('fast-belt');
    g.undo();
    expect(g.entityAt(0, 0)!.type).toBe('belt');
    expect(g.player.count('fast-belt')).toBe(1);

    const bp = g.createBlueprint(0, 0, 0, 0)!;
    g.undoBegin();
    g.pasteBlueprint(bp, 5, 5);
    g.undoEnd();
    expect(g.ghosts).toHaveLength(1);
    g.undo();
    expect(g.ghosts).toHaveLength(0);

    const a = put<Underground>(g, 'underground', 0, 3, E);
    const z = put<Underground>(g, 'underground', 4, 3, E);
    g.undoBegin();
    g.remove(z);
    g.undoEnd();
    expect(a.partner).toBeNull();
    g.undo();
    expect(a.partner).toBe(z.id);
    expect((g.entityAt(4, 3) as Underground).mode).toBe('out');
  });

  it('reports what could not be restored', () => {
    const g = new Game(SEED);
    const c = put<Chest>(g, 'chest', 0, 0);
    g.undoBegin();
    g.remove(c);
    g.undoEnd();
    g.player.remove('chest', 1); // used elsewhere
    expect(g.undo()).toMatch('1 项无法恢复');
    expect(g.entityAt(0, 0)).toBeUndefined();
  });
});

describe('fast replace', () => {
  it('swaps machines in place keeping id, recipe and contents; undo swaps back', () => {
    const g = new Game(SEED);
    const asm = put<Assembler>(g, 'assembler', 0, 0);
    g.setRecipe(asm, 'iron-gear');
    asm.insert('iron-plate');
    g.player.add('assembler-2', 1);
    g.undoBegin();
    expect(g.replaceEntity(asm, 'assembler-2')).toBeNull();
    g.undoEnd();
    const up = g.entityAt(1, 1) as Assembler;
    expect(up.type).toBe('assembler-2');
    expect(up.id).toBe(asm.id);
    expect(up.recipe).toBe('iron-gear');
    expect(up.inputs['iron-plate']).toBe(1);
    expect(g.player.toJSON()).toEqual({ assembler: 1 });
    expect(g.replaceEntity(up, 'chemical-plant')).toMatch('不能替换');
    g.undo();
    expect(g.entityAt(1, 1)!.type).toBe('assembler');
    expect(g.player.toJSON()).toEqual({ 'assembler-2': 1 });
  });

  it('refuses to squeeze a full steel chest into an iron chest', () => {
    const g = new Game(SEED);
    const c = put<Chest>(g, 'steel-chest', 0, 0);
    c.inv.add('stone', 50 * 20);
    g.player.add('chest', 1);
    expect(g.replaceEntity(c, 'chest')).toMatch('放不进');
    expect(g.entityAt(0, 0)!.type).toBe('steel-chest');
  });

  it('upgrades both halves of an underground pair together, keeping items in the tunnel', () => {
    const g = new Game(SEED);
    const a = put<Underground>(g, 'underground', 0, 0, E);
    const z = put<Underground>(g, 'underground', 5, 0, E);
    a.insert('coal');
    g.player.add('fast-underground', 1);
    expect(g.replaceEntity(z, 'fast-underground')).toMatch('需要 2 个');
    g.player.add('fast-underground', 1);
    expect(g.replaceEntity(z, 'fast-underground')).toBeNull();
    const [na, nz] = [g.entityAt(0, 0) as Underground, g.entityAt(5, 0) as Underground];
    expect([na.type, nz.type]).toEqual(['fast-underground', 'fast-underground']);
    expect([na.partner, nz.partner, nz.mode]).toEqual([z.id, a.id, 'out']);
    expect(na.items.map((i) => i.item)).toEqual(['coal']);
    expect(g.player.count('underground')).toBe(2);
  });

  it('powers an inserter upgraded to a fast inserter', () => {
    const g = new Game(SEED);
    put(g, 'inserter', 0, 0, E);
    put(g, 'pole', 1, 0);
    g.player.add('fast-inserter', 1);
    g.replaceEntity(g.entityAt(0, 0)!, 'fast-inserter');
    g.update();
    expect(g.entityAt(0, 0)!.net).not.toBeNull();
  });
});

describe('upgrade planner', () => {
  it('marks unlocked upgrades in a box, and the drone swaps them when items arrive', () => {
    const g = new Game(SEED);
    put(g, 'belt', 0, 0, E);
    put(g, 'belt', 1, 0, E);
    put(g, 'lab', 0, 2); // nothing to upgrade to
    expect(g.markUpgradeArea(0, 0, 3, 4)).toEqual({ marked: 0, cleared: 0 }); // fast belts still locked
    g.completeResearch('logistics-2');
    g.completeResearch('logistics-3');
    expect(g.markUpgradeArea(0, 0, 3, 4, 'next')).toEqual({ marked: 2, cleared: 0 });
    expect(g.upgrades.get(g.entityAt(0, 0)!.id)).toBe('fast-belt');
    expect(g.markUpgradeArea(0, 0, 3, 4, 'max')).toEqual({ marked: 2, cleared: 0 });
    expect(g.ghostNeeds()).toEqual({ 'express-belt': 2 });
    for (let i = 0; i < 60; i++) g.update();
    expect(g.entityAt(0, 0)!.type).toBe('belt'); // waits for items
    g.player.add('express-belt', 2);
    for (let i = 0; i < 60; i++) g.update();
    expect([g.entityAt(0, 0)!.type, g.entityAt(1, 0)!.type]).toEqual(['express-belt', 'express-belt']);
    expect(g.upgrades.size).toBe(0);
    expect(g.player.count('belt')).toBe(2);
  });

  it('dragging over marked buildings again cancels; marking is undoable and saved', () => {
    const g = new Game(SEED);
    put(g, 'chest', 0, 0);
    const a = put<Underground>(g, 'underground', 0, 2, E);
    put(g, 'underground', 3, 2, E);
    g.completeResearch('steel-processing');
    g.completeResearch('logistics-2');
    g.undoBegin();
    expect(g.markUpgradeArea(0, 0, 3, 2)).toEqual({ marked: 2, cleared: 0 }); // the pair counts once
    g.undoEnd();
    expect(g.ghostNeeds()).toEqual({ 'steel-chest': 1, 'fast-underground': 2 });
    const back = deserialize(JSON.parse(JSON.stringify(serialize(g))));
    expect([...back.upgrades]).toEqual([...g.upgrades]);
    expect(g.markUpgradeArea(3, 2, 3, 2)).toEqual({ marked: 0, cleared: 1 }); // exit half clears the pair's mark
    expect(g.upgrades.has(a.id)).toBe(false);
    g.undo();
    expect(g.upgrades.size).toBe(0);
  });
});

describe('blueprint strings', () => {
  it('round-trip through export/import and reject garbage', () => {
    const g = new Game(SEED);
    put(g, 'belt', 3, 3, E);
    put(g, 'underground', 4, 3, E);
    put(g, 'underground', 7, 3, E);
    const bp = g.createBlueprint(3, 3, 7, 3)!;
    bp.name = '我的蓝图';
    const text = encodeBlueprint(bp);
    expect(text.startsWith('PF1:')).toBe(true);
    const back = g.importBlueprint(text)!;
    expect(back.name).toBe('我的蓝图');
    expect(back.entities).toEqual(bp.entities);
    expect([back.w, back.h]).toEqual([bp.w, bp.h]);
    expect(decodeBlueprint('hello', 1)).toBeNull();
    expect(decodeBlueprint('PF1:' + btoa('{"entities":[{"type":"nuke","x":0,"y":0,"dir":0}]}'), 1)).toBeNull();
  });
});
