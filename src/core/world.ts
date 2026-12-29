import { OIL_CODE, RESOURCE_ITEMS } from './data';
import { fbm, hash2, valueNoise } from './noise';

export const CHUNK = 32;

interface Chunk {
  types: Uint8Array;
  amounts: Uint32Array;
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

export const tileKey = (x: number, y: number) => `${x},${y}`;

export class World {
  private chunks = new Map<string, Chunk>();
  /** Remaining amount for every tile that has been mined, keyed by "x,y". */
  readonly modified = new Map<string, number>();

  constructor(readonly seed: number) {}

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
    const dist = Math.sqrt(x * x + y * y);
    if (dist < STARTER_RADIUS) return [0, 0];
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
    c = { types: new Uint8Array(CHUNK * CHUNK), amounts: new Uint32Array(CHUNK * CHUNK) };
    for (let ly = 0; ly < CHUNK; ly++) {
      for (let lx = 0; lx < CHUNK; lx++) {
        const x = cx * CHUNK + lx;
        const y = cy * CHUNK + ly;
        let [code, amount] = this.generateTile(x, y);
        const m = this.modified.get(tileKey(x, y));
        if (m !== undefined) amount = m;
        if (amount <= 0) code = 0;
        const i = ly * CHUNK + lx;
        c.types[i] = code;
        c.amounts[i] = code ? amount : 0;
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
    for (const [k, v] of entries) this.modified.set(k, v);
  }
}
