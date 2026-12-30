import { canFastReplace, ENTITIES, TECHS } from './data';
import type { Blueprint, BpEntity } from './blueprint';
import type { ProductionStats } from './stats';
import type { EntityType } from './data';
import { restoreEntity, RocketSilo } from './entities';
import { Game } from './game';
import type { CraftJob, ManualMine } from './game';
import type { RobotTask } from './logistics';
import type { TrainSystem } from './trains';
import { chunkOf, tileKey } from './world';

export const SAVE_VERSION = 1;
export const SAVE_KEY = 'pocket-factory-save-v1';
/** Bumped when world generation adds terrain that could land under existing buildings. */
export const WORLD_VERSION = 2;

/**
 * Tiles that must stay plain land when an older save meets the new terrain generator:
 * every building footprint plus drill mining areas, so nothing ends up in a lake or a forest.
 */
function legacyLandTiles(entities: Record<string, unknown>[]): string[] {
  const keys: string[] = [];
  for (const raw of entities) {
    const d = raw as { type: EntityType; x: number; y: number };
    const def = ENTITIES[d.type];
    if (!def) continue;
    const area = Math.max(def.size, def.miningArea ?? 0);
    const off = (area - def.size) / 2;
    for (let dy = 0; dy < area; dy++) for (let dx = 0; dx < area; dx++) keys.push(tileKey(d.x - off + dx, d.y - off + dy));
  }
  return keys;
}

export interface SaveData {
  version: number;
  seed: number;
  tick: number;
  nextId: number;
  savedAt: number;
  player: Record<string, number>;
  craftQueue: CraftJob[];
  manual: ManualMine | null;
  produced: Record<string, number>;
  entities: Record<string, unknown>[];
  mined: [string, number][];
  /** 2+: world has water/trees/rocks. Older saves get the tiles under their buildings forced to land. */
  worldVersion?: number;
  cleared?: string[];
  /** Explored chunk keys; older saves chart the area around their buildings. */
  charted?: string[];
  researched?: string[];
  researchUnits?: Record<string, number>;
  techLevels?: Record<string, number>;
  research?: string | null;
  researchQueue?: string[];
  stats?: ReturnType<ProductionStats['serialize']>;
  ghosts?: BpEntity[];
  /** Robots in flight (with their cargo). */
  robots?: RobotTask[];
  trains?: ReturnType<TrainSystem['serialize']>;
  /** Circuit wires as entity id pairs. */
  wires?: [number, number][];
  upgrades?: [number, EntityType][];
  blueprints?: Blueprint[];
  nextBlueprintId?: number;
  launches?: number;
  camera?: { x: number; y: number; zoom: number };
}

export function serialize(g: Game, camera?: SaveData['camera']): SaveData {
  return {
    version: SAVE_VERSION,
    seed: g.seed,
    tick: g.tick,
    nextId: g.nextId,
    savedAt: Date.now(),
    player: g.player.toJSON(),
    craftQueue: g.craftQueue,
    manual: g.manual,
    produced: g.produced,
    entities: [...g.entities.values()].map((e) => e.serialize()),
    mined: [...g.world.modified.entries()],
    worldVersion: WORLD_VERSION,
    cleared: [...g.world.cleared],
    charted: [...g.charted],
    researched: [...g.researched],
    researchUnits: g.researchUnits,
    techLevels: g.techLevels,
    research: g.research,
    researchQueue: g.researchQueue,
    stats: g.stats.serialize(),
    ghosts: g.ghosts,
    robots: g.logistics.serialize(),
    trains: g.trains.serialize(),
    wires: g.circuit.serialize(),
    upgrades: [...g.upgrades],
    blueprints: g.blueprints,
    nextBlueprintId: g.nextBlueprintId,
    launches: g.launches,
    camera,
  };
}

export function deserialize(data: SaveData): Game {
  if (data.version !== SAVE_VERSION) throw new Error(`Unsupported save version ${data.version}`);
  const g = new Game(data.seed);
  g.world.loadModified(data.mined ?? []);
  g.world.loadCleared(data.cleared ?? []);
  if ((data.worldVersion ?? 1) < WORLD_VERSION) g.world.loadCleared(legacyLandTiles(data.entities ?? []));
  g.tick = data.tick ?? 0;
  g.player.load(data.player);
  g.craftQueue = data.craftQueue ?? [];
  g.manual = data.manual ?? null;
  g.produced = data.produced ?? {};
  for (const t of data.researched ?? []) if (TECHS[t]) g.completeResearch(t);
  g.events.length = 0;
  g.researchUnits = { ...(data.researchUnits ?? {}) };
  for (const [id, lv] of Object.entries(data.techLevels ?? {})) if (TECHS[id]?.infinite && lv > 0) g.techLevels[id] = lv;
  g.research = data.research && g.techAvailable(data.research) ? data.research : null;
  g.researchQueue = (data.researchQueue ?? []).filter((t) => TECHS[t] && !g.researched.has(t));
  g.stats.load(data.stats);
  for (const raw of data.entities ?? []) {
    const d = raw as { type: EntityType };
    if (!ENTITIES[d.type]) continue;
    g.addEntity(restoreEntity(raw as Record<string, unknown>));
  }
  g.nextId = Math.max(g.nextId, data.nextId ?? 1);
  if (data.charted) for (const k of data.charted) g.charted.add(k);
  else {
    // Saves from before map charting: explore around everything already built or planned.
    for (const p of [...(data.entities ?? []), ...(data.ghosts ?? [])] as { x: number; y: number }[]) g.chartArea(chunkOf(p.x), chunkOf(p.y), 1);
  }
  for (const gh of data.ghosts ?? []) if (ENTITIES[gh.type]) g.placeGhost(gh);
  g.logistics.load(data.robots);
  g.trains.load(data.trains);
  g.circuit.load(data.wires);
  for (const [id, t] of data.upgrades ?? []) {
    const e = g.entities.get(id);
    if (e && canFastReplace(e.type, t)) g.upgrades.set(id, t);
  }
  g.blueprints = (data.blueprints ?? []).filter((b) => b.entities.every((e) => ENTITIES[e.type]));
  g.nextBlueprintId = data.nextBlueprintId ?? g.blueprints.length + 1;
  g.launches = data.launches ?? 0;
  // App closed during the first launch animation: still show the victory screen.
  if (g.launches === 1) for (const e of g.entities.values()) if (e instanceof RocketSilo && e.launchTicks > 0) g.victory = true;
  return g;
}

export interface Storage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function saveToStorage(storage: Storage, g: Game, camera?: SaveData['camera']) {
  storage.setItem(SAVE_KEY, JSON.stringify(serialize(g, camera)));
}

/**
 * Read the stored save. Returns null when there is none; throws when one exists but is unreadable,
 * so the caller can back it up instead of overwriting it with a new game.
 */
export function loadFromStorage(storage: Storage): SaveData | null {
  const raw = storage.getItem(SAVE_KEY);
  if (!raw) return null;
  return JSON.parse(raw) as SaveData;
}
