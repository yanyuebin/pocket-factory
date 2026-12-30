import { OIL_CODE, RESOURCE_ITEMS, URANIUM_CODE } from './data';
import { fbm, hash2, valueNoise } from './noise';

export const CHUNK = 32;

/** Terrain on top of the ground. */
export const Terrain = {
  Land: 0,
  Water: 1,
  Tree: 2,
  Rock: 3,
  HugeRock: 4,
  Cliff: 5,
} as const;
export type Terrain = (typeof Terrain)[keyof typeof Terrain];

/** Items dropped when clearing an obstacle (cliffs drop nothing and need explosives). */
export const OBSTACLE_LOOT: Record<number, Record<string, number>> = {
  [Terrain.Tree]: { wood: 4 },
  [Terrain.Rock]: { stone: 20 },
  [Terrain.HugeRock]: { stone: 24, coal: 24 },
  [Terrain.Cliff]: {},
};
export const OBSTACLE_NAME: Record<number, string> = {
  [Terrain.Tree]: '树',
  [Terrain.Rock]: '石头',
  [Terrain.HugeRock]: '巨石',
  [Terrain.Cliff]: '悬崖',
};

interface Chunk {
  types: Uint8Array;
  amounts: Uint32Array;
  terrain: Uint8Array;
}

interface StarterPatch {
  code: number;
  x: number;
  y: number;
  r: number;
}

// Guaranteed resource patches around spawn so every new game is playable.
// Kept close to the origin so they are visible on a portrait phone screen.
const STARTER_PATCHES: StarterPatch[] = [
  { code: 1, x: -6, y: -8, r: 4.5 },
  { code: 2, x: 6, y: -8, r: 4 },
  { code: 3, x: -6, y: 8, r: 4 },
  { code: 4, x: 6, y: 8, r: 3.5 },
];
const STARTER_RADIUS = 36;
const THRESHOLDS = [0, 0.7, 0.71, 0.71, 0.73];
/** Guaranteed oil wells north of spawn (single tiles, like real oil wells). */
const STARTER_OIL: [number, number][] = [
  [-3, -24],
  [1, -26],
  [4, -23],
  [-1, -21],
  [3, -20],
];
const OIL_AMOUNT = 50000;
/** Guaranteed uranium patch, outside the area charted at the start (find it with radar). */
const URANIUM_PATCH = { x: 150, y: 20, r: 6 };
/** Guaranteed fresh-water lake near spawn (for offshore pumps). */
const STARTER_LAKE = { x: -15, y: 3, r: 3.5 };
/** No trees or rocks this close to spawn (covers the starter patches and oil field). */
const CLEAR_RADIUS = 30;

export const tileKey = (x: number, y: number) => `${x},${y}`;
export const chunkKey = (cx: number, cy: number) => `${cx},${cy}`;
/** Chunk coordinate containing a tile coordinate. */
export const chunkOf = (t: number) => Math.floor(t / CHUNK);

export class World {
  private chunks = new Map<string, Chunk>();
  /** Remaining amount for every tile that has been mined, keyed by "x,y". */
  readonly modified = new Map<string, number>();
  /** Tiles forced to plain land: obstacles cleared by the player, or tiles under buildings from older saves. */
  readonly cleared = new Set<string>();

  constructor(readonly seed: number) {}

  /** Natural terrain of a tile (before clearing). Water hides any resource underneath. */
  generateTerrain(x: number, y: number, resource: number): Terrain {
    const lx = x - STARTER_LAKE.x;
    const ly = y - STARTER_LAKE.y;
    const lr = STARTER_LAKE.r * (0.75 + 0.5 * valueNoise(x / 3, y / 3, this.seed + 4041));
    if (lx * lx + ly * ly < lr * lr) return Terrain.Water;
    const dist = Math.sqrt(x * x + y * y);
    if (resource === URANIUM_CODE && Math.hypot(x - URANIUM_PATCH.x, y - URANIUM_PATCH.y) < URANIUM_PATCH.r * 1.4) return Terrain.Land;
    if (dist >= STARTER_RADIUS && fbm(x / 34 + 9000, y / 34, this.seed + 4242, 3) > 0.7) return Terrain.Water;
    if (resource || dist < CLEAR_RADIUS) return Terrain.Land;
    // Cliffs follow broken contour lines of a smooth height field.
    const height = fbm(x / 48 + 700, y / 48, this.seed + 6060, 2) * 7;
    if (height - Math.floor(height) < 0.08 && valueNoise(x / 9, y / 9, this.seed + 6161) > 0.4) return Terrain.Cliff;
    const h = hash2(x, y, this.seed + 57);
    if (h < 0.0015) return Terrain.HugeRock;
    if (h < 0.006) return Terrain.Rock;
    const forest = fbm(x / 18 - 3000, y / 18, this.seed + 3131, 3);
    if ((forest > 0.6 && h < 0.3) || h < 0.012) return Terrain.Tree;
    return Terrain.Land;
  }

  /** Generate the natural (unmined) resource of a tile. */
  generateTile(x: number, y: number): [code: number, amount: number] {
    for (const p of STARTER_PATCHES) {
      const dx = x - p.x;
      const dy = y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      const r = p.r * (0.7 + 0.6 * valueNoise(x / 3.5, y / 3.5, this.seed + p.code * 31));
      if (d < r) return [p.code, Math.round(600 + 1400 * (1 - d / r))];
    }
    for (const [ox, oy] of STARTER_OIL) if (x === ox && y === oy) return [OIL_CODE, OIL_AMOUNT];
    const ud = Math.hypot(x - URANIUM_PATCH.x, y - URANIUM_PATCH.y);
    if (ud < URANIUM_PATCH.r * 1.4) {
      const r = URANIUM_PATCH.r * (0.7 + 0.6 * valueNoise(x / 3.5, y / 3.5, this.seed + 606));
      if (ud < r) return [URANIUM_CODE, Math.round(2000 + 4000 * (1 - ud / r))];
    }
    const dist = Math.sqrt(x * x + y * y);
    if (dist < STARTER_RADIUS) return [0, 0];
    // Rare uranium patches far from spawn.
    if (dist > 120) {
      const u = fbm(x / 20 + 8000, y / 20, this.seed + 8080, 2) - 0.8;
      if (u > 0) return [URANIUM_CODE, Math.round((1000 + u * 20000) * (1 + dist / 250))];
    }
    // Sparse oil wells inside large low-frequency "oil field" regions.
    if (fbm(x / 40 + 5000, y / 40, this.seed + 777, 2) > 0.7 && hash2(x, y, this.seed + 99) < 0.05) {
      return [OIL_CODE, Math.round(OIL_AMOUNT * (0.6 + hash2(x, y, this.seed + 5)))];
    }
    let best = 0;
    let bestScore = 0;
    for (let code = 1; code < OIL_CODE; code++) {
      const n = fbm(x / 22 + code * 1000, y / 22, this.seed + code * 101);
      const score = n - THRESHOLDS[code];
      if (score > bestScore) {
        bestScore = score;
        best = code;
      }
    }
    if (!best) return [0, 0];
    return [best, Math.round((300 + bestScore * 8000) * (1 + dist / 250))];
  }

  private chunk(cx: number, cy: number): Chunk {
    const key = `${cx},${cy}`;
    let c = this.chunks.get(key);
    if (c) return c;
    c = { types: new Uint8Array(CHUNK * CHUNK), amounts: new Uint32Array(CHUNK * CHUNK), terrain: new Uint8Array(CHUNK * CHUNK) };
    for (let ly = 0; ly < CHUNK; ly++) {
      for (let lx = 0; lx < CHUNK; lx++) {
        const x = cx * CHUNK + lx;
        const y = cy * CHUNK + ly;
        let [code, amount] = this.generateTile(x, y);
        const key = tileKey(x, y);
        const terrain = this.cleared.has(key) ? Terrain.Land : this.generateTerrain(x, y, code);
        if (terrain === Terrain.Water) code = 0;
        const m = this.modified.get(key);
        if (m !== undefined) amount = m;
        if (amount <= 0) code = 0;
        const i = ly * CHUNK + lx;
        c.types[i] = code;
        c.amounts[i] = code ? amount : 0;
        c.terrain[i] = terrain;
      }
    }
    this.chunks.set(key, c);
    return c;
  }

  private lastCx = NaN;
  private lastCy = NaN;
  private lastChunk: Chunk | null = null;

  private locate(x: number, y: number): [Chunk, number] {
    const cx = Math.floor(x / CHUNK);
    const cy = Math.floor(y / CHUNK);
    let c = this.lastChunk;
    if (!c || cx !== this.lastCx || cy !== this.lastCy) {
      c = this.chunk(cx, cy);
      this.lastChunk = c;
      this.lastCx = cx;
      this.lastCy = cy;
    }
    return [c, (y - cy * CHUNK) * CHUNK + (x - cx * CHUNK)];
  }

  resourceCode(x: number, y: number): number {
    const [c, i] = this.locate(x, y);
    return c.types[i];
  }

  resourceAmount(x: number, y: number): number {
    const [c, i] = this.locate(x, y);
    return c.amounts[i];
  }

  resourceItem(x: number, y: number): string | null {
    return RESOURCE_ITEMS[this.resourceCode(x, y)];
  }

  terrain(x: number, y: number): Terrain {
    const [c, i] = this.locate(x, y);
    return c.terrain[i] as Terrain;
  }

  isWater(x: number, y: number): boolean {
    return this.terrain(x, y) === Terrain.Water;
  }

  /** Tree or rock on the tile (blocks building until cleared). */
  obstacle(x: number, y: number): Terrain | null {
    const t = this.terrain(x, y);
    return t >= Terrain.Tree ? t : null;
  }

  /** Remove a tree/rock. Returns what it drops, or null if there was none (cliffs need {@link blastCliffs}). */
  clearObstacle(x: number, y: number): Record<string, number> | null {
    const [c, i] = this.locate(x, y);
    const t = c.terrain[i];
    if (t < Terrain.Tree || t === Terrain.Cliff) return null;
    c.terrain[i] = Terrain.Land;
    this.cleared.add(tileKey(x, y));
    return OBSTACLE_LOOT[t];
  }

  /** Blow up cliffs in the 3x3 area around (x, y). Returns how many cliff tiles were removed. */
  blastCliffs(x: number, y: number): number {
    let n = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const [c, i] = this.locate(x + dx, y + dy);
        if (c.terrain[i] !== Terrain.Cliff) continue;
        c.terrain[i] = Terrain.Land;
        this.cleared.add(tileKey(x + dx, y + dy));
        n++;
      }
    }
    return n;
  }

  /** Force tiles to plain land (restoring any resource water was hiding). Must be called before chunks are generated. */
  loadCleared(keys: Iterable<string>) {
    for (const k of keys) this.cleared.add(k);
    this.chunks.clear();
    this.lastChunk = null;
  }

  /** Mine one unit from a tile. Returns the mined item id or null. */
  mine(x: number, y: number): string | null {
    const [c, i] = this.locate(x, y);
    const code = c.types[i];
    if (!code || c.amounts[i] <= 0) return null;
    c.amounts[i]--;
    this.modified.set(tileKey(x, y), c.amounts[i]);
    if (c.amounts[i] === 0) c.types[i] = 0;
    return RESOURCE_ITEMS[code];
  }

  /** Restore mined-tile deltas (from a save). Must be called before any chunk is generated. */
  loadModified(entries: [string, number][]) {
    this.chunks.clear();
    this.lastChunk = null;
    this.modified.clear();
    this.cleared.clear();
    for (const [k, v] of entries) this.modified.set(k, v);
  }
}
