import { CIRCUIT, ENTITIES, ITEMS, MODULE_SLOTS, MODULES } from './data';
import type { Dir, EntityType } from './data';
import type { CircuitCond } from './circuit';
import { Assembler, Chest, ConstantCombinator, Entity, Inserter, LogisticChest, parseCond, Rail, Splitter, TrainStop, Underground } from './entities';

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
  modules?: string[];
  requests?: { item: string; count: number }[];
  /** Rails: connected directions (bitmask). Train stops: station name. */
  links?: number;
  station?: string;
  /** Circuit enable condition; constant combinator signals. (Wires themselves are not copied.) */
  cond?: CircuitCond;
  signals?: { item: string; count: number }[];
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
  if (e instanceof LogisticChest && e.requests.length) b.requests = e.requests.map((r) => ({ ...r }));
  if (e instanceof Rail) b.links = e.links;
  if (e instanceof TrainStop) b.station = e.name;
  if (e.cond) b.cond = { ...e.cond };
  if (e instanceof ConstantCombinator && e.signals.length) b.signals = e.signals.map((s) => ({ ...s }));
  if (e.modules.length) b.modules = [...e.modules];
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
        ...(e.links !== undefined ? { links: ((e.links << 1) | (e.links >> 3)) & 15 } : {}),
      };
    }),
  };
}

/** Item counts needed to build a list of blueprint entities. */
export function bpCost(entities: BpEntity[]): Record<string, number> {
  const bag: Record<string, number> = {};
  for (const e of entities) {
    bag[e.type] = (bag[e.type] ?? 0) + 1;
    for (const m of e.modules ?? []) bag[m] = (bag[m] ?? 0) + 1;
  }
  return bag;
}

const STRING_PREFIX = 'PF1:';

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function fromBase64(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** Shareable text form of a blueprint. */
export function encodeBlueprint(bp: Blueprint): string {
  return STRING_PREFIX + toBase64(JSON.stringify({ name: bp.name, entities: bp.entities }));
}

/** Parse a blueprint string; returns null if it is not a valid Pocket Factory blueprint. */
export function decodeBlueprint(text: string, id: number): Blueprint | null {
  const s = text.trim();
  if (!s.startsWith(STRING_PREFIX)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(fromBase64(s.slice(STRING_PREFIX.length)));
  } catch {
    return null;
  }
  const d = raw as { name?: unknown; entities?: unknown };
  if (!Array.isArray(d.entities) || d.entities.length === 0 || d.entities.length > 5000) return null;
  const entities: BpEntity[] = [];
  for (const e of d.entities as Record<string, unknown>[]) {
    const type = e.type as EntityType;
    const def = ENTITIES[type];
    if (!def || !Number.isInteger(e.x) || !Number.isInteger(e.y) || !Number.isInteger(e.dir)) return null;
    const b: BpEntity = { type, x: e.x as number, y: e.y as number, dir: (((e.dir as number) % 4) + 4) % 4 as Dir };
    if (e.mode === 'in' || e.mode === 'out') b.mode = e.mode;
    if (typeof e.recipe === 'string') b.recipe = e.recipe;
    if (typeof e.filter === 'string') b.filter = e.filter;
    if (typeof e.limit === 'number') b.limit = e.limit;
    if (Array.isArray(e.requests)) {
      const reqs = (e.requests as { item?: unknown; count?: unknown }[])
        .filter((r) => typeof r.item === 'string' && ITEMS[r.item] && typeof r.count === 'number' && r.count > 0)
        .map((r) => ({ item: r.item as string, count: Math.round(r.count as number) }));
      if (reqs.length) b.requests = reqs;
    }
    if (typeof e.links === 'number') b.links = e.links & 15;
    if (typeof e.station === 'string') b.station = e.station.slice(0, 30);
    const cond = parseCond(e.cond);
    if (cond) b.cond = cond;
    if (Array.isArray(e.signals)) {
      const sigs = (e.signals as { item?: unknown; count?: unknown }[])
        .filter((s) => typeof s.item === 'string' && ITEMS[s.item] && typeof s.count === 'number' && Number.isFinite(s.count))
        .slice(0, CIRCUIT.combinatorSignals)
        .map((s) => ({ item: s.item as string, count: Math.round(s.count as number) }));
      if (sigs.length) b.signals = sigs;
    }
    if (Array.isArray(e.modules)) {
      const mods = (e.modules as unknown[]).filter((m): m is string => typeof m === 'string' && !!MODULES[m]).slice(0, MODULE_SLOTS[type] ?? 0);
      if (mods.length) b.modules = mods;
    }
    entities.push(b);
  }
  // Normalise so the bounding box starts at (0, 0).
  const minX = Math.min(...entities.map((e) => e.x));
  const minY = Math.min(...entities.map((e) => e.y));
  for (const e of entities) {
    e.x -= minX;
    e.y -= minY;
  }
  const w = Math.max(...entities.map((e) => e.x + ENTITIES[e.type].size));
  const h = Math.max(...entities.map((e) => e.y + ENTITIES[e.type].size));
  const name = typeof d.name === 'string' && d.name ? d.name.slice(0, 40) : `蓝图 ${id}`;
  return { id, name, w, h, entities };
}
