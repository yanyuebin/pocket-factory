import { describe, expect, it } from 'vitest';
import { decodeBlueprint, encodeBlueprint } from '../src/core/blueprint';
import type { Dir, EntityType } from '../src/core/data';
import { Assembler, Belt, Chest, Entity, Underground } from '../src/core/entities';
import { Game } from '../src/core/game';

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
    expect(g.deconstructArea(2, 2, 0, 0)).toEqual({ removed: 4, failed: 0 });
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
    g.replaceBelt(b, 'fast-belt');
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
