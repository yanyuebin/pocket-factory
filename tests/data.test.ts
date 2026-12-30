import { describe, expect, it } from 'vitest';
import { BUILD_ORDER, DEFAULT_RECIPES, ENTITIES, GOALS, ITEMS, RECIPES, RESOURCE_ITEMS, TECHS } from '../src/core/data';
import type { EntityType } from '../src/core/data';
import { OBSTACLE_LOOT } from '../src/core/world';

/** Raw materials that come from the map rather than a recipe. */
const NATURAL = new Set<string>([...RESOURCE_ITEMS.filter((r): r is string => !!r), ...Object.values(OBSTACLE_LOOT).flatMap((l) => Object.keys(l))]);
/** Machine needed to run each recipe category (hand-crafting covers 'craft'). */
const CATEGORY_MACHINE: Record<string, string> = { smelt: 'furnace', refine: 'refinery', chem: 'chemical-plant', centrifuge: 'centrifuge' };

/** Items obtainable with the given recipes unlocked (fixpoint over recipes whose inputs are obtainable). */
function obtainable(unlocked: Set<string>): Set<string> {
  const have = new Set(NATURAL);
  for (let changed = true; changed; ) {
    changed = false;
    for (const r of Object.values(RECIPES)) {
      if (!unlocked.has(r.id)) continue;
      const machine = CATEGORY_MACHINE[r.category];
      if (machine && !have.has(machine)) continue;
      if (!Object.keys(r.in).every((i) => have.has(i))) continue;
      for (const o of Object.keys(r.out)) {
        if (!have.has(o)) {
          have.add(o);
          changed = true;
        }
      }
    }
    // Space science comes back from rockets launched with a satellite.
    if (!have.has('white-science') && have.has('rocket-silo') && have.has('satellite') && ['lds', 'rocket-fuel', 'rcu'].every((i) => have.has(i))) {
      have.add('white-science');
      changed = true;
    }
    // Reactors turn fuel cells into depleted cells.
    if (!have.has('depleted-uranium-fuel-cell') && have.has('nuclear-reactor') && have.has('uranium-fuel-cell')) {
      have.add('depleted-uranium-fuel-cell');
      changed = true;
    }
  }
  return have;
}

describe('game data', () => {
  it('references only known items, recipes and techs', () => {
    for (const r of Object.values(RECIPES)) {
      for (const id of [...Object.keys(r.in), ...Object.keys(r.out)]) expect(ITEMS[id], `${r.id} uses ${id}`).toBeDefined();
    }
    for (const t of Object.values(TECHS)) {
      for (const u of t.unlocks) expect(RECIPES[u], `${t.id} unlocks ${u}`).toBeDefined();
      for (const p of t.prereq) expect(TECHS[p], `${t.id} needs ${p}`).toBeDefined();
      for (const p of Object.keys(t.packs)) expect(ITEMS[p]).toBeDefined();
    }
    for (const r of DEFAULT_RECIPES) expect(RECIPES[r]).toBeDefined();
  });

  it('every building has an item, a recipe and a toolbar slot', () => {
    for (const type of Object.keys(ENTITIES) as EntityType[]) {
      expect(ITEMS[type]?.place, type).toBe(type);
      expect(RECIPES[type], type).toBeDefined();
      expect(BUILD_ORDER, type).toContain(type);
    }
  });

  it('every non-default recipe is unlocked by some tech', () => {
    const unlockedByTech = new Set(Object.values(TECHS).flatMap((t) => t.unlocks));
    for (const id of Object.keys(RECIPES)) {
      expect(DEFAULT_RECIPES.includes(id) || unlockedByTech.has(id), `${id} can never be unlocked`).toBe(true);
    }
  });

  it('the whole tech tree can be researched from a new game, in some order, without deadlocks', () => {
    const unlocked = new Set(DEFAULT_RECIPES);
    const done = new Set<string>();
    for (let progress = true; progress; ) {
      progress = false;
      const have = obtainable(unlocked);
      for (const t of Object.values(TECHS)) {
        if (done.has(t.id) || !t.prereq.every((p) => done.has(p))) continue;
        if (!Object.keys(t.packs).every((p) => have.has(p)) || !have.has('lab')) continue;
        done.add(t.id);
        for (const u of t.unlocks) unlocked.add(u);
        progress = true;
      }
    }
    const stuck = Object.keys(TECHS).filter((t) => !done.has(t));
    expect(stuck).toEqual([]);
    const have = obtainable(unlocked);
    const unreachable = Object.keys(ITEMS).filter((i) => !have.has(i));
    expect(unreachable).toEqual([]);
  });

  it('every goal can be completed', () => {
    const all = new Set(Object.keys(RECIPES));
    const have = obtainable(all);
    for (const g of GOALS) {
      for (const item of g.anyOf ?? (g.item ? [g.item] : [])) expect(have.has(item), g.text).toBe(true);
      if (g.tech && g.tech !== '*') expect(TECHS[g.tech], g.text).toBeDefined();
    }
  });
});
