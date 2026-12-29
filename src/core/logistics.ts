import { ENTITIES, ITEMS, ROBOPORT } from './data';
import type { BpEntity } from './blueprint';
import { LogisticChest, Roboport } from './entities';
import type { Entity } from './entities';
import type { Game } from './game';

/** A robot in flight. Everything it carries stays in `cargo` until delivered (never lost). */
export interface RobotTask {
  kind: 'logistic' | 'construction';
  x: number;
  y: number;
  phase: 'pickup' | 'deliver' | 'return';
  /** Chest to pick up from. */
  from: number | null;
  /** Chest to deliver to (logistic robots). */
  to: number | null;
  /** Ghost to build (construction robots). */
  ghost?: BpEntity;
  item: string;
  count: number;
  cargo: number;
  /** Roboport it flew out of (charging power is drawn there). */
  home: number;
}

export interface LogisticNetwork {
  id: number;
  roboports: Roboport[];
  chests: LogisticChest[];
}

const center = (e: Entity): [number, number] => [e.x + e.size / 2, e.y + e.size / 2];
const dist2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) ** 2 + (ay - by) ** 2;

/** Is the point inside the square of half-width `r` around the roboport centre? */
function inArea(r: Roboport, x: number, y: number, half: number): boolean {
  const [cx, cy] = center(r);
  return Math.abs(x - cx) <= half && Math.abs(y - cy) <= half;
}

const ghostKey = (g: BpEntity) => `${g.x},${g.y},${g.type}`;

/**
 * Robot logistic networks: roboports whose logistic areas overlap form one network, and every logistic
 * chest inside it belongs to it. Logistic robots stock requester chests from providers/storage and
 * move active-provider contents into storage; construction robots build ghosts from network items.
 */
export class LogisticSystem {
  networks: LogisticNetwork[] = [];
  tasks: RobotTask[] = [];
  private topo = -1;
  private byEntity = new Map<number, LogisticNetwork>();
  private ports: Roboport[] = [];

  constructor(private game: Game) {}

  // ---------------------------------------------------------------- networks

  private rebuild() {
    const g = this.game;
    if (this.topo === g.topology) return;
    this.topo = g.topology;
    const ports: Roboport[] = [];
    const chests: LogisticChest[] = [];
    for (const e of g.entities.values()) {
      if (e instanceof Roboport) ports.push(e);
      else if (e instanceof LogisticChest) chests.push(e);
    }
    this.ports = ports;
    const parent = ports.map((_, i) => i);
    const find = (i: number): number => {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    };
    const span = 2 * ROBOPORT.logistic;
    for (let i = 0; i < ports.length; i++) {
      for (let j = i + 1; j < ports.length; j++) {
        const [ax, ay] = center(ports[i]);
        const [bx, by] = center(ports[j]);
        if (Math.abs(ax - bx) <= span && Math.abs(ay - by) <= span) parent[find(i)] = find(j);
      }
    }
    const byRoot = new Map<number, LogisticNetwork>();
    this.byEntity.clear();
    ports.forEach((p, i) => {
      let n = byRoot.get(find(i));
      if (!n) byRoot.set(find(i), (n = { id: byRoot.size + 1, roboports: [], chests: [] }));
      n.roboports.push(p);
      this.byEntity.set(p.id, n);
    });
    this.networks = [...byRoot.values()];
    for (const c of chests) {
      const n = this.networks.find((net) => net.roboports.some((r) => inArea(r, c.x + 0.5, c.y + 0.5, ROBOPORT.logistic)));
      if (!n) continue;
      n.chests.push(c);
      this.byEntity.set(c.id, n);
    }
  }

  /** Network a roboport or logistic chest belongs to. */
  networkOf(e: Entity): LogisticNetwork | null {
    this.rebuild();
    return this.byEntity.get(e.id) ?? null;
  }

  /** Items available to robots in a network (provider + storage chests). */
  stock(n: LogisticNetwork): Map<string, number> {
    const m = new Map<string, number>();
    for (const c of n.chests) {
      if (c.role === 'requester') continue;
      for (const [id, k] of c.inv.items) m.set(id, (m.get(id) ?? 0) + k);
    }
    return m;
  }

  robotCounts(n: LogisticNetwork): { logistic: number; construction: number; flying: number } {
    let logistic = 0;
    let construction = 0;
    for (const r of n.roboports) {
      logistic += r.logistic;
      construction += r.construction;
    }
    const ids = new Set(n.roboports.map((r) => r.id));
    const flying = this.tasks.filter((t) => ids.has(t.home)).length;
    return { logistic, construction, flying };
  }

  isGhostAssigned(gh: BpEntity): boolean {
    const k = ghostKey(gh);
    return this.tasks.some((t) => t.ghost && ghostKey(t.ghost) === k);
  }

  // ---------------------------------------------------------------- per tick

  tick() {
    this.rebuild();
    const g = this.game;
    if (this.networks.length && g.tick % ROBOPORT.schedule === 0) {
      for (const n of this.networks) this.dispatch(n);
    }
    const flying = new Map<number, number>();
    for (const t of [...this.tasks]) {
      this.fly(t);
      flying.set(t.home, (flying.get(t.home) ?? 0) + 1);
    }
    for (const n of this.networks) for (const r of n.roboports) r.flying = flying.get(r.id) ?? 0;
  }

  /** Amount of `item` in `c` not already promised to robots on their way to pick it up. */
  private free(c: LogisticChest, item: string): number {
    let n = c.inv.count(item);
    for (const t of this.tasks) if (t.phase === 'pickup' && t.from === c.id && t.item === item) n -= t.count;
    return n;
  }

  private incoming(c: LogisticChest, item: string): number {
    let n = 0;
    for (const t of this.tasks) if (t.kind === 'logistic' && t.to === c.id && t.item === item && t.phase !== 'return') n += t.count;
    return n;
  }

  /** Nearest chest in the network that can give `item`, preferring active providers, then passive, then storage. */
  private source(n: LogisticNetwork, item: string, x: number, y: number): LogisticChest | null {
    for (const role of ['active', 'passive', 'storage'] as const) {
      let best: LogisticChest | null = null;
      let bd = Infinity;
      for (const c of n.chests) {
        if (c.role !== role || this.free(c, item) <= 0) continue;
        const d = dist2(c.x, c.y, x, y);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** Storage chest for `item`: one already holding it with room, else any with room; nearest first. */
  private storageFor(n: LogisticNetwork, item: string, x: number, y: number): LogisticChest | null {
    let best: LogisticChest | null = null;
    let bestScore = Infinity;
    for (const c of n.chests) {
      if (c.role !== 'storage' || !c.inv.canAdd(item, 1)) continue;
      const score = dist2(c.x, c.y, x, y) + (c.inv.count(item) > 0 ? 0 : 1e6);
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  }

  /** Roboport in the network with a parked robot of `kind`, nearest to (x, y). */
  private port(n: LogisticNetwork, kind: RobotTask['kind'], x: number, y: number): Roboport | null {
    let best: Roboport | null = null;
    let bd = Infinity;
    for (const r of n.roboports) {
      if ((kind === 'logistic' ? r.logistic : r.construction) <= 0) continue;
      const d = dist2(...center(r), x, y);
      if (d < bd) {
        bd = d;
        best = r;
      }
    }
    return best;
  }

  private launch(r: Roboport, task: Omit<RobotTask, 'x' | 'y' | 'home' | 'cargo' | 'phase'>) {
    if (task.kind === 'logistic') r.logistic--;
    else r.construction--;
    const [x, y] = center(r);
    this.tasks.push({ ...task, x, y, home: r.id, cargo: 0, phase: 'pickup' });
  }

  private dispatch(n: LogisticNetwork) {
    let budget = 20;
    // Requests.
    requests: for (const req of n.chests) {
      if (req.role !== 'requester') continue;
      for (const want of req.requests) {
        let deficit = want.count - req.inv.count(want.item) - this.incoming(req, want.item);
        while (deficit > 0 && budget > 0 && req.inv.canAdd(want.item, 1)) {
          const src = this.source(n, want.item, req.x, req.y);
          if (!src) break;
          const r = this.port(n, 'logistic', src.x, src.y);
          if (!r) break requests; // no free logistic robot; construction robots may still work
          const count = Math.min(deficit, ROBOPORT.cargo, this.free(src, want.item));
          this.launch(r, { kind: 'logistic', from: src.id, to: req.id, item: want.item, count });
          deficit -= count;
          budget--;
        }
      }
    }
    // Active providers push everything into storage.
    for (const ap of n.chests) {
      if (ap.role !== 'active') continue;
      for (const [item] of ap.inv.items) {
        const free = this.free(ap, item);
        if (free <= 0 || budget <= 0) continue;
        const dst = this.storageFor(n, item, ap.x, ap.y);
        if (!dst) continue;
        const r = this.port(n, 'logistic', ap.x, ap.y);
        if (!r) break;
        this.launch(r, { kind: 'logistic', from: ap.id, to: dst.id, item, count: Math.min(free, ROBOPORT.cargo) });
        budget--;
      }
    }
    // Construction: ghosts inside the construction area, built from network items.
    const g = this.game;
    for (const gh of g.ghosts) {
      if (budget <= 0) break;
      const cx = gh.x + ENTITIES[gh.type].size / 2;
      const cy = gh.y + ENTITIES[gh.type].size / 2;
      if (!n.roboports.some((r) => inArea(r, cx, cy, ROBOPORT.construction)) || this.isGhostAssigned(gh)) continue;
      // Cliff in the way and no explosives: a robot couldn't build it anyway.
      if (g.ghostOnCliff(gh) && g.player.count('cliff-explosives') < 1) continue;
      const src = this.source(n, gh.type, cx, cy);
      if (!src) continue;
      const r = this.port(n, 'construction', src.x, src.y);
      if (!r) break;
      this.launch(r, { kind: 'construction', from: src.id, to: null, ghost: gh, item: gh.type, count: 1 });
      budget--;
    }
  }

  // ---------------------------------------------------------------- flight

  /** Where the robot is heading right now, or null if its target vanished. */
  private target(t: RobotTask): [number, number] | null {
    const g = this.game;
    if (t.phase === 'pickup') {
      const c = t.from !== null ? g.entityById(t.from) : undefined;
      return c ? center(c) : null;
    }
    if (t.phase === 'deliver') {
      if (t.ghost) return g.ghosts.includes(t.ghost) ? [t.ghost.x + ENTITIES[t.ghost.type].size / 2, t.ghost.y + ENTITIES[t.ghost.type].size / 2] : null;
      const c = t.to !== null ? g.entityById(t.to) : undefined;
      return c ? center(c) : null;
    }
    const home = this.nearestPort(t.x, t.y);
    return home ? center(home) : null;
  }

  private nearestPort(x: number, y: number): Roboport | null {
    this.rebuild();
    let best: Roboport | null = null;
    let bd = Infinity;
    for (const e of this.ports) {
      const d = dist2(...center(e), x, y);
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    return best;
  }

  private fly(t: RobotTask) {
    const dest = this.target(t);
    if (!dest) return this.retarget(t);
    const home = this.game.entityById(t.home);
    const speed = ROBOPORT.speed * (home instanceof Roboport && home.powered ? 1 : 0.2);
    const dx = dest[0] - t.x;
    const dy = dest[1] - t.y;
    const d = Math.hypot(dx, dy);
    if (d > speed) {
      t.x += (dx / d) * speed;
      t.y += (dy / d) * speed;
      return;
    }
    t.x = dest[0];
    t.y = dest[1];
    this.arrive(t);
  }

  private arrive(t: RobotTask) {
    const g = this.game;
    if (t.phase === 'pickup') {
      const c = g.entityById(t.from!) as LogisticChest;
      const take = Math.min(t.count, c.inv.count(t.item));
      if (take > 0) c.inv.remove(t.item, take);
      t.cargo = take;
      t.phase = take > 0 ? 'deliver' : 'return';
      return;
    }
    if (t.phase === 'deliver') {
      if (t.ghost) {
        const gh = t.ghost;
        const e = g.constructGhost(gh, false);
        // Built: the carried item became the building. Still blocked (null) or failed: keep the cargo.
        if (e !== null && typeof e !== 'string') t.cargo--;
        t.ghost = undefined;
        if (t.cargo > 0) return this.toStorage(t);
        t.phase = 'return';
        return;
      }
      const c = g.entityById(t.to!) as LogisticChest;
      t.cargo -= c.inv.add(t.item, t.cargo);
      if (t.cargo > 0) return this.toStorage(t);
      t.phase = 'return';
      return;
    }
    // Back home: park the robot.
    const r = this.nearestPort(t.x, t.y)!;
    if (t.cargo > 0) g.giveToPlayer({ [t.item]: t.cargo });
    if (t.kind === 'logistic') r.logistic++;
    else r.construction++;
    this.tasks.splice(this.tasks.indexOf(t), 1);
  }

  /** Target disappeared (chest removed, ghost built or cancelled, roboport gone): pick a sensible fallback. */
  private retarget(t: RobotTask) {
    if (t.phase === 'pickup') {
      t.phase = 'return';
      return;
    }
    if (t.phase === 'deliver') return this.toStorage(t);
    // No roboport left anywhere: the robot lands and goes back to the backpack with its cargo.
    const bag: Record<string, number> = { [t.kind === 'logistic' ? 'logistic-robot' : 'construction-robot']: 1 };
    if (t.cargo > 0) bag[t.item] = (bag[t.item] ?? 0) + t.cargo;
    this.game.giveToPlayer(bag);
    this.game.events.push('没有机器人指令平台可返回，机器人已回收到背包');
    this.tasks.splice(this.tasks.indexOf(t), 1);
  }

  /** Deliver leftover cargo to a storage chest; if there is none, hand it to the player. */
  private toStorage(t: RobotTask) {
    const home = this.game.entityById(t.home);
    const n = home ? this.networkOf(home) : null;
    const dst = n ? this.storageFor(n, t.item, t.x, t.y) : null;
    t.ghost = undefined;
    if (dst) {
      t.to = dst.id;
      t.phase = 'deliver';
      return;
    }
    this.game.giveToPlayer({ [t.item]: t.cargo });
    t.cargo = 0;
    t.phase = 'return';
  }

  // ---------------------------------------------------------------- player access

  /** Move up to one stack of `item` from the network's provider/storage chests into the backpack. */
  takeToPlayer(n: LogisticNetwork, item: string): number {
    const g = this.game;
    let want = Math.min(ITEMS[item]?.stack ?? 50, g.player.space(item));
    let moved = 0;
    for (const role of ['storage', 'passive', 'active'] as const) {
      for (const c of n.chests) {
        if (c.role !== role || want <= 0) continue;
        const k = Math.min(want, this.free(c, item));
        if (k <= 0) continue;
        c.inv.remove(item, k);
        g.player.add(item, k);
        want -= k;
        moved += k;
      }
    }
    return moved;
  }

  /** Move everything of `item` in the backpack into the network's storage chests (as much as fits). */
  storeFromPlayer(n: LogisticNetwork, item: string): number {
    const g = this.game;
    let moved = 0;
    for (;;) {
      const have = g.player.count(item);
      if (have <= 0) break;
      const dst = this.storageFor(n, item, 0, 0);
      if (!dst) break;
      const k = dst.inv.add(item, have);
      if (k <= 0) break;
      g.player.remove(item, k);
      moved += k;
    }
    return moved;
  }

  // ---------------------------------------------------------------- save

  serialize(): RobotTask[] {
    return this.tasks.map((t) => ({ ...t, ghost: t.ghost ? { ...t.ghost } : undefined }));
  }

  /** Restore robots in flight. Ghost references are re-linked to the loaded ghosts. */
  load(tasks: RobotTask[] | undefined) {
    this.tasks = [];
    for (const t of tasks ?? []) {
      if (!ITEMS[t.item]) continue;
      const task = { ...t };
      if (t.ghost) task.ghost = this.game.ghosts.find((gh) => ghostKey(gh) === ghostKey(t.ghost!));
      this.tasks.push(task);
    }
  }
}
