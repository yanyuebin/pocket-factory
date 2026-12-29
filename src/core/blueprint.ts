import { ENTITIES } from './data';
import type { Dir, EntityType } from './data';
import { Assembler, Chest, Entity, Inserter, Splitter, Underground } from './entities';

/** One entity inside a blueprint (relative coords) or a ghost (absolute coords). */
export interface BpEntity {
  type: EntityType;
  x: number;
  y: number;
  dir: Dir;
  mode?: 'in' | 'out';
  recipe?: string | null;
  filter?: string | null;
  limit?: number | null;
}

export interface Blueprint {
  id: number;
  name: string;
  w: number;
  h: number;
  entities: BpEntity[];
}

export function captureEntity(e: Entity): BpEntity {
  const b: BpEntity = { type: e.type, x: e.x, y: e.y, dir: e.dir };
  if (e instanceof Underground) b.mode = e.mode;
  if (e instanceof Assembler && e.recipe) b.recipe = e.recipe;
  if ((e instanceof Splitter || e instanceof Inserter) && e.filter) b.filter = e.filter;
  if (e instanceof Chest && e.limit !== null) b.limit = e.limit;
  return b;
}

/** Build a blueprint from entities, normalised so the bounding box starts at (0, 0). */
export function makeBlueprint(entities: Entity[], id: number, name: string): Blueprint | null {
  if (entities.length === 0) return null;
  const minX = Math.min(...entities.map((e) => e.x));
  const minY = Math.min(...entities.map((e) => e.y));
  const maxX = Math.max(...entities.map((e) => e.x + e.size));
  const maxY = Math.max(...entities.map((e) => e.y + e.size));
  return {
    id,
    name,
    w: maxX - minX,
    h: maxY - minY,
    entities: entities.map((e) => ({ ...captureEntity(e), x: e.x - minX, y: e.y - minY })),
  };
}

/** Rotate a blueprint 90° clockwise. */
export function rotateBlueprint(bp: Blueprint): Blueprint {
  return {
    ...bp,
    w: bp.h,
    h: bp.w,
    entities: bp.entities.map((e) => {
      const s = ENTITIES[e.type].size;
      return {
        ...e,
        x: bp.h - e.y - s,
        y: e.x,
        dir: (ENTITIES[e.type].rotatable ? (e.dir + 1) % 4 : e.dir) as Dir,
      };
    }),
  };
}

/** Item counts needed to build a list of blueprint entities. */
export function bpCost(entities: BpEntity[]): Record<string, number> {
  const bag: Record<string, number> = {};
  for (const e of entities) bag[e.type] = (bag[e.type] ?? 0) + 1;
  return bag;
}
