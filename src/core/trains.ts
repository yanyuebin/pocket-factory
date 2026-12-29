import { ITEMS, TPS, TRAIN } from './data';
import type { Dir } from './data';
import { Burner, Rail, TrainStop } from './entities';
import type { ItemPort } from './entities';
import type { Game } from './game';
import { Inventory } from './inventory';

export type CarKind = 'locomotive' | 'cargo-wagon';
export type WaitCondition = 'full' | 'empty' | 'time';
export interface ScheduleStop {
  station: string;
  wait: WaitCondition;
  seconds: number;
}
export type TrainState = 'manual' | 'no-schedule' | 'depart' | 'wait-path' | 'no-path' | 'moving' | 'no-fuel' | 'station';

export const TRAIN_STATE_TEXT: Record<TrainState, string> = {
  manual: '手动（停止）',
  'no-schedule': '没有时刻表',
  depart: '准备出发',
  'wait-path': '等待线路空闲',
  'no-path': '找不到通往车站的铁轨',
  moving: '行驶中',
  'no-fuel': '机车缺少燃料',
  station: '停站中',
};

const key = (x: number, y: number) => (x + 32768) * 65536 + (y + 32768);
const NEIGHBORS: [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/** One locomotive or cargo wagon. Inserters reach it through the rail tile while the train is stopped at a station. */
export class TrainCar implements ItemPort {
  readonly inv: Inventory | null;
  readonly burner: Burner | null;

  constructor(readonly kind: CarKind) {
    this.inv = kind === 'cargo-wagon' ? new Inventory(TRAIN.wagonSlots) : null;
    this.burner = kind === 'locomotive' ? new Burner() : null;
  }

  canAccept(item: string): boolean {
    return this.burner ? this.burner.canAccept(item) : this.inv!.canAdd(item, 1);
  }
  insert(item: string): boolean {
    if (!this.canAccept(item)) return false;
    return this.burner ? this.burner.add(item) : this.inv!.add(item, 1) === 1;
  }
  takeOutput(filter: (item: string) => boolean): string | null {
    if (!this.inv) return null;
    for (const [id] of this.inv.items) {
      if (filter(id)) {
        this.inv.remove(id, 1);
        return id;
      }
    }
    return null;
  }
  /** The car itself plus everything in it (refunded when the train is removed). */
  contents(): Record<string, number> {
    const bag: Record<string, number> = { [this.kind]: 1 };
    for (const [id, n] of this.inv?.items ?? []) bag[id] = (bag[id] ?? 0) + n;
    if (this.burner?.item) bag[this.burner.item] = (bag[this.burner.item] ?? 0) + this.burner.count;
    return bag;
  }
  serialize() {
    return { kind: this.kind, inv: this.inv?.toJSON(), burner: this.burner?.serialize() };
  }
  static load(d: { kind: CarKind; inv?: Record<string, number>; burner?: { item: string | null; count: number; energy: number } }): TrainCar {
    const c = new TrainCar(d.kind === 'locomotive' ? 'locomotive' : 'cargo-wagon');
    c.inv?.load(d.inv);
    c.burner?.load(d.burner);
    return c;
  }
}

export class Train {
  /** Cars front to back; `tiles[i]` is the rail tile under `cars[i]`. */
  cars: TrainCar[] = [];
  tiles: [number, number][] = [];
  /** Orientation of a lone, stopped car (for drawing). */
  facing: Dir = 1;
  schedule: ScheduleStop[] = [];
  index = 0;
  manual = false;
  state: TrainState = 'no-schedule';
  speed = 0;
  /** Fraction of the way from the current tiles to the next ones. */
  progress = 0;
  /** Remaining route (tiles still ahead of the head) and position in it. */
  path: [number, number][] = [];
  pi = 0;
  waitTicks = 0;
  retryAt = 0;
  readonly reserved = new Set<number>();

  constructor(readonly id: number) {}

  get locomotives(): TrainCar[] {
    return this.cars.filter((c) => c.kind === 'locomotive');
  }
  get wagons(): TrainCar[] {
    return this.cars.filter((c) => c.kind === 'cargo-wagon');
  }
}

/** Trains running on rail tiles between named train stops. */
export class TrainSystem {
  trains: Train[] = [];
  private nextId = 1;
  /** Tile → [train, car index], rebuilt whenever trains move. */
  private occupancy = new Map<number, [Train, number]>();

  constructor(private game: Game) {}

  private reindex() {
    this.occupancy.clear();
    for (const t of this.trains) t.tiles.forEach(([x, y], i) => this.occupancy.set(key(x, y), [t, i]));
  }

  private isRail(x: number, y: number): boolean {
    return this.game.entityAt(x, y) instanceof Rail;
  }

  /** Is the rail at (x, y) linked to its neighbour in direction `d` (and is that neighbour a rail)? */
  private connected(x: number, y: number, d: number): boolean {
    const r = this.game.entityAt(x, y);
    if (!(r instanceof Rail) || !r.linked(d)) return false;
    const [dx, dy] = NEIGHBORS[d];
    return this.game.entityAt(x + dx, y + dy) instanceof Rail;
  }

  trainAt(x: number, y: number): Train | null {
    return this.occupancy.get(key(x, y))?.[0] ?? null;
  }

  carAt(x: number, y: number): TrainCar | null {
    const hit = this.occupancy.get(key(x, y));
    return hit ? hit[0].cars[hit[1]] : null;
  }

  /** Car on this tile of a train standing at a station (what inserters may load/unload). */
  stoppedCarAt(x: number, y: number): TrainCar | null {
    const hit = this.occupancy.get(key(x, y));
    return hit && hit[0].state === 'station' && hit[0].speed === 0 ? hit[0].cars[hit[1]] : null;
  }

  stationNames(): string[] {
    const names = new Set<string>();
    for (const e of this.game.entities.values()) if (e instanceof TrainStop) names.add(e.name);
    return [...names].sort();
  }

  // ---------------------------------------------------------------- building

  /** Put a locomotive on an empty rail tile, or attach a wagon to the end of a stopped train next to it. */
  place(kind: CarKind, x: number, y: number, dir: Dir): Train | string {
    if (!this.isRail(x, y)) return kind === 'locomotive' ? '机车必须放在铁轨上' : '车厢必须放在铁轨上';
    if (this.trainAt(x, y)) return '这里已经有火车了';
    if (kind === 'cargo-wagon') {
      for (const t of this.trains) {
        if (t.speed !== 0 || t.state === 'moving') continue;
        const ends: [number, boolean][] = [
          [0, true],
          [t.tiles.length - 1, false],
        ];
        for (const [i, front] of ends) {
          const [tx, ty] = t.tiles[i];
          const d = NEIGHBORS.findIndex(([dx, dy]) => tx + dx === x && ty + dy === y);
          if (d < 0 || !this.connected(tx, ty, d)) continue;
          const car = new TrainCar('cargo-wagon');
          if (front) {
            t.cars.unshift(car);
            t.tiles.unshift([x, y]);
          } else {
            t.cars.push(car);
            t.tiles.push([x, y]);
          }
          this.release(t);
          this.reindex();
          return t;
        }
      }
      return '车厢要接在机车或其它车厢的前后（相邻的铁轨上）';
    }
    const t = new Train(this.nextId++);
    t.cars = [new TrainCar('locomotive')];
    t.tiles = [[x, y]];
    t.facing = dir;
    this.trains.push(t);
    this.release(t);
    this.reindex();
    return t;
  }

  /** Remove a whole train. Refuses when the backpack can't take the cars and their contents. */
  remove(t: Train): boolean {
    const bag: Record<string, number> = {};
    for (const c of t.cars) for (const [id, n] of Object.entries(c.contents())) bag[id] = (bag[id] ?? 0) + n;
    if (!this.game.player.canAddAll(bag)) {
      this.game.events.push('背包空间不足，无法拆除火车');
      return false;
    }
    this.trains.splice(this.trains.indexOf(t), 1);
    this.reindex();
    this.game.giveToPlayer(bag);
    return true;
  }

  setManual(t: Train, manual: boolean) {
    t.manual = manual;
    if (manual) {
      t.speed = 0;
      t.progress = 0;
      t.path = [];
      t.pi = 0;
      this.release(t);
      t.state = 'manual';
    } else t.state = t.schedule.length ? 'depart' : 'no-schedule';
  }

  /** Jump to a schedule entry and leave now. */
  goTo(t: Train, index: number) {
    if (!t.schedule[index]) return;
    t.index = index;
    if (t.speed === 0) {
      t.path = [];
      t.pi = 0;
      t.progress = 0;
      this.release(t);
      t.state = 'depart';
      t.retryAt = 0;
    }
  }

  // ---------------------------------------------------------------- simulation

  update() {
    let moved = false;
    for (const t of this.trains) if (this.step(t)) moved = true;
    if (moved) this.reindex();
  }

  /** Advance one train. Returns true if it moved onto new tiles. */
  private step(t: Train): boolean {
    const tick = this.game.tick;
    if (t.manual) return false;
    if (!t.schedule.length && t.state !== 'moving' && t.state !== 'no-fuel') {
      t.state = 'no-schedule';
      return false;
    }
    if (t.index >= t.schedule.length) t.index = 0;
    switch (t.state) {
      case 'station': {
        t.waitTicks++;
        if (!this.conditionMet(t, t.schedule[t.index])) return false;
        t.index = (t.index + 1) % t.schedule.length;
        t.state = 'depart';
        t.retryAt = 0;
        return false;
      }
      case 'no-schedule':
      case 'manual':
        t.state = 'depart';
        return false;
      case 'depart':
      case 'wait-path':
      case 'no-path':
        if (tick < t.retryAt) return false;
        this.plan(t);
        return false;
      case 'moving':
      case 'no-fuel':
        return this.drive(t);
    }
  }

  private conditionMet(t: Train, stop: ScheduleStop): boolean {
    if (stop.wait === 'time') return t.waitTicks >= stop.seconds * TPS;
    const wagons = t.wagons;
    if (stop.wait === 'full') return wagons.every((w) => w.inv!.isFull());
    return wagons.every((w) => w.inv!.isEmpty());
  }

  private isTarget(x: number, y: number, station: string): boolean {
    const e = this.game.entityAt(x, y);
    return e instanceof TrainStop && e.name === station;
  }

  /** Shortest rail route from (sx, sy) to a stop named `station`, not starting with a step onto `avoid`. */
  private route(sx: number, sy: number, avoid: [number, number] | null, station: string): [number, number][] | null {
    const start = key(sx, sy);
    const prev = new Map<number, number>([[start, start]]);
    const queue: [number, number][] = [[sx, sy]];
    for (let qi = 0; qi < queue.length && qi < 50000; qi++) {
      const [x, y] = queue[qi];
      const k = key(x, y);
      if (k !== start && this.isTarget(x, y, station)) {
        const out: [number, number][] = [];
        for (let c = k; c !== start; c = prev.get(c)!) out.push([Math.floor(c / 65536) - 32768, (c % 65536) - 32768]);
        return out.reverse();
      }
      for (let d = 0; d < 4; d++) {
        const [dx, dy] = NEIGHBORS[d];
        const nx = x + dx;
        const ny = y + dy;
        const nk = key(nx, ny);
        if (prev.has(nk) || !this.connected(x, y, d)) continue;
        if (k === start && avoid && nx === avoid[0] && ny === avoid[1]) continue;
        prev.set(nk, k);
        queue.push([nx, ny]);
      }
    }
    return null;
  }

  /** Tiles held by other trains (their reserved routes and the tiles their cars stand on). */
  private blockedByOthers(t: Train, tiles: [number, number][]): boolean {
    for (const o of this.trains) {
      if (o === t) continue;
      for (const [x, y] of tiles) {
        const k = key(x, y);
        if (o.reserved.has(k) || o.tiles.some(([ox, oy]) => ox === x && oy === y)) return true;
      }
    }
    return false;
  }

  private plan(t: Train) {
    const stop = t.schedule[t.index];
    if (!stop) {
      t.state = 'no-schedule';
      return;
    }
    const [hx, hy] = t.tiles[0];
    const [tx, ty] = t.tiles[t.tiles.length - 1];
    if (this.isTarget(hx, hy, stop.station) || this.isTarget(tx, ty, stop.station)) {
      // Trains run both ways: whichever end stands on the stop becomes the front.
      if (!this.isTarget(hx, hy, stop.station)) this.reverse(t);
      t.state = 'station';
      t.waitTicks = 0;
      return;
    }
    const n = t.tiles.length;
    const forward = this.route(hx, hy, n > 1 ? t.tiles[1] : null, stop.station);
    // Trains drive either way: try leaving from the tail too and take the shorter route.
    const backward = n > 1 ? this.route(t.tiles[n - 1][0], t.tiles[n - 1][1], t.tiles[n - 2], stop.station) : null;
    let path = forward;
    let reverse = false;
    if (backward && (!forward || backward.length < forward.length)) {
      path = backward;
      reverse = true;
    }
    if (!path) {
      t.state = 'no-path';
      t.retryAt = this.game.tick + TRAIN.retry * 2;
      return;
    }
    if (this.blockedByOthers(t, path)) {
      t.state = 'wait-path';
      t.retryAt = this.game.tick + TRAIN.retry;
      return;
    }
    if (reverse) this.reverse(t);
    t.path = path;
    t.pi = 0;
    t.progress = 0;
    this.release(t);
    for (const [x, y] of path) t.reserved.add(key(x, y));
    t.state = 'moving';
  }

  /** Swap front and back (trains drive either way). */
  private reverse(t: Train) {
    t.cars.reverse();
    t.tiles.reverse();
    this.reindex();
  }

  /** Keep only the tiles the train stands on reserved. */
  private release(t: Train) {
    t.reserved.clear();
    for (const [x, y] of t.tiles) t.reserved.add(key(x, y));
  }

  private drive(t: Train): boolean {
    const remaining = t.path.length - t.pi - t.progress;
    const brakeDist = (t.speed * t.speed) / (2 * TRAIN.brake);
    const wantPower = remaining > brakeDist + t.speed;
    let powered = false;
    if (wantPower) {
      for (const loco of t.locomotives) if (loco.burner!.burn(TRAIN.power, this.game)) powered = true;
    }
    if (wantPower && powered) {
      t.speed = Math.min(TRAIN.maxSpeed, t.speed + TRAIN.accel);
      t.state = 'moving';
    } else {
      t.speed = Math.max(0, t.speed - TRAIN.brake);
      if (wantPower && !powered) t.state = 'no-fuel';
      // Braking slightly early must not stall the train short of the platform.
      else if (t.speed === 0 && remaining > 0) t.speed = Math.min(TRAIN.accel, remaining);
    }
    t.progress += t.speed;
    let moved = false;
    while (t.progress >= 1 && t.pi < t.path.length) {
      t.progress -= 1;
      t.tiles.unshift(t.path[t.pi++]);
      const [lx, ly] = t.tiles.pop()!;
      t.reserved.delete(key(lx, ly));
      moved = true;
    }
    if (t.pi >= t.path.length) {
      t.progress = 0;
      t.speed = 0;
      t.path = [];
      t.pi = 0;
      this.release(t);
      t.state = 'station';
      t.waitTicks = 0;
    }
    return moved;
  }

  /** Interpolated position and heading of car `i` (for drawing). */
  carPose(t: Train, i: number): { x: number; y: number; angle: number } {
    const [cx, cy] = t.tiles[i];
    const ahead: [number, number] | null = i === 0 ? (t.state === 'moving' || t.state === 'no-fuel' ? (t.path[t.pi] ?? null) : null) : t.tiles[i - 1];
    const p = ahead && (i === 0 || t.path.length) ? t.progress : 0;
    const x = cx + (ahead ? (ahead[0] - cx) * p : 0) + 0.5;
    const y = cy + (ahead ? (ahead[1] - cy) * p : 0) + 0.5;
    let angle: number;
    if (ahead) angle = Math.atan2(ahead[1] - cy, ahead[0] - cx);
    else if (t.tiles.length > 1) angle = Math.atan2(cy - t.tiles[1][1], cx - t.tiles[1][0]);
    else angle = [-Math.PI / 2, 0, Math.PI / 2, Math.PI][t.facing];
    return { x, y, angle };
  }

  // ---------------------------------------------------------------- save

  serialize() {
    return this.trains.map((t) => ({
      id: t.id,
      cars: t.cars.map((c) => c.serialize()),
      tiles: t.tiles,
      facing: t.facing,
      schedule: t.schedule,
      index: t.index,
      manual: t.manual,
      state: t.state,
      speed: t.speed,
      progress: t.progress,
      path: t.path.slice(t.pi),
      waitTicks: t.waitTicks,
    }));
  }

  load(data: ReturnType<TrainSystem['serialize']> | undefined) {
    this.trains = [];
    for (const d of data ?? []) {
      const t = new Train(d.id);
      t.cars = d.cars.map((c) => TrainCar.load(c));
      t.tiles = d.tiles.map(([x, y]) => [x, y] as [number, number]);
      if (!t.cars.length || t.cars.length !== t.tiles.length) continue;
      t.facing = d.facing ?? 1;
      t.schedule = (d.schedule ?? []).filter((s) => typeof s.station === 'string');
      t.index = d.index ?? 0;
      t.manual = !!d.manual;
      t.state = d.state ?? 'no-schedule';
      t.speed = d.speed ?? 0;
      t.progress = d.progress ?? 0;
      t.path = (d.path ?? []).map(([x, y]) => [x, y] as [number, number]);
      t.waitTicks = d.waitTicks ?? 0;
      this.release(t);
      for (const [x, y] of t.path) t.reserved.add(key(x, y));
      this.trains.push(t);
      this.nextId = Math.max(this.nextId, t.id + 1);
    }
    this.reindex();
  }

  /** Items in all trains (for stats/tests). */
  contents(): Record<string, number> {
    const bag: Record<string, number> = {};
    for (const t of this.trains) for (const c of t.cars) for (const [id, n] of Object.entries(c.contents())) if (ITEMS[id]) bag[id] = (bag[id] ?? 0) + n;
    return bag;
  }
}
